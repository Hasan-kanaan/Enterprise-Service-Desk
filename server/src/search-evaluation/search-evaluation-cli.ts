import { localLimits } from '../limits/local-limits';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, UserRole } from '../../generated/prisma/client';
import {
  CompanyKnowledgeEmbeddingError,
  CompanyKnowledgeEmbeddingProvider,
} from '../company-knowledge/company-knowledge-embedding.provider';
import { CompanyKnowledgeRerankProvider } from '../company-knowledge/company-knowledge-rerank.provider';
import {
  ADMIN_AUDIENCES,
  CompanyKnowledgeSearchService,
} from '../company-knowledge/company-knowledge-search.service';
import { HelpArticlesService } from '../help/help-articles.service';
import {
  HelpSearchLimiter,
  HelpSearchService,
  normalizeSearchText,
} from '../help/help-search.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { SystemSettingsService } from '../settings/system-settings.service';
import {
  documentIdOf,
  evaluationGroup,
  evaluationPart,
  expectedDocuments,
  parseQuestions,
  summarize,
  type EvaluationRow,
} from './search-evaluation';

const DATABASE = /^enterprise_service_desk_manual(?:_[a-z0-9]+)?$/;
const LONGEST_WAIT_MS = 65_000;
const RETRY_WAIT_MS = 10_000;
const GEMINI_ATTEMPTS = 5;
const KEYWORD_SESSIONS = 4;
const SEARCH_SOURCES = [
  '../company-knowledge/company-knowledge-search.service',
  '../help/help-search.service',
  '../help/help-articles.service',
  '../help/help-search-cursor',
  '../common/search/keyword-ranking',
  './search-evaluation',
];

class GeminiPaused extends Error {}

class CachedEmbeddings extends CompanyKnowledgeEmbeddingProvider {
  private readonly vectors = new Map<string, number[]>();

  constructor(private readonly file: string) {
    super();
    if (existsSync(file))
      for (const line of readFileSync(file, 'utf8')
        .split('\n')
        .filter(Boolean)) {
        const entry = JSON.parse(line) as { key: string; vector: number[] };
        this.vectors.set(entry.key, entry.vector);
      }
  }

  private key(text: string) {
    return createHash('sha256').update(`${this.model}\n${text}`).digest('hex');
  }

  has(text: string) {
    return this.vectors.has(this.key(text));
  }

  async prepare(text: string) {
    const key = this.key(text);
    if (this.vectors.has(key)) return;
    for (let attempt = 1; ; attempt += 1) {
      try {
        const vector = await super.embedQuery(text);
        this.vectors.set(key, vector);
        appendFileSync(this.file, `${JSON.stringify({ key, vector })}\n`);
        return;
      } catch (error) {
        if (
          !(error instanceof CompanyKnowledgeEmbeddingError) ||
          !['quota', 'unavailable', 'timeout'].includes(error.kind)
        )
          throw error;
        const wait = error.retryAfterMs ?? RETRY_WAIT_MS * attempt;
        if (attempt >= GEMINI_ATTEMPTS || wait > LONGEST_WAIT_MS)
          throw new GeminiPaused(error.message);
        await new Promise((done) => setTimeout(done, wait));
      }
    }
  }

