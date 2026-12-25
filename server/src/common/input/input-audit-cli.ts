import { Logger } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client';
import { recordAudit, type AuditEntityType } from '../../audit/audit';
import { PrismaService } from '../../prisma/prisma.service';
import { serializable } from '../../prisma/transactions';
import { findNameClash } from './name-clash';
import { cleanName, nameProblem } from './text-rules';

type Out = (line: string) => void;
type Row = { id: number; value: string | null };
type Source = {
  key: string;
  field: string;
  maxLength: number;
  unique: boolean;
  audit?: AuditEntityType;
  load: (db: Prisma.TransactionClient) => Promise<Row[]>;
  save?: (
    db: Prisma.TransactionClient,
    id: number,
    value: string,
  ) => Promise<unknown>;
};

const sources: Source[] = [
  {
    key: 'Region',
    field: 'name',
    maxLength: 100,
    unique: true,
    audit: 'Region',
    load: (db) =>
      db.region.findMany({ select: { id: true, name: true } }).then(named),
    save: (db, id, name) => db.region.update({ where: { id }, data: { name } }),
  },
  {
    key: 'Department',
    field: 'name',
    maxLength: 100,
    unique: true,
    audit: 'Department',
    load: (db) =>
      db.department.findMany({ select: { id: true, name: true } }).then(named),
    save: (db, id, name) =>
      db.department.update({ where: { id }, data: { name } }),
  },
  {
    key: 'Specialty',
    field: 'name',
    maxLength: 100,
    unique: true,
    audit: 'Specialty',
    load: (db) =>
      db.specialty.findMany({ select: { id: true, name: true } }).then(named),
    save: (db, id, name) =>
      db.specialty.update({ where: { id }, data: { name } }),
  },
  {
    key: 'Team',
    field: 'name',
    maxLength: 150,
    unique: true,
    audit: 'Team',
    load: (db) =>
      db.team.findMany({ select: { id: true, name: true } }).then(named),
    save: (db, id, name) => db.team.update({ where: { id }, data: { name } }),
  },
  {
    key: 'TicketCategory',
    field: 'name',
    maxLength: 100,
    unique: true,
    audit: 'Category',
    load: (db) =>
      db.ticketCategory
        .findMany({ select: { id: true, name: true } })
        .then(named),
    save: (db, id, name) =>
      db.ticketCategory.update({ where: { id }, data: { name } }),
  },
  {
    key: 'TicketTag',
    field: 'name',
    maxLength: 100,
    unique: true,
    audit: 'Tag',
    load: (db) =>
      db.ticketTag.findMany({ select: { id: true, name: true } }).then(named),
    save: (db, id, name) =>
      db.ticketTag.update({ where: { id }, data: { name } }),
  },
  {
    key: 'User',
    field: 'displayName',
    maxLength: 100,
    unique: false,
    audit: 'User',
    load: (db) =>
      db.user
        .findMany({ select: { id: true, displayName: true } })
        .then((rows) => rows.map((r) => ({ id: r.id, value: r.displayName }))),
    save: (db, id, displayName) =>
      db.user.update({ where: { id }, data: { displayName } }),
  },
  {
    key: 'User',
    field: 'jobTitle',
    maxLength: 100,
    unique: false,
    audit: 'User',
    load: (db) =>
      db.user
        .findMany({ select: { id: true, jobTitle: true } })
        .then((rows) => rows.map((r) => ({ id: r.id, value: r.jobTitle }))),
    save: (db, id, jobTitle) =>
      db.user.update({ where: { id }, data: { jobTitle } }),
  },
  {
    key: 'Ticket',
    field: 'title',
    maxLength: 200,
    unique: false,
    audit: 'Ticket',
    load: (db) =>
      db.ticket
        .findMany({ select: { id: true, title: true } })
        .then((rows) => rows.map((r) => ({ id: r.id, value: r.title }))),
    save: (db, id, title) =>
      db.ticket.update({ where: { id }, data: { title } }),
  },
  {
    key: 'Subtask',
    field: 'title',
    maxLength: 200,
    unique: false,
    load: (db) =>
      db.subtask
        .findMany({ select: { id: true, title: true } })
        .then((rows) => rows.map((r) => ({ id: r.id, value: r.title }))),
  },
  {
    key: 'HelpArticleVersion',
    field: 'title',
    maxLength: 200,
    unique: false,
    load: (db) =>
      db.helpArticleVersion
        .findMany({ select: { id: true, title: true } })
        .then((rows) => rows.map((r) => ({ id: r.id, value: r.title }))),
  },
  {
    key: 'ReplyTemplate',
    field: 'title',
    maxLength: 80,
    unique: false,
    load: (db) =>
      db.replyTemplate
        .findMany({ select: { id: true, title: true } })
        .then((rows) => rows.map((r) => ({ id: r.id, value: r.title }))),
  },
  {
    key: 'SavedTicketView',
    field: 'name',
    maxLength: 60,
    unique: false,
    load: (db) =>
      db.savedTicketView
        .findMany({ select: { id: true, name: true } })
        .then(named),
  },
];

function named(rows: { id: number; name?: string; value?: string }[]): Row[] {
  return rows.map((r) => ({ id: r.id, value: r.name ?? r.value ?? null }));
}

