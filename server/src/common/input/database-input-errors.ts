import { Prisma } from '../../../generated/prisma/client';

const PRISMA_INPUT_CODES = new Set(['P2000', 'P2020', 'P2033']);
const POSTGRES_INPUT_CODES = new Set([
  '22001',
  '22003',
  '22021',
  '22P02',
  '22P05',
  '54000',
]);

function postgresCode(meta: unknown): string | undefined {
  const adapter = (meta as { driverAdapterError?: { cause?: unknown } } | null)
    ?.driverAdapterError?.cause as
    { originalCode?: unknown; code?: unknown } | undefined;
  const code = adapter?.originalCode ?? adapter?.code;
  return typeof code === 'string' ? code : undefined;
}

export function isDatabaseInputError(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
  if (PRISMA_INPUT_CODES.has(error.code)) return true;
  const code = postgresCode(error.meta);
  return code !== undefined && POSTGRES_INPUT_CODES.has(code);
}