  override embedQuery(query: string): Promise<number[]> {
    const vector = this.vectors.get(this.key(query));
    return vector
      ? Promise.resolve(vector)
      : Promise.reject(new CompanyKnowledgeEmbeddingError('unavailable'));
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      label: { type: 'string' },
      mode: { type: 'string', default: 'keyword' },
      data: { type: 'string', default: '../evals/data' },
      questions: { type: 'string', default: '../evals/search' },
      database: { type: 'string', default: 'enterprise_service_desk_manual' },
      part: { type: 'string', default: 'all' },
    },
  });
  const label = values.label ?? '';
  if (!/^[a-z0-9-]{1,40}$/.test(label))
    throw new Error('--label is required: lowercase letters, digits, dashes');
  if (values.mode !== 'keyword' && values.mode !== 'hybrid')
    throw new Error('--mode must be keyword or hybrid');
  if (!['all', 'tuning', 'held-out'].includes(values.part))
    throw new Error('--part must be all, tuning or held-out');
  const hybrid = values.mode === 'hybrid';
  const url = new URL(process.env.DATABASE_URL ?? '');
  const name = values.database;
  if (!DATABASE.test(name))
    throw new Error('--database must be the manual database or a copy of it');
  url.pathname = `/${name}`;
  const data = resolve(values.data);
  const output = join(data, 'results');
  mkdirSync(output, { recursive: true });

  const client = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: url.toString(),
      max: hybrid ? 1 : KEYWORD_SESSIONS,
      ...(hybrid ? {} : { options: '-c default_transaction_read_only=on' }),
    }),
  });
  try {
    if (hybrid) {
      await client.$executeRaw`
        CREATE TEMP TABLE "HelpQueryEmbedding"
          (LIKE public."HelpQueryEmbedding" INCLUDING ALL)
      `;
      await client.$executeRaw`SET default_transaction_read_only = on`;
    }
    const [{ database, readOnly }] = await client.$queryRaw<
      { database: string; readOnly: string }[]
    >`SELECT current_database() AS "database",
             current_setting('transaction_read_only') AS "readOnly"`;
    if (database !== name || readOnly !== 'on')
      throw new Error('The evaluation needs a read-only session');

    const prisma = client as unknown as PrismaService;
    const disabled = new CompanyKnowledgeEmbeddingProvider(fetch, {});
    const cached = new CachedEmbeddings(join(output, 'query-vectors.jsonl'));
    if (hybrid && !cached.enabled)
      throw new Error('Hybrid mode needs GEMINI_API_KEY');
    const embeddings = hybrid ? cached : disabled;
    const documents = new CompanyKnowledgeSearchService(
      prisma,
      embeddings,
      new CompanyKnowledgeRerankProvider(fetch, {}),
    );
    const limiter = new HelpSearchLimiter(localLimits());
    limiter.tryUse = () => Promise.resolve(true);
    const articles = new HelpSearchService(
      prisma,
      {
        get: () =>
          Promise.resolve({ helpSearchMode: hybrid ? 'HYBRID' : 'KEYWORD' }),
      } as unknown as SystemSettingsService,
      embeddings,
      limiter,
    );
    const center = new HelpArticlesService(prisma, articles);
    const reader = { id: 0, role: UserRole.EMPLOYEE };
    const articleTitles = new Map(
      readArticleTitles(join(data, 'articles')).map(({ id, title }) => [
        title,
        id,
      ]),
    );

    const plain = (text: string) => text.replace(/\s+/g, ' ').trim();
    const search = async (text: string, hybridWords?: 'ranked') =>
      (
        await documents.search({
          query: text,
          audiences: ADMIN_AUDIENCES,
          limit: 10,
          hybridWords,
        })
      ).results.map(({ documentTitle }) => documentIdOf(documentTitle));
    const articleId = ({ id, title }: { id: number; title: string }) =>
      articleTitles.get(title) ?? `article-${id}`;
    const answerKey = (name: string) =>
      parseQuestions(readFileSync(join(data, 'answer_key', name), 'utf8'));
    const written = (name: string) =>
      parseQuestions(
        readFileSync(join(resolve(values.questions), name), 'utf8'),
      );
    const additions = written('extra.jsonl');
    const extra = (set: string) =>
      additions.filter((question) => question.set === set);
    const documentQuestions = [
      ...answerKey('golden.jsonl'),
      ...extra('documents'),
    ];

    const asTyped = async (text: string) => {
      const typed = { contains: text.replace(/[\\%_]/g, '\\$&') };
      const mode = 'insensitive' as const;
      const rows = await client.helpArticle.findMany({
        where: {
          status: { not: 'ARCHIVED' },
          publishedVersion: {
            OR: [{ title: { ...typed, mode } }, { body: { ...typed, mode } }],
          },
        },
        select: { id: true, publishedVersion: { select: { title: true } } },
      });
      return rows.map(({ id, publishedVersion }) =>
        articleId({ id, title: publishedVersion!.title }),
      );
    };
    const lost: { id: string; missing: string[] }[] = [];

    const sets = [
      {
        name: 'center',
        questions: [
          ...written('picker.jsonl'),
          ...written('help-center.jsonl'),
        ],
        depth: 3,
        meaning: false,
        text: plain,
        run: async (text: string) =>
          (await center.list(reader, { search: text, limit: 100 })).items.map(
            articleId,
          ),
      },
      {
        name: 'picker',
        questions: written('picker.jsonl'),
        depth: 3,
        meaning: false,
        text: plain,
        run: async (text: string) => (await articles.pick(text)).map(articleId),
      },
      {
        name: 'articles',
        questions: [
          ...answerKey('articles_golden.jsonl'),
          ...extra('articles'),
        ],
        depth: 3,
        meaning: true,
        text: normalizeSearchText,
        run: async (text: string) =>
          (await articles.suggest(0, text)).articles.map(articleId),
      },
      {
        name: 'documents',
        questions: documentQuestions,
        depth: 5,
        meaning: true,
        text: plain,
        run: (text: string) => search(text),
      },
      {
        name: 'tickets',
        questions: documentQuestions,
        depth: 5,
        meaning: true,
        text: plain,
        run: (text: string) => search(text, 'ranked'),
      },
    ];
    const code = createHash('sha256');
    for (const source of SEARCH_SOURCES)
      code.update(
        readFileSync(`${join(__dirname, source)}${extname(__filename)}`),
      );
    const version = code.digest('hex').slice(0, 12);

    const results: Record<string, unknown> = {};
    let stopped = false;
    for (const set of sets) {
      const questions = set.questions.filter(
        (question) =>
          values.part === 'all' ||
          evaluationPart(evaluationGroup(question)) === values.part,
      );
      const progress = join(
        output,
        `${label}-${values.mode}-${set.name}-${version}.progress.jsonl`,
      );
      const rows = existsSync(progress)
        ? readFileSync(progress, 'utf8')
            .split('\n')
            .filter(Boolean)
            .map((line) => JSON.parse(line) as EvaluationRow)
        : [];
      const done = new Set(rows.map((row) => row.id));
      const waiting = questions.filter(({ id }) => !done.has(id));
      const work = async () => {
        for (
          let question = waiting.shift();
          question;
          question = waiting.shift()
        ) {
          const text = set.text(question.question);
          try {
            if (hybrid && set.meaning) {
              if (stopped && !cached.has(text)) continue;
              await cached.prepare(text);
            }
          } catch (error) {
            if (!(error instanceof GeminiPaused)) throw error;
            stopped = true;
            process.stdout.write(`${error.message}\n`);
            continue;
          }
          const started = performance.now();
          const returned = await set.run(text);
          const milliseconds = Math.round(performance.now() - started);
          const row: EvaluationRow = {
            id: question.id,
            type: question.type,
            group: evaluationGroup(question),
            expected: expectedDocuments(question),
            returned,
            milliseconds,
          };
          rows.push(row);
          appendFileSync(progress, `${JSON.stringify(row)}\n`);
        }
      };
      await Promise.all(
        Array.from({ length: hybrid ? 1 : KEYWORD_SESSIONS }, work),
      );
      if (set.name === 'center')
        for (const question of questions) {
          const row = rows.find(({ id }) => id === question.id);
          const missing = (await asTyped(set.text(question.question))).filter(
            (id) => !row?.returned.includes(id),
          );
          if (missing.length) lost.push({ id: question.id, missing });
        }
      results[set.name] = {
        ...(set.name === 'center' ? { missingTypedText: lost } : {}),
        finished: questions.filter(({ id }) =>
          rows.some((row) => row.id === id),
        ).length,
        total: questions.length,
        notRun: questions
          .filter(({ id }) => !rows.some((row) => row.id === id))
          .map(({ id }) => id),
        ...summarize(
          rows.filter((row) => questions.some(({ id }) => id === row.id)),
          set.depth,
        ),
      };
    }
    const file = join(
      output,
      `${label}-${values.mode}${values.part === 'all' ? '' : `-${values.part}`}.json`,
    );
    writeFileSync(
      file,
      `${JSON.stringify({ label, mode: values.mode, part: values.part, searchVersion: version, complete: !stopped, results }, null, 2)}\n`,
    );
    process.stdout.write(`${file}\n`);
    if (stopped) {
      process.stdout.write(
        'Gemini stopped answering. Run the same command later to continue.\n',
      );
      process.exitCode = 2;
    }
  } finally {
    await client.$disconnect();
  }
}

function readArticleTitles(folder: string) {
  return readdirSync(folder)
    .filter((name) => /^ART-\d+_.*\.md$/.test(name))
    .map((name) => ({
      id: documentIdOf(name),
      title: readFileSync(join(folder, name), 'utf8')
        .split('\n')[0]
        .replace(/^#\s*/, '')
        .trim(),
    }));
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? error.message : 'The evaluation failed'}\n`,
  );
  process.exitCode = 1;
});
