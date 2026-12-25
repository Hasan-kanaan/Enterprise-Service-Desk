import { emailDomainProblem } from '../../settings/email-domains';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import {
  cleanName,
  nameKey,
  nameProblem,
  normalizeEmail,
} from '../../common/input/text-rules';
import { createHash } from 'node:crypto';
import { isEmail } from 'class-validator';
import {
  LineManagerType,
  Prisma,
  UserRole,
} from '../../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  isReadOnlyAccount,
  lockUser,
  READ_ONLY_ACCOUNT_MESSAGE,
  requireActiveActor,
  serializable,
} from '../../prisma/transactions';
import { recordAudits, type AuditInput } from '../../audit/audit';
import { notify } from '../../notifications/notification-events';
import { normalizePhone } from '../../auth/phone';
import { manageableRoles } from '../account-authority';
import {
  diffLineManagers,
  lockLineManagerGraph,
} from '../line-managers.service';
import { MAX_SECONDARY_LINE_MANAGERS } from '../dto/update-line-managers.dto';
import {
  ImportFileError,
  MAX_IMPORT_ROWS,
  readImportFile,
  type ImportSheet,
} from './import-file';
import {
  FIELD_LABELS,
  mappingProblem,
  suggestMapping,
  type ImportField,
  type ImportMapping,
} from './import-mapping';

type Db = Prisma.TransactionClient;
type Actor = {
  id: number;
  role: UserRole;
  sessionVersion: number;
  sid: string;
};
type UploadedFile = { buffer: Buffer; originalname: string };

const IMPORTABLE_ROLES: UserRole[] = ['EMPLOYEE', 'AGENT', 'MANAGER', 'ADMIN'];
const PHONE = /^\+[1-9]\d{7,14}$/;
/** Upper bound only: a 2,000-row import takes a few seconds. */
const COMMIT_TIMEOUT_MS = 120_000;
/** Rows per bulk statement (keeps bind parameters well under PostgreSQL's limit). */
const CHUNK = 500;

export type ImportChange = { field: string; from: string; to: string };
export type ImportRowResult = {
  row: number;
  email: string;
  name: string;
  action: 'create' | 'update' | 'unchanged' | 'problem';
  changes: ImportChange[];
  notes: string[];
  problems: { field?: ImportField; message: string }[];
};
export type ImportPreview = {
  sheet: string;
  counts: {
    create: number;
    update: number;
    unchanged: number;
    problem: number;
  };
  rows: ImportRowResult[];
  fingerprint: string;
};

type ExistingUser = Prisma.UserGetPayload<{
  select: typeof existingSelect;
}>;
const existingSelect = {
  id: true,
  email: true,
  displayName: true,
  jobTitle: true,
  role: true,
  status: true,
  erasedAt: true,
  systemAccount: true,
  phoneNumber: true,
  regionId: true,
  departmentId: true,
  region: { select: { name: true } },
  department: { select: { name: true } },
  lineManagers: {
    select: {
      id: true,
      managerId: true,
      type: true,
      manager: { select: { email: true, displayName: true } },
    },
  },
} satisfies Prisma.UserSelect;

/** What a valid row asks for; `undefined` means "leave as it is". */
type Planned = {
  result: ImportRowResult;
  existing: ExistingUser | null;
  displayName?: string;
  jobTitle?: string;
  role?: UserRole;
  phone?: string;
  regionId?: number;
  departmentId?: number;
  regionName?: string;
  departmentName?: string;
  primary?: string;
  additional?: string[];
};

const roleLabel = (role: string) =>
  role.charAt(0) + role.slice(1).toLowerCase().replaceAll('_', ' ');
const maskedPhone = (phone: string | null | undefined) =>
  phone ? `•••${phone.slice(-3)}` : null;

@Injectable()
export class UsersImportService {
  constructor(private readonly prisma: PrismaService) {}

  private async read(file: UploadedFile | undefined) {
    if (!file) throw new BadRequestException('Choose a file to import.');
    try {
      return await readImportFile(file);
    } catch (error) {
      if (error instanceof ImportFileError)
        throw new BadRequestException(error.message);
      throw error;
    }
  }

