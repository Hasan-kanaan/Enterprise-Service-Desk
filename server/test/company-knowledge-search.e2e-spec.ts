import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import type { PrismaService } from '../src/prisma/prisma.service';
import type { CompanyKnowledgeEmbeddingProvider } from '../src/company-knowledge/company-knowledge-embedding.provider';
import type { CompanyKnowledgeRerankProvider } from '../src/company-knowledge/company-knowledge-rerank.provider';
import {
  ADMIN_AUDIENCES,
  CompanyKnowledgeSearchService,
} from '../src/company-knowledge/company-knowledge-search.service';

const DIMENSIONS = 768;
const MODEL = 'gemini-embedding-2';

function axis(index: number): number[] {
  const values = new Array<number>(DIMENSIONS).fill(0);
  values[index] = 1;
  return values;
}

describe('Company Knowledge hybrid search (PostgreSQL)', () => {
  const schema = `company_knowledge_search_${randomUUID().replaceAll('-', '')}`;
  let sql: Client | undefined;
  let db: PrismaClient | undefined;
  let schemaCreated = false;
  const chunkIds: Record<string, number> = {};
  let switchVersionId = 0;

  async function insert<T>(text: string, values: unknown[]): Promise<T> {
    const result = await sql!.query(text, values);
    return result.rows[0] as T;
  }

  async function seedVersion(options: {
    title: string;
    userId: number;
    chunks: Array<{ key: string; text: string; vector?: number }>;
  }) {
    const document = await insert<{ id: number }>(
      `INSERT INTO "CompanyKnowledgeDocument" ("title", "updatedAt") VALUES ($1, now()) RETURNING "id"`,
      [options.title],
    );
    const version = await insert<{ id: number }>(
      `INSERT INTO "CompanyKnowledgeDocumentVersion"
         ("documentId", "versionNumber", "uploadedById", "originalName", "contentType",
          "byteSize", "sha256", "storageKey", "status", "updatedAt")
       VALUES ($1, 1, $2, 'policy.md', 'text/markdown', 10, $3, $4, 'READY_FOR_REVIEW', now())
       RETURNING "id"`,
      [document.id, options.userId, 'a'.repeat(64), randomUUID()],
    );
    const revisionId = await seedRevision(version.id, 1, options.chunks);
    return { documentId: document.id, versionId: version.id, revisionId };
  }

  async function seedRevision(
    versionId: number,
    revisionNumber: number,
    chunks: Array<{ key: string; text: string; vector?: number }>,
    algorithmVersion = 'v1',
  ) {
    const revision = await insert<{ id: number }>(
      `INSERT INTO "CompanyKnowledgeExtractionRevision"
         ("versionId", "revisionNumber", "text", "sourceSha256", "extractorVersion",
          "normalizationVersion", "projectionVersion", "provenanceStatus")
       VALUES ($1, $2, $3, $4, 'test', 'test', 'test', 'UNAVAILABLE')
       RETURNING "id"`,
      [
        versionId,
        revisionNumber,
        chunks.map((chunk) => chunk.text).join('\n\n'),
        'a'.repeat(64),
      ],
    );
    await seedRun(revision.id, chunks, algorithmVersion);
    return revision.id;
  }

  async function seedRun(
    revisionId: number,
    chunks: Array<{ key: string; text: string; vector?: number }>,
    algorithmVersion: string,
  ) {
    const run = await insert<{ id: number }>(
      `INSERT INTO "CompanyKnowledgeChunkingRun"
         ("revisionId", "algorithm", "algorithmVersion", "configurationHash")
       VALUES ($1, 'markdown-sections', $2, $3)
       RETURNING "id"`,
      [revisionId, algorithmVersion, 'b'.repeat(64)],
    );
    let offset = 0;
    for (const [ordinal, chunk] of chunks.entries()) {
      const row = await insert<{ id: number }>(
        `INSERT INTO "CompanyKnowledgeChunk"
           ("runId", "revisionId", "ordinal", "startUtf16", "endUtf16", "sectionPath", "text")
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING "id"`,
        [
          run.id,
          revisionId,
          ordinal + 1,
          offset,
          offset + chunk.text.length,
          JSON.stringify(['Overview']),
          chunk.text,
        ],
      );
      offset += chunk.text.length + 2;
      chunkIds[chunk.key] = row.id;
      if (chunk.vector !== undefined)
        await sql!.query(
          `INSERT INTO "CompanyKnowledgeChunkEmbedding" ("chunkId", "revisionId", "model", "embedding")
           VALUES ($1, $2, $3, $4::public.vector)`,
          [row.id, revisionId, MODEL, `[${axis(chunk.vector).join(',')}]`],
        );
    }
  }

  async function publish(
    versionId: number,
    revisionId: number,
    userId: number,
    status: 'PUBLISHED' | 'DEACTIVATED',
    searchIndexStatus: 'READY' | 'PENDING',
  ) {
    await sql!.query(
      `UPDATE "CompanyKnowledgeDocumentVersion"
       SET "status" = $2::"CompanyKnowledgeVersionStatus",
           "approvedExtractionRevisionId" = $3, "approvedById" = $4,
           "approvedAt" = now(),
           "searchIndexStatus" = $5::"CompanyKnowledgeSearchIndexStatus",
           "searchIndexedAt" = CASE WHEN $5::text = 'READY' THEN now() ELSE NULL END
       WHERE "id" = $1`,
      [versionId, status, revisionId, userId, searchIndexStatus],
    );
  }

  function service(options: {
    embeddingsEnabled?: boolean;
    queryVector?: number[];
    rerank?: jest.Mock;
  }) {
    const embeddings = {
      enabled: options.embeddingsEnabled ?? true,
      model: MODEL,
      embedQuery: jest.fn().mockResolvedValue(options.queryVector ?? axis(0)),
    } as unknown as CompanyKnowledgeEmbeddingProvider;
    const reranker = {
      enabled: Boolean(options.rerank),
      rerank: options.rerank ?? jest.fn(),
    } as unknown as CompanyKnowledgeRerankProvider;
    return new CompanyKnowledgeSearchService(
      db as unknown as PrismaService,
      embeddings,
      reranker,
    );
  }

  beforeAll(async () => {
    const connectionString = process.env.TEST_DATABASE_URL;
    if (!connectionString)
      throw new Error(
        'TEST_DATABASE_URL is required for this integration test',
      );
    const url = new URL(connectionString);
    if (
      !url.pathname.endsWith('_test') ||
      !['localhost', '127.0.0.1', '::1'].includes(url.hostname)
    )
      throw new Error(
        'Company Knowledge integration tests require a local PostgreSQL database ending in _test',
      );

    sql = new Client({ connectionString });
    await sql.connect();
    await sql.query(`CREATE SCHEMA "${schema}"`);
    schemaCreated = true;
    await sql.query(`SET search_path TO "${schema}"`);
    await sql.query(
      `CREATE TABLE "User" ("id" SERIAL NOT NULL, "displayName" VARCHAR(100) NOT NULL DEFAULT 'Test user', CONSTRAINT "User_pkey" PRIMARY KEY ("id"))`,
    );
    for (const migration of [
      '20261127120000_company_knowledge_documents',
      '20261127230000_company_knowledge_processing_queue',
      '20261128000000_company_knowledge_processing_started_at',
      '20261201130000_company_knowledge_docling_attempts',
      '20261202215410_company_knowledge_provenance_schema',
      '20261203112543_company_knowledge_mapped_source_association_validation',
      '20261205120000_company_knowledge_editable_markdown',
      '20261205180000_company_knowledge_publication_and_chunks',
      '20261205220000_company_knowledge_embeddings',
      '20261222200000_company_knowledge_words',
      '20261224120000_document_audience',
    ])
      await sql.query(
        readFileSync(
          join(__dirname, '../prisma/migrations', migration, 'migration.sql'),
          'utf8',
        ),
      );

    url.searchParams.set('options', `-c search_path=${schema}`);
    db = new PrismaClient({
      adapter: new PrismaPg({ connectionString: url.toString() }, { schema }),
    });
    await db.$connect();

    const user = await insert<{ id: number }>(
      `INSERT INTO "User" DEFAULT VALUES RETURNING "id"`,
      [],
    );

    const vpn = await seedVersion({
      title: 'VPN Policy',
      userId: user.id,
      chunks: [
        { key: 'staleRun', text: 'Legacy VPN client instructions.', vector: 3 },
      ],
    });
    await seedRun(
      vpn.revisionId,
      [
        {
          key: 'vpnClient',
          text: 'Connect to the corporate VPN with the GlobalProtect client before opening internal tools.',
          vector: 1,
        },
        {
          key: 'mfa',
          text: 'Remote sign-in always requires multi-factor authentication on a registered phone.',
          vector: 0,
        },
        {
          key: 'printers',
          text: 'Office printers are managed by facilities.',
          vector: 5,
        },
      ],
      'v2',
    );
    await seedRevision(vpn.versionId, 2, [
      { key: 'draft', text: 'Draft: VPN client will be replaced.', vector: 0 },
    ]);
    await publish(vpn.versionId, vpn.revisionId, user.id, 'PUBLISHED', 'READY');

    const pending = await seedVersion({
      title: 'Remote Access FAQ',
      userId: user.id,
      chunks: [{ key: 'pending', text: 'The VPN client is optional.' }],
    });
    await publish(
      pending.versionId,
      pending.revisionId,
      user.id,
      'PUBLISHED',
      'PENDING',
    );

    const switches = await seedVersion({
      title: 'MAN-002_managed_switch_guide.pdf',
      userId: user.id,
      chunks: [
        {
          key: 'switchPorts',
          text: 'Each port has a status light. Amber means the cable is faulty.',
          vector: 7,
        },
        {
          key: 'switchWarranty',
          text: 'Warranty claims go to the supplier within two years.',
          vector: 8,
        },
      ],
    });
    switchVersionId = switches.versionId;
    await publish(
      switches.versionId,
      switches.revisionId,
      user.id,
      'PUBLISHED',
      'READY',
    );

    const old = await seedVersion({
      title: 'Old VPN Guide',
      userId: user.id,
      chunks: [
        { key: 'deactivated', text: 'Use the old VPN client.', vector: 0 },
      ],
    });
    await publish(
      old.versionId,
      old.revisionId,
      user.id,
      'DEACTIVATED',
      'READY',
    );
  });

  afterAll(async () => {
    await db?.$disconnect();
    if (schemaCreated && sql)
      await sql.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await sql?.end();
  });

  it('fuses keyword and semantic matches from published, searchable versions only', async () => {
    const response = await service({ queryVector: axis(0) }).search({
      audiences: ADMIN_AUDIENCES,
      query: 'vpn client',
    });
    expect(response).toMatchObject({ mode: 'hybrid', reranked: false });
    const ids = response.results.map((result) => result.chunkId);
    expect(ids).toEqual(
      expect.arrayContaining([chunkIds.vpnClient, chunkIds.mfa]),
    );
    for (const hidden of ['staleRun', 'draft', 'pending', 'deactivated'])
      expect(ids).not.toContain(chunkIds[hidden]);
    const vpnClient = response.results.find(
      (result) => result.chunkId === chunkIds.vpnClient,
    )!;
    expect(vpnClient).toMatchObject({
      documentTitle: 'VPN Policy',
      sectionPath: ['Overview'],
      keywordRank: 1,
    });
    const mfa = response.results.find(
      (result) => result.chunkId === chunkIds.mfa,
    )!;
    expect(mfa).toMatchObject({ keywordRank: null, semanticRank: 1 });
    expect(mfa.similarity).toBeCloseTo(1);
  });

  it('matches stemmed words and the document title by keyword alone', async () => {
    const response = await service({ embeddingsEnabled: false }).search({
      audiences: ADMIN_AUDIENCES,
      query: 'connecting policy',
    });
    expect(response.mode).toBe('keyword');
    expect(response.results[0]?.chunkId).toBe(chunkIds.vpnClient);
    expect(response.results.every((r) => r.semanticRank === null)).toBe(true);
  });

  const keywordIds = async (query: string) =>
    (
      await service({ embeddingsEnabled: false }).search({
        audiences: ADMIN_AUDIENCES,
        query,
      })
    ).results.map((result) => result.chunkId);

  it('finds a passage when only some of the words match', async () => {
    const ids = await keywordIds(
      'why is the amber light on my switch blinking',
    );
    expect(ids[0]).toBe(chunkIds.switchPorts);
    expect(ids).not.toContain(chunkIds.printers);
  });

  it('matches words of a file name used as the title', async () => {
    expect(await keywordIds('managed switch guide')).toEqual(
      expect.arrayContaining([chunkIds.switchPorts, chunkIds.switchWarranty]),
    );
  });

  it('corrects typos with words from published documents only', async () => {
    expect((await keywordIds('waranty suplier'))[0]).toBe(
      chunkIds.switchWarranty,
    );
    expect((await keywordIds('globalprotekt'))[0]).toBe(chunkIds.vpnClient);
  });

  it('returns nothing when no important word matches', async () => {
    expect(await keywordIds('is there a swimming pool')).toEqual([]);
    for (const query of ['what is the', 'over', 'please help'])
      expect(await keywordIds(query)).toEqual([]);
    expect(await keywordIds("' | & ! ( :*")).toEqual([]);
  });

  it('keeps the typo word list current as documents are deactivated', async () => {
    const words = async () =>
      (
        await sql!.query<{ word: string }>(
          `SELECT "word" FROM "CompanyKnowledgeWord" WHERE "versionId" = $1`,
          [switchVersionId],
        )
      ).rows.map((row) => row.word);
    const setStatus = (status: string) =>
      sql!.query(
        `UPDATE "CompanyKnowledgeDocumentVersion"
         SET "status" = $2::"CompanyKnowledgeVersionStatus" WHERE "id" = $1`,
        [switchVersionId, status],
      );
    expect(await words()).toContain('warranty');
    await setStatus('DEACTIVATED');
    expect(await words()).toEqual([]);
    expect(await keywordIds('warranty')).toEqual([]);
    await setStatus('PUBLISHED');
    expect(await words()).toContain('warranty');
  });

  it('reorders by reranker grade and drops unrelated results', async () => {
    const rerank = jest.fn(
      (_query: string, passages: Array<{ text: string }>) =>
        Promise.resolve(
          passages.map((passage) =>
            passage.text.includes('multi-factor')
              ? 3
              : passage.text.includes('GlobalProtect')
                ? 2
                : 0,
          ),
        ),
    );
    const response = await service({ queryVector: axis(0), rerank }).search({
      audiences: ADMIN_AUDIENCES,
      query: 'vpn client',
    });
    expect(rerank).toHaveBeenCalledWith('vpn client', expect.any(Array));
    expect(response.reranked).toBe(true);
    expect(response.results.map((result) => result.chunkId)).toEqual([
      chunkIds.mfa,
      chunkIds.vpnClient,
    ]);
    expect(response.results.map((result) => result.relevance)).toEqual([3, 2]);
  });

  it('keeps the fused order when reranking fails', async () => {
    const rerank = jest.fn().mockRejectedValue(new Error('quota'));
    const response = await service({ queryVector: axis(0), rerank }).search({
      audiences: ADMIN_AUDIENCES,
      query: 'vpn client',
    });
    expect(response.reranked).toBe(false);
    expect(response.results.length).toBeGreaterThan(0);
    expect(response.results.every((r) => r.relevance === null)).toBe(true);
  });

  it('corrects typos only with words from documents the search may read', async () => {
    const { id: userId } = await insert<{ id: number }>(
      `SELECT "id" FROM "User" LIMIT 1`,
      [],
    );
    for (const [key, audience] of [
      ['zebrafish', 'SUPPORT'],
      ['zebrafinch', 'EVERYONE'],
    ]) {
      const seeded = await seedVersion({
        title: `${audience} notes`,
        userId,
        chunks: [{ key, text: `Notes about the ${key}.` }],
      });
      await sql!.query(
        `UPDATE "CompanyKnowledgeDocument" SET "audience" = $2::"CompanyKnowledgeAudience" WHERE "id" = $1`,
        [seeded.documentId, audience],
      );
      await publish(
        seeded.versionId,
        seeded.revisionId,
        userId,
        'PUBLISHED',
        'READY',
      );
    }
    const words = service({ embeddingsEnabled: false });
    const all = await words.search({
      query: 'zebrafis',
      audiences: ADMIN_AUDIENCES,
    });
    expect(all.results.map((r) => r.chunkId)).toEqual([chunkIds.zebrafish]);
    const everyone = await words.searchForEveryone({
      query: 'zebrafis',
      vector: null,
      minSimilarity: 0.55,
      limit: 3,
    });
    expect(everyone.map((r) => r.chunkId)).toEqual([chunkIds.zebrafinch]);
  });
});
