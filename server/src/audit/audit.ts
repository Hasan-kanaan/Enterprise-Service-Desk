import type {
  AuditScope,
  Prisma,
  UserRole,
} from '../../generated/prisma/client';
import { requestContext } from '../observability/request-context';

export const AUDIT_ENTITY_TYPES = [
  'User',
  'Session',
  'Team',
  'Region',
  'Department',
  'Specialty',
  'Category',
  'Tag',
  'Settings',
  'Routing',
  'Announcement',
  'HelpArticle',
  'KnowledgeDocument',
  'Backup',
  'Ticket',
  'Retention',
  'LegalHold',
  'DataExport',
] as const;
export type AuditEntityType = (typeof AUDIT_ENTITY_TYPES)[number];

/** Security events only the super admin may read. */
export const SECURITY_ACTIONS = [
  'auth.sign_in',
  'auth.sign_in_failed',
  'auth.sign_in_warning_sent',
  'account.locked',
  'account.unlocked',
  'auth.sign_out',
  'session.revoked',
  'password.changed',
  'password.reset_sent',
  'password.reset_completed',
  'setup.started',
  'mfa.enabled',
  'mfa.replaced',
  'mfa.disabled',
  'mfa.reset',
  'mfa.reset_refused',
  'mfa.recovery_codes_created',
  'mfa.recovery_code_used',
  'mfa.code_failed',
  'mfa.locked',
  'mfa.requirement_changed',
  'mfa.server_setup_code_issued',
  'mfa.recovery_notice_sent',
] as const;

/** Never stored, whatever a caller passes: secrets and noise. */
const SECRET_FIELD = /pass(word)?|token|secret|hash|api[-_]?key/i;
const IGNORED_FIELDS = new Set(['updatedAt', 'createdAt', 'sessionVersion']);

type Snapshot = Record<string, unknown> | null | undefined;
export type AuditChanges = Record<string, { from: unknown; to: unknown }>;

function normalize(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (value === undefined) return null;
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, normalize(item)]),
    );
  return value;
}

/** Only the fields whose values differ, minus secrets and timestamps. */
export function changedFields(before: Snapshot, after: Snapshot) {
  const changes: AuditChanges = {};
  const keys = new Set([
    ...Object.keys(before ?? {}),
    ...Object.keys(after ?? {}),
  ]);
  for (const key of keys) {
    if (SECRET_FIELD.test(key) || IGNORED_FIELDS.has(key)) continue;
    const from = normalize(before?.[key]);
    const to = normalize(after?.[key]);
    if (JSON.stringify(from) !== JSON.stringify(to))
      changes[key] = { from, to };
  }
  return changes;
}

function withoutSecrets(details: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(details)
      .filter(([key]) => !SECRET_FIELD.test(key))
      .map(([key, value]) => [key, normalize(value)]),
  );
}

export type AuditActor = {
  id: number;
  displayName?: string;
  role?: UserRole;
  sessionId?: string;
};

export type AuditInput = {
  action: string;
  entityType: AuditEntityType;
  entityId?: number | string | null;
  entityLabel?: string | null;
  scope?: AuditScope;
  /** The record before and after: only fields that differ are stored. */
  before?: Snapshot;
  after?: Snapshot;
  details?: Record<string, unknown>;
  /** Defaults to the signed-in user of the current request; null for none. */
  actor?: AuditActor | null;
};

type AuditWriter = Pick<Prisma.TransactionClient, 'auditEvent'>;

/** The row for one audit entry, or null when an update changed nothing. */
function auditRow(input: AuditInput): Prisma.AuditEventCreateManyInput | null {
  const context = requestContext();
  const actor = input.actor === undefined ? context?.actor : input.actor;
  const compared = input.before !== undefined || input.after !== undefined;
  const changes = compared ? changedFields(input.before, input.after) : {};
  const details = input.details ? withoutSecrets(input.details) : undefined;
  if (
    compared &&
    input.before &&
    input.after &&
    !Object.keys(changes).length &&
    !details
  )
    return null;
  const scope =
    input.scope ??
    ((SECURITY_ACTIONS as readonly string[]).includes(input.action)
      ? 'SECURITY'
      : 'BUSINESS');
  return {
    scope,
    action: input.action,
    entityType: input.entityType,
    entityId:
      input.entityId === undefined || input.entityId === null
        ? null
        : String(input.entityId),
    entityLabel: input.entityLabel?.slice(0, 200) ?? null,
    actorId: actor?.id ?? null,
    actorName: actor?.displayName?.slice(0, 100) ?? null,
    actorRole: actor?.role ?? null,
    sessionId: actor?.sessionId ?? null,
    requestId: context?.requestId ?? null,
    ipAddress: context?.ipAddress?.slice(0, 64) ?? null,
    changes: Object.keys(changes).length
      ? (changes as Prisma.InputJsonValue)
      : undefined,
    details: details as Prisma.InputJsonValue | undefined,
  };
}

/**
 * Writes one audit row. Pass the transaction client of the change itself, so
 * the row is saved exactly when the change is: if either fails, both roll
 * back. An update that changed nothing writes nothing.
 */
export async function recordAudit(db: AuditWriter, input: AuditInput) {
  const data = auditRow(input);
  return data ? db.auditEvent.create({ data }) : null;
}

/** Writes many audit rows in a few statements (bulk changes such as imports). */
export async function recordAudits(
  db: Pick<Prisma.TransactionClient, '$executeRaw'>,
  inputs: AuditInput[],
) {
  const rows = inputs
    .map(auditRow)
    .filter((row): row is Prisma.AuditEventCreateManyInput => row !== null);
  // One JSON parameter per statement: createMany binds every column of every
  // row, which takes Prisma around 400 ms per thousand rows.
  for (let i = 0; i < rows.length; i += 2000)
    await db.$executeRaw`
      INSERT INTO "AuditEvent" ("scope", "action", "entityType", "entityId",
        "entityLabel", "actorId", "actorName", "actorRole", "sessionId",
        "requestId", "ipAddress", "changes", "details")
      SELECT r."scope"::"AuditScope", r."action", r."entityType", r."entityId",
        r."entityLabel", r."actorId", r."actorName", r."actorRole"::"UserRole",
        r."sessionId"::uuid, r."requestId", r."ipAddress", r."changes", r."details"
      FROM jsonb_to_recordset(${JSON.stringify(rows.slice(i, i + 2000))}::jsonb) AS r(
        "scope" text, "action" text, "entityType" text, "entityId" text,
        "entityLabel" text, "actorId" int, "actorName" text, "actorRole" text,
        "sessionId" text, "requestId" text, "ipAddress" text,
        "changes" jsonb, "details" jsonb)`;
  return rows.length;
}