  /** Step 1: the sheets, their headers and the suggested column for each field. */
  async inspect(file: UploadedFile | undefined) {
    const sheets = await this.read(file);
    return {
      maxRows: MAX_IMPORT_ROWS,
      sheets: sheets.map((sheet) => {
        const headers = sheet.rows[0]?.cells ?? [];
        return {
          name: sheet.name,
          headers,
          dataRows: Math.max(0, sheet.rows.length - 1),
          suggested: suggestMapping(headers),
        };
      }),
    };
  }

  private pickSheet(
    sheets: ImportSheet[],
    name: string,
    mapping: ImportMapping,
  ) {
    const sheet = sheets.find((s) => s.name === name);
    if (!sheet) throw new BadRequestException(`There is no sheet "${name}".`);
    if (sheet.rows.length < 2)
      throw new BadRequestException(
        'The sheet needs a header row and at least one person.',
      );
    const columns = Math.max(...sheet.rows.map((r) => r.cells.length));
    const problem = mappingProblem(mapping, columns);
    if (problem) throw new BadRequestException(problem);
    return sheet;
  }

  /** Step 2: what the import would do, row by row. Changes nothing. */
  async preview(
    actor: Actor,
    file: UploadedFile | undefined,
    sheetName: string,
    mapping: ImportMapping,
  ): Promise<ImportPreview> {
    const sheets = await this.read(file);
    const sheet = this.pickSheet(sheets, sheetName, mapping);
    return this.prisma.$transaction(
      async (db) => {
        await requireActiveActor(db, actor);
        return (await this.plan(db, actor, sheet, mapping, file!)).preview;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
    );
  }

  /**
   * Step 3: re-reads and re-checks the file in one transaction and saves all
   * of it, or nothing. Refused if the outcome differs from the preview the
   * administrator confirmed.
   */
  async commit(
    actor: Actor,
    file: UploadedFile | undefined,
    sheetName: string,
    mapping: ImportMapping,
    fingerprint: string,
  ) {
    const sheets = await this.read(file);
    const sheet = this.pickSheet(sheets, sheetName, mapping);
    return serializable(
      this.prisma,
      async (db) => {
        await lockUser(db, actor.id);
        await requireActiveActor(db, actor);
        await db.$queryRaw`SELECT id FROM "UserSession" WHERE id = ${actor.sid} FOR SHARE`;
        if (
          !(await db.userSession.findFirst({
            where: { id: actor.sid, userId: actor.id, revokedAt: null },
            select: { id: true },
          }))
        )
          throw new UnauthorizedException(
            'Account or session is no longer active',
          );
        await lockLineManagerGraph(db);
        const { preview, planned } = await this.plan(
          db,
          actor,
          sheet,
          mapping,
          file!,
        );
        if (
          planned.some(
            (p) => p.existing !== null && isReadOnlyAccount(p.existing),
          )
        )
          throw new ConflictException(READ_ONLY_ACCOUNT_MESSAGE);
        if (preview.fingerprint !== fingerprint)
          throw new ConflictException(
            'Accounts changed since the preview. Check the file again before importing.',
          );
        if (preview.counts.problem)
          throw new BadRequestException(
            'Fix the problems in the file before importing.',
          );
        return this.write(db, actor, planned, preview);
      },
      { timeoutMs: COMMIT_TIMEOUT_MS },
    );
  }

  private async plan(
    db: Db,
    actor: Actor,
    sheet: ImportSheet,
    mapping: ImportMapping,
    file: UploadedFile,
  ) {
    const data = sheet.rows.slice(1);
    const cell = (cells: string[], field: ImportField) =>
      mapping[field] === undefined ? undefined : (cells[mapping[field]] ?? '');
    const splitEmails = (text: string) =>
      text
        .split(';')
        .map((e) => normalizeEmail(e))
        .filter(Boolean);

    // Everyone the file names: its people and their line managers.
    const named = new Set<string>();
    for (const { cells } of data) {
      const email = normalizeEmail(cell(cells, 'email') ?? '');
      if (email) named.add(email);
      const primary = normalizeEmail(cell(cells, 'primaryLineManager') ?? '');
      if (primary) named.add(primary);
      const additional = cell(cells, 'additionalLineManagers');
      if (additional) splitEmails(additional).forEach((e) => named.add(e));
    }
    const known = await db.user.findMany({
      where: { email: { in: [...named] } },
      select: existingSelect,
    });
    const byEmail = new Map(known.map((u) => [u.email, u]));
    const [departments, regions] = [
      await db.department.findMany({
        select: { id: true, name: true, archivedAt: true },
      }),
      await db.region.findMany({
        select: { id: true, name: true, archivedAt: true },
      }),
    ];
    const findByName = <T extends { name: string }>(items: T[], name: string) =>
      items.find((i) => nameKey(i.name) === nameKey(name));

    const manageable = manageableRoles(actor.role);
    const firstRowOf = new Map<string, number>();
    const planned: Planned[] = [];

    for (const { row, cells } of data) {
      const problems: ImportRowResult['problems'] = [];
      const notes: string[] = [];
      const changes: ImportChange[] = [];
      const fail = (field: ImportField | undefined, message: string) =>
        problems.push({ field, message });
      const email = normalizeEmail(cell(cells, 'email') ?? '');
      const existing = email ? (byEmail.get(email) ?? null) : null;
      const p: Planned = {
        existing,
        result: {
          row,
          email,
          name:
            cleanName(cell(cells, 'displayName') ?? '') ||
            existing?.displayName ||
            '',
          action: 'problem',
          changes,
          notes,
          problems,
        },
      };
      planned.push(p);

      if (!email) fail('email', 'Email is missing.');
      else if (email.length > 255 || !isEmail(email))
        fail('email', `"${email}" is not a valid email address.`);
      else if (firstRowOf.has(email))
        fail('email', `The same email is on row ${firstRowOf.get(email)}.`);
      else {
        firstRowOf.set(email, row);
        const domainProblem = existing ? null : emailDomainProblem(email);
        if (domainProblem) fail('email', domainProblem);
      }

      if (existing && isReadOnlyAccount(existing))
        fail(undefined, `${READ_ONLY_ACCOUNT_MESSAGE}.`);
      else if (existing) {
        if (existing.status !== 'ACTIVE')
          fail(
            undefined,
            'This account is inactive. Reactivate it first or remove the row.',
          );
        if (!manageable.includes(existing.role))
          fail(
            undefined,
            existing.role === 'SUPER_ADMIN'
              ? "The super admin account can't be changed by an import."
              : "You can't change administrator accounts.",
          );
      }

      const displayName = cleanName(cell(cells, 'displayName') ?? '');
      const displayNameProblem =
        displayName && nameProblem(displayName, 'Display name');
      if (displayNameProblem) fail('displayName', `${displayNameProblem}.`);
      else if (displayName.length > 100)
        fail('displayName', 'Display name is longer than 100 characters.');
      else if (displayName) p.displayName = displayName;
      else if (!existing) fail('displayName', 'Display name is missing.');

      const jobTitle = cleanName(cell(cells, 'jobTitle') ?? '');
      const jobTitleProblem = jobTitle && nameProblem(jobTitle, 'Job title');
      if (!jobTitle) {
        if (!existing) notes.push('No job title in the file.');
      } else if (jobTitleProblem) fail('jobTitle', `${jobTitleProblem}.`);
      else if (jobTitle.length > 100)
        fail('jobTitle', 'Job title is longer than 100 characters.');
      else p.jobTitle = jobTitle;

      const roleText = cell(cells, 'role') ?? '';
      if (roleText) {
        const role = roleText
          .trim()
          .toUpperCase()
          .replace(/[\s-]+/g, '_');
        if (role === 'SUPER_ADMIN')
          fail('role', "Super admin accounts can't be imported.");
        else if (!IMPORTABLE_ROLES.includes(role as UserRole))
          fail(
            'role',
            `Unknown role "${roleText}". Use Employee, Agent, Manager or Admin.`,
          );
        else if (!existing) {
          if (!manageable.includes(role as UserRole))
            fail('role', "You can't create administrator accounts.");
          else p.role = role as UserRole;
        } else if (existing.role !== role)
          notes.push(
            `Role stays ${roleLabel(existing.role)}; the file says ${roleLabel(role)}. Change roles on the accounts page.`,
          );
      }

      const phoneText = cell(cells, 'phone') ?? '';
      if (phoneText) {
        const phone = normalizePhone(phoneText) as string;
        if (!PHONE.test(phone))
          fail(
            'phone',
            `"${phoneText}" is not a valid phone number. Use the international format, like +962791234567.`,
          );
        else p.phone = phone;
      }

      for (const field of ['department', 'region'] as const) {
        const text = cell(cells, field) ?? '';
        if (!text) continue;
        const match = findByName(
          field === 'department' ? departments : regions,
          text,
        );
        const label = field === 'department' ? 'department' : 'region';
        if (!match) fail(field, `Unknown ${label} "${text}".`);
        else if (match.archivedAt)
          fail(field, `The ${label} "${match.name}" is archived.`);
        else if (field === 'department') {
          p.departmentId = match.id;
          p.departmentName = match.name;
        } else {
          p.regionId = match.id;
          p.regionName = match.name;
        }
      }

      // Line managers are matched by email only: names are not unique.
      const checkManager = (
        field: 'primaryLineManager' | 'additionalLineManagers',
        managerEmail: string,
      ) => {
        if (!isEmail(managerEmail)) {
          fail(
            field,
            `Line managers are matched by email; "${managerEmail}" is not an email address.`,
          );
          return false;
        }
        if (managerEmail === email) {
          fail(field, 'Nobody can be their own line manager.');
          return false;
        }
        const account = byEmail.get(managerEmail);
        const inFile = data.some(
          (other) =>
            (cell(other.cells, 'email') ?? '').toLowerCase() === managerEmail,
        );
        if (!account && !inFile) {
          fail(
            field,
            `No account or row in this file has the email ${managerEmail}.`,
          );
          return false;
        }
        if (account && isReadOnlyAccount(account)) {
          fail(field, `${managerEmail}: ${READ_ONLY_ACCOUNT_MESSAGE}.`);
          return false;
        }
        if (account && account.status !== 'ACTIVE') {
          fail(
            field,
            `${managerEmail} is inactive and can't be a line manager.`,
          );
          return false;
        }
        return true;
      };
      const primaryText = normalizeEmail(
        cell(cells, 'primaryLineManager') ?? '',
      );
      if (primaryText && checkManager('primaryLineManager', primaryText))
        p.primary = primaryText;
      const additionalText = cell(cells, 'additionalLineManagers') ?? '';
      if (additionalText) {
        const list = splitEmails(additionalText);
        if (list.length > MAX_SECONDARY_LINE_MANAGERS)
          fail(
            'additionalLineManagers',
            `At most ${MAX_SECONDARY_LINE_MANAGERS} additional line managers.`,
          );
        else if (new Set(list).size !== list.length)
          fail(
            'additionalLineManagers',
            'An additional line manager is listed twice.',
          );
        else if (list.every((e) => checkManager('additionalLineManagers', e)))
          p.additional = list;
      }
      const currentPrimary =
        existing?.lineManagers.find((l) => l.type === 'PRIMARY')?.manager
          .email ?? null;
      const currentAdditional = (existing?.lineManagers ?? [])
        .filter((l) => l.type === 'SECONDARY')
        .map((l) => l.manager.email);
      const effectivePrimary = p.primary ?? currentPrimary;
      const effectiveAdditional = p.additional ?? currentAdditional;
      if (effectivePrimary && effectiveAdditional.includes(effectivePrimary))
        fail(
          p.primary ? 'primaryLineManager' : 'additionalLineManagers',
          `${effectivePrimary} can't be both the line manager and an additional line manager.${p.additional ? '' : ' Fill in "Additional line managers" for this person too.'}`,
        );

      // What changes for an existing account.
      if (existing) {
        const change = (
          field: ImportField,
          from: string | null,
          to?: string,
        ) => {
          if (to !== undefined && to !== (from ?? ''))
            changes.push({ field: FIELD_LABELS[field], from: from ?? '—', to });
        };
        change('displayName', existing.displayName, p.displayName);
        change('jobTitle', existing.jobTitle, p.jobTitle);
        change('phone', existing.phoneNumber, p.phone);
        if (
          p.departmentId !== undefined &&
          p.departmentId !== existing.departmentId
        )
          change(
            'department',
            existing.department?.name ?? null,
            departments.find((d) => d.id === p.departmentId)!.name,
          );
        if (p.regionId !== undefined && p.regionId !== existing.regionId)
          change(
            'region',
            existing.region?.name ?? null,
            regions.find((r) => r.id === p.regionId)!.name,
          );
        if (p.primary !== undefined && p.primary !== currentPrimary)
          change('primaryLineManager', currentPrimary, p.primary);
        if (
          p.additional !== undefined &&
          [...p.additional].sort().join(';') !==
            [...currentAdditional].sort().join(';')
        )
          changes.push({
            field: FIELD_LABELS.additionalLineManagers,
            from: currentAdditional.join('; ') || '—',
            to: p.additional.join('; ') || '—',
          });
      }
    }

    // Loops along primary links, across the whole file and what's stored.
    const keyOf = (emailOrId: string | number) =>
      typeof emailOrId === 'number'
        ? `u:${emailOrId}`
        : byEmail.has(emailOrId)
          ? `u:${byEmail.get(emailOrId)!.id}`
          : `e:${emailOrId}`;
    const up = new Map<string, string>();
    for (const link of await db.userLineManager.findMany({
      where: { type: 'PRIMARY' },
      select: { userId: true, managerId: true },
    }))
      up.set(keyOf(link.userId), keyOf(link.managerId));
    const nameOf = new Map<string, string>();
    for (const u of known) nameOf.set(keyOf(u.id), u.displayName);
    for (const p of planned)
      if (p.result.email && p.result.name)
        nameOf.set(keyOf(p.result.email), p.result.name);
    for (const p of planned)
      if (p.primary && !p.result.problems.length)
        up.set(keyOf(p.result.email), keyOf(p.primary));
    for (const p of planned) {
      if (!p.primary || p.result.problems.length) continue;
      const start = keyOf(p.result.email);
      const chain = [start];
      let at = up.get(start);
      while (at && !chain.includes(at)) {
        chain.push(at);
        at = up.get(at);
      }
      if (at === start) {
        const names = [...chain, start].map(
          (k) => nameOf.get(k) ?? k.replace(/^e:/, ''),
        );
        p.result.problems.push({
          field: 'primaryLineManager',
          message: `This would create a line manager loop: ${names.join(' → ')}.`,
        });
      }
    }

    for (const p of planned)
      p.result.action = p.result.problems.length
        ? 'problem'
        : !p.existing
          ? 'create'
          : p.result.changes.length
            ? 'update'
            : 'unchanged';
    const rows = planned.map((p) => p.result);
    const counts = { create: 0, update: 0, unchanged: 0, problem: 0 };
    for (const r of rows) counts[r.action]++;
    const fingerprint = createHash('sha256')
      .update(createHash('sha256').update(file.buffer).digest('hex'))
      .update(JSON.stringify({ sheet: sheet.name, mapping, rows }))
      .digest('hex');
    return {
      preview: { sheet: sheet.name, counts, rows, fingerprint },
      planned,
    };
  }

  /**
   * Saves a checked import in a handful of bulk statements (a 2,000-row
   * import must not hold the serializable transaction and the reporting-line
   * lock for long): accounts and invitations with createMany, changed
   * accounts with one UPDATE per chunk, line-manager links as one set of
   * deletes, retypes and inserts, and audit rows with createMany.
   */
  private async write(
    db: Db,
    actor: Actor,
    planned: Planned[],
    preview: ImportPreview,
  ) {
    const now = new Date();
    const audits: AuditInput[] = [];
    const idOf = new Map<string, number>();
    const nameOf = new Map<number, string>();
    for (const p of planned)
      if (p.existing) {
        idOf.set(p.result.email, p.existing.id);
        nameOf.set(p.existing.id, p.displayName ?? p.existing.displayName);
      }
    // Line managers who are existing accounts outside the file.
    const outside = [
      ...new Set(
        planned
          .flatMap((p) => [p.primary, ...(p.additional ?? [])])
          .filter((e): e is string => !!e && !idOf.has(e)),
      ),
    ];
    for (let i = 0; i < outside.length; i += CHUNK)
      for (const u of await db.user.findMany({
        where: { email: { in: outside.slice(i, i + CHUNK) } },
        select: { id: true, email: true, displayName: true },
      })) {
        idOf.set(u.email, u.id);
        nameOf.set(u.id, u.displayName);
      }

    // New accounts, their audit rows and their activation emails.
    const creating = planned.filter((p) => p.result.action === 'create');
    for (let i = 0; i < creating.length; i += CHUNK) {
      const chunk = creating.slice(i, i + CHUNK);
      const made = await db.user.createManyAndReturn({
        data: chunk.map((p) => ({
          email: p.result.email,
          displayName: p.displayName!,
          jobTitle: p.jobTitle,
          role: p.role ?? 'EMPLOYEE',
          phoneNumber: p.phone,
          regionId: p.regionId,
          departmentId: p.departmentId,
        })),
        select: { id: true, email: true, displayName: true },
      });
      for (const u of made) {
        idOf.set(u.email, u.id);
        nameOf.set(u.id, u.displayName);
      }
      // Sent by the notification-email worker once this transaction commits.
      await db.accountInvitationEmail.createMany({
        data: made.map((u) => ({
          userId: u.id,
          nextAttemptAt: now,
          createdById: actor.id,
        })),
      });
    }
    for (const p of creating)
      audits.push({
        action: 'account.created',
        entityType: 'User',
        entityId: idOf.get(p.result.email)!,
        entityLabel: p.displayName!,
        after: {
          displayName: p.displayName!,
          jobTitle: p.jobTitle ?? null,
          email: p.result.email,
          role: p.role ?? 'EMPLOYEE',
        },
        details: { source: 'user import', row: p.result.row },
      });

    // Changed accounts. A blank cell never clears a field, so NULL in a
    // values row means "keep what is there".
    const snapshot = (u: {
      displayName: string;
      jobTitle: string | null;
      phoneNumber: string | null;
      region: string | null;
      department: string | null;
    }) => ({
      displayName: u.displayName,
      jobTitle: u.jobTitle,
      phone: maskedPhone(u.phoneNumber),
      region: u.region,
      department: u.department,
    });
    const changes = planned
      .filter((p) => p.result.action === 'update')
      .map((p) => {
        const e = p.existing!;
        const pick = <T>(next: T | undefined, current: T) =>
          next !== undefined && next !== current ? next : null;
        return {
          p,
          e,
          displayName: pick(p.displayName, e.displayName),
          jobTitle: pick(p.jobTitle, e.jobTitle),
          phone: pick(p.phone, e.phoneNumber),
          departmentId: pick(p.departmentId, e.departmentId),
          regionId: pick(p.regionId, e.regionId),
        };
      })
      .filter(
        (c) =>
          c.displayName !== null ||
          c.jobTitle !== null ||
          c.phone !== null ||
          c.departmentId !== null ||
          c.regionId !== null,
      );
    for (let i = 0; i < changes.length; i += CHUNK) {
      const rows = changes
        .slice(i, i + CHUNK)
        .map(
          (c) =>
            Prisma.sql`(${c.e.id}::int, ${c.displayName}::varchar, ${c.jobTitle}::varchar, ${c.phone}::varchar, ${c.departmentId}::int, ${c.regionId}::int)`,
        );
      // A changed phone number has to be verified again.
      await db.$executeRaw`
        UPDATE "User" AS u SET
          "displayName" = COALESCE(v.name, u."displayName"),
          "jobTitle" = COALESCE(v.title, u."jobTitle"),
          "phoneVerifiedAt" = CASE WHEN v.phone IS NULL THEN u."phoneVerifiedAt" ELSE NULL END,
          "phoneNumber" = COALESCE(v.phone, u."phoneNumber"),
          "departmentId" = COALESCE(v.department, u."departmentId"),
          "regionId" = COALESCE(v.region, u."regionId"),
          "updatedAt" = ${now}
        FROM (VALUES ${Prisma.join(rows)}) AS v(id, name, title, phone, department, region)
        WHERE u.id = v.id
          AND u."erasedAt" IS NULL
          AND u."systemAccount" IS NULL`;
    }
    for (const c of changes)
      audits.push({
        action: 'account.updated',
        entityType: 'User',
        entityId: c.e.id,
        entityLabel: c.displayName ?? c.e.displayName,
        before: snapshot({
          ...c.e,
          region: c.e.region?.name ?? null,
          department: c.e.department?.name ?? null,
        }),
        after: snapshot({
          displayName: c.displayName ?? c.e.displayName,
          jobTitle: c.jobTitle ?? c.e.jobTitle,
          phoneNumber: c.phone ?? c.e.phoneNumber,
          region:
            c.regionId !== null ? c.p.regionName! : (c.e.region?.name ?? null),
          department:
            c.departmentId !== null
              ? c.p.departmentName!
              : (c.e.department?.name ?? null),
        }),
        details: { source: 'user import', row: c.p.result.row },
      });

    // Line managers: work out every person's change, then apply them all.
    const removed: number[] = [];
    const demoted: number[] = [];
    const promoted: number[] = [];
    const added: Prisma.UserLineManagerCreateManyInput[] = [];
    const told: number[] = [];
    const names = (links: { managerId: number; type: LineManagerType }[]) => ({
      primaryLineManager:
        nameOf.get(links.find((l) => l.type === 'PRIMARY')?.managerId ?? -1) ??
        null,
      additionalLineManagers: links
        .filter((l) => l.type === 'SECONDARY')
        .map((l) => nameOf.get(l.managerId) ?? '?')
        .sort((a, b) => a.localeCompare(b)),
    });
    for (const p of planned) {
      if (p.primary === undefined && p.additional === undefined) continue;
      const userId = idOf.get(p.result.email)!;
      const current = p.existing?.lineManagers ?? [];
      const primary =
        p.primary !== undefined
          ? idOf.get(p.primary)!
          : current.find((l) => l.type === 'PRIMARY')?.managerId;
      const secondary =
        p.additional !== undefined
          ? p.additional.map((e) => idOf.get(e)!)
          : current
              .filter((l) => l.type === 'SECONDARY')
              .map((l) => l.managerId);
      const wanted = new Map<number, LineManagerType>([
        ...secondary.map((id) => [id, 'SECONDARY'] as const),
        ...(primary !== undefined ? [[primary, 'PRIMARY'] as const] : []),
      ]);
      const change = diffLineManagers(current, wanted);
      if (!change.changed) continue;
      // Names before the import, as the person's managers were then called.
      const before = {
        primaryLineManager:
          current.find((l) => l.type === 'PRIMARY')?.manager.displayName ??
          null,
        additionalLineManagers: current
          .filter((l) => l.type === 'SECONDARY')
          .map((l) => l.manager.displayName)
          .sort((a, b) => a.localeCompare(b)),
      };
      removed.push(...change.removed.map((l) => l.id));
      demoted.push(
        ...change.retyped
          .filter((l) => wanted.get(l.managerId) === 'SECONDARY')
          .map((l) => l.id),
      );
      promoted.push(
        ...change.retyped
          .filter((l) => wanted.get(l.managerId) === 'PRIMARY')
          .map((l) => l.id),
      );
      added.push(
        ...change.added.map((managerId) => ({
          userId,
          managerId,
          type: wanted.get(managerId)!,
          createdById: actor.id,
        })),
      );
      audits.push({
        action: 'account.line_managers_changed',
        entityType: 'User',
        entityId: userId,
        entityLabel: nameOf.get(userId) ?? p.result.name,
        before,
        after: names(
          [...wanted].map(([managerId, type]) => ({ managerId, type })),
        ),
        details: { source: 'user import' },
      });
      if (p.existing) told.push(userId);
    }
    for (let i = 0; i < removed.length; i += CHUNK)
      await db.userLineManager.deleteMany({
        where: { id: { in: removed.slice(i, i + CHUNK) } },
      });
    // Every demotion before any promotion: the one-primary index never sees two.
    for (let i = 0; i < demoted.length; i += CHUNK)
      await db.userLineManager.updateMany({
        where: { id: { in: demoted.slice(i, i + CHUNK) } },
        data: { type: 'SECONDARY' },
      });
    for (let i = 0; i < promoted.length; i += CHUNK)
      await db.userLineManager.updateMany({
        where: { id: { in: promoted.slice(i, i + CHUNK) } },
        data: { type: 'PRIMARY' },
      });
    for (let i = 0; i < added.length; i += CHUNK)
      await db.userLineManager.createMany({ data: added.slice(i, i + CHUNK) });
    // Existing people hear about it in the app; new people don't.
    for (let i = 0; i < told.length; i += CHUNK)
      await notify(db, told.slice(i, i + CHUNK), {
        type: 'LINE_MANAGERS_CHANGED',
        actorUserId: actor.id,
      });

    audits.push({
      action: 'account.import',
      entityType: 'User',
      entityLabel: `Import of ${planned.length} rows`,
      details: {
        sheet: preview.sheet,
        created: preview.counts.create,
        updated: preview.counts.update,
        unchanged: preview.counts.unchanged,
      },
    });
    await recordAudits(db, audits);
    return {
      created: preview.counts.create,
      updated: preview.counts.update,
      unchanged: preview.counts.unchanged,
      invitationsQueued: creating.length,
    };
  }
}