export function repairName(value: string): string {
  return cleanName(
    value
      .replace(/[\p{Cc}\u2028\u2029]+/gu, ' ')
      .replace(/[\u202A-\u202E\u2066-\u2069]/gu, ''),
  );
}

export type NameFinding = {
  source: string;
  field: string;
  id: number;
  value: string;
  problem: string;
  proposed: string;
  blocker: string | null;
};

function describeProblem(value: string, cleaned: string) {
  const problem = nameProblem(cleaned, 'value');
  if (problem) return problem.replace(/^value /, '');
  if (value === cleaned) return null;
  const issues = [
    value.normalize('NFC') !== value && 'is not NFC-normalised',
    cleanName(value.replace(/\p{Zs}+/gu, ' ')) !==
      value.replace(/\p{Zs}+/gu, ' ').trim() && 'has invisible characters',
    /\p{Zs}{2,}|^\p{Zs}|\p{Zs}$|[^\S ]/u.test(value) &&
      'has extra or unusual spaces',
  ].filter(Boolean);
  return issues.join(' and ') || 'is not in its cleaned form';
}

export async function findNameProblems(
  db: Prisma.TransactionClient,
): Promise<NameFinding[]> {
  const findings: NameFinding[] = [];
  for (const source of sources) {
    const rows = (await source.load(db)).filter(
      (r): r is { id: number; value: string } => r.value !== null,
    );
    for (const row of rows) {
      const problem = describeProblem(row.value, cleanName(row.value));
      if (!problem) continue;
      const proposed = repairName(row.value);
      const blocker = !source.save
        ? 'not changed by this tool: rename it in the app'
        : nameProblem(proposed)
          ? 'nothing usable is left after cleaning: rename it in the app'
          : proposed.length > source.maxLength
            ? 'too long after cleaning: rename it in the app'
            : source.unique &&
                findNameClash(
                  rows.map((r) => ({ id: r.id, name: r.value })),
                  proposed,
                  { exceptId: row.id },
                )
              ? 'the cleaned name is already used by another record'
              : null;
      findings.push({
        source: source.key,
        field: source.field,
        id: row.id,
        value: row.value,
        problem,
        proposed,
        blocker,
      });
    }
  }
  return findings;
}

function parseOnly(values: string[]) {
  const only = new Set<string>();
  for (const value of values.flatMap((v) => v.split(','))) {
    if (!/^[A-Za-z]+:\d+$/.test(value))
      throw new Error(
        'Usage: input:audit [--fix [Source:id,...]]  e.g. --fix Region:8,User:5',
      );
    only.add(value);
  }
  return only;
}

export function parseAuditArgs(argv: string[]) {
  if (!argv.length) return { fix: false, only: new Set<string>() };
  if (argv[0] !== '--fix')
    throw new Error(
      'Usage: input:audit [--fix [Source:id,...]]  e.g. --fix Region:8,User:5',
    );
  return { fix: true, only: parseOnly(argv.slice(1)) };
}

export async function runInputAudit({
  prisma,
  fix,
  only,
  out,
}: {
  prisma: PrismaService;
  fix: boolean;
  only: Set<string>;
  out: Out;
}) {
  const findings = await prisma.$transaction((db) => findNameProblems(db));
  if (!findings.length) {
    out('No stored names break the input rules.');
    return { findings, fixed: [] as NameFinding[] };
  }
  out(`${findings.length} stored name(s) break the input rules:`);
  for (const f of findings)
    out(
      `- ${f.source}:${f.id} ${f.field} ${JSON.stringify(f.value)}: ${f.problem}. ` +
        (f.blocker
          ? `Not fixable here: ${f.blocker}.`
          : `--fix would change it to ${JSON.stringify(f.proposed)}.`),
    );
  const fixed: NameFinding[] = [];
  if (!fix) {
    out('Report only: nothing was changed. Run with --fix to apply.');
    return { findings, fixed };
  }
  for (const f of findings) {
    const key = `${f.source}:${f.id}`;
    if (f.blocker || (only.size && !only.has(key))) continue;
    const source = sources.find(
      (s) => s.key === f.source && s.field === f.field,
    )!;
    try {
      await serializable(prisma, async (db) => {
        const [current] = (await source.load(db)).filter((r) => r.id === f.id);
        if (current?.value !== f.value) throw new Error('changed meanwhile');
        await source.save!(db, f.id, f.proposed);
        await recordAudit(db, {
          action: 'input.cleaned',
          entityType: source.audit!,
          entityId: f.id,
          entityLabel: f.proposed,
          actor: null,
          before: { [f.field]: f.value },
          after: { [f.field]: f.proposed },
          details: { source: 'input audit', problem: f.problem },
        });
      });
      fixed.push(f);
      out(`Fixed ${key} ${f.field}: ${JSON.stringify(f.proposed)}.`);
    } catch (error) {
      out(
        `Skipped ${key}: ${(error instanceof Error ? (error.message.trim().split('\n').pop() ?? '') : String(error)).replace(/\.$/, '')}.`,
      );
    }
  }
  out(`${fixed.length} record(s) changed, each with an audit entry.`);
  return { findings, fixed };
}

async function main() {
  Logger.overrideLogger(['error', 'warn']);
  const { fix, only } = parseAuditArgs(process.argv.slice(2));
  const prisma = new PrismaService();
  try {
    await runInputAudit({
      prisma,
      fix,
      only,
      out: (line) => console.log(line),
    });
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}

if (require.main === module)
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
