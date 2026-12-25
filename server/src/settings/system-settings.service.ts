import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { requireActiveActor } from '../prisma/transactions';
import { UpdateSystemSettingsDto } from './system-settings.dto';
import type { UserRole } from '../../generated/prisma/client';
import { validTimezone } from '../tickets/sla';
import { recordAudit } from '../audit/audit';
import {
  MFA_ROLE_SETTING,
  applyMfaRequirement,
} from '../auth/mfa/mfa-requirement';
import {
  autoCloseAfterMs,
  autoCloseWarningLeadMs,
  waitingAutoCloseAfterMs,
  waitingCloseWarningLeadMs,
  type ClosingHours,
} from '../tickets/auto-close.config';
import {
  RuntimeSettings,
  SETTINGS_DEFAULTS,
  setRuntimeSettings,
} from './runtime-settings';

export const FEATURE_KEYS = [
  'aiVoiceDictation',
  'aiKnowledgeSuggestions',
  'aiAgent',
] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];
/**
 * Settings that affect cost, security or how the system itself behaves: AI
 * switches and limits, search mode, email delay. Only the super admin changes
 * these; every other setting is a business rule an admin may change too.
 */
export const TECHNICAL_SETTING_KEYS = [
  ...FEATURE_KEYS,
  'helpSearchMode',
  'helpSearchHourlyLimit',
  'helpSearchDailyLimit',
  'notificationEmailDelaySeconds',
  'backupEnabled',
  'backupTimeMinute',
  'ticketExportMaxTickets',
  'allowedEmailDomains',
] as const satisfies readonly (keyof RuntimeSettings)[];
const SETTING_KEYS = Object.keys(
  SETTINGS_DEFAULTS,
) as (keyof RuntimeSettings)[];

/** Refresh interval, so several server processes pick up a save quickly. */
export const SETTINGS_REFRESH_MS = 30 * 1000;
const SETTINGS_TRANSACTION = { timeout: 30_000 };
const CLOSING_KEYS = [
  'autoCloseAfterHours',
  'autoCloseWarningHours',
  'waitingAutoCloseAfterHours',
] as const satisfies readonly (keyof RuntimeSettings)[];

function assertWarningFits(settings: ClosingHours) {
  const warning = settings.autoCloseWarningHours;
  for (const [label, hours] of [
    ['Close resolved tickets after', settings.autoCloseAfterHours],
    [
      'Close tickets with no requester reply after',
      settings.waitingAutoCloseAfterHours,
    ],
  ] as const)
    if (hours > 0 && warning * 2 > hours)
      throw new BadRequestException(
        `Warn before closing can be at most half of "${label}": ${Math.floor(hours / 2)} hours or less when that is ${hours} hours.`,
      );
}

async function keepGivenClosingDates(
  db: Prisma.TransactionClient,
  before: ClosingHours,
  now: Date,
) {
  const keep = (
    status: 'RESOLVED' | 'WAITING_FOR_EMPLOYEE',
    since: Prisma.Sql,
    afterMs: number,
    leadMs: number,
  ) => db.$executeRaw`
    UPDATE "Ticket" SET "closingNotBefore" = GREATEST(
      "closingNotBefore",
      ${since} + make_interval(secs => ${afterMs / 1000}::double precision),
      COALESCE("closingWarnedAt", ${now}::timestamp)
        + make_interval(secs => ${leadMs / 1000}::double precision))
    WHERE id IN (
      SELECT id FROM "Ticket"
      WHERE status = ${status}::"TicketStatus" AND ${since} IS NOT NULL
      ORDER BY id FOR UPDATE)`;
  await keep(
    'RESOLVED',
    Prisma.sql`"resolvedAt"`,
    autoCloseAfterMs(before),
    autoCloseWarningLeadMs(before),
  );
  if (waitingAutoCloseAfterMs(before) > 0)
    await keep(
      'WAITING_FOR_EMPLOYEE',
      Prisma.sql`"waitingSince"`,
      waitingAutoCloseAfterMs(before),
      waitingCloseWarningLeadMs(before),
    );
}

export const DISABLED_BY_ADMINISTRATION = 'Disabled by administration';

@Injectable()
export class SystemSettingsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SystemSettingsService.name);
  private timer?: ReturnType<typeof setInterval>;

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    await this.get();
    this.timer = setInterval(() => {
      this.get().catch((error: unknown) =>
        this.logger.warn(
          `Could not refresh settings: ${error instanceof Error ? error.message : 'unknown error'}`,
        ),
      );
    }, SETTINGS_REFRESH_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Current settings; defaults apply until a SUPER_ADMIN saves. */
  async get(): Promise<RuntimeSettings> {
    const row = await this.prisma.systemSettings.findUnique({
      where: { id: 1 },
    });
    const settings = { ...SETTINGS_DEFAULTS };
    if (row)
      for (const key of SETTING_KEYS)
        (settings as Record<string, unknown>)[key] = row[key];
    setRuntimeSettings(settings);
    return settings;
  }

  /** The switches every signed-in user may see, so the UI can disable buttons. */
  async features() {
    const settings = await this.get();
    return {
      aiVoiceDictation: settings.aiVoiceDictation,
      aiKnowledgeSuggestions: settings.aiKnowledgeSuggestions,
      aiAgent: settings.aiAgent,
      helpSearchMode: settings.helpSearchMode,
      staleTicketDays: settings.staleTicketDays,
    };
  }

  async requireFeature(key: FeatureKey) {
    if (!(await this.get())[key])
      throw new ForbiddenException(DISABLED_BY_ADMINISTRATION);
  }

  async update(
    actor: { id: number; role: UserRole; sessionVersion?: number },
    dto: UpdateSystemSettingsDto,
  ) {
    const technical = TECHNICAL_SETTING_KEYS.filter(
      (key) => (dto as Record<string, unknown>)[key] !== undefined,
    );
    if (technical.length && actor.role !== 'SUPER_ADMIN')
      throw new ForbiddenException(
        'Only the super admin can change AI, search, email, company domain, backup and export settings.',
      );
    if (
      dto.businessTimezone !== undefined &&
      !validTimezone(dto.businessTimezone)
    )
      throw new BadRequestException('Unknown timezone');
    const current = await this.get();
    const start = dto.businessDayStartMinute ?? current.businessDayStartMinute;
    const end = dto.businessDayEndMinute ?? current.businessDayEndMinute;
    if (start >= end)
      throw new BadRequestException('The working day must end after it starts');
    // QA m13: a ticket can't be due resolved before its first response is
    // due. Only priorities this save touches are checked.
    for (const priority of ['Critical', 'High', 'Medium', 'Low'] as const) {
      const responseKey = `sla${priority}ResponseMinutes` as const;
      const resolutionKey = `sla${priority}ResolutionMinutes` as const;
      if (dto[responseKey] === undefined && dto[resolutionKey] === undefined)
        continue;
      const response = dto[responseKey] ?? current[responseKey];
      const resolution = dto[resolutionKey] ?? current[resolutionKey];
      if (resolution < response)
        throw new BadRequestException(
          `${priority} priority: the resolution target can't be shorter than the first response target.`,
        );
    }
    await this.prisma.$transaction(async (db) => {
      await db.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('service-desk.settings'))::text`;
      const before = { ...SETTINGS_DEFAULTS };
      const row = await db.systemSettings.findUnique({ where: { id: 1 } });
      if (row)
        for (const key of SETTING_KEYS)
          (before as Record<string, unknown>)[key] = row[key];
      if (CLOSING_KEYS.some((key) => dto[key] !== undefined)) {
        const next = { ...before };
        for (const key of CLOSING_KEYS) next[key] = dto[key] ?? before[key];
        assertWarningFits(next);
        if (CLOSING_KEYS.some((key) => next[key] !== before[key]))
          await keepGivenClosingDates(db, before, new Date());
      }
      await requireActiveActor(db, actor);
      await db.systemSettings.upsert({
        where: { id: 1 },
        create: { id: 1, ...dto, updatedById: actor.id },
        update: { ...dto, updatedById: actor.id },
      });
      const changedRoles = Object.entries(MFA_ROLE_SETTING)
        .filter(([, key]) => dto[key] !== undefined && dto[key] !== before[key])
        .map(([role]) => role as UserRole);
      if (changedRoles.length)
        await applyMfaRequirement(db, { roles: changedRoles });
      // The validated DTO carries every field, unset ones as undefined.
      const after = { ...before };
      for (const [key, value] of Object.entries(dto))
        if (value !== undefined)
          (after as Record<string, unknown>)[key] = value;
      // Technical changes are for the super admin's eyes only.
      for (const technical of [false, true]) {
        const keys = SETTING_KEYS.filter(
          (key) =>
            (TECHNICAL_SETTING_KEYS as readonly string[]).includes(key) ===
            technical,
        );
        const pick = (values: RuntimeSettings) =>
          Object.fromEntries(keys.map((key) => [key, values[key]]));
        await recordAudit(db, {
          action: 'settings.updated',
          entityType: 'Settings',
          entityLabel: technical ? 'Technical settings' : 'Business settings',
          scope: technical ? 'TECHNICAL' : 'BUSINESS',
          before: pick(before),
          after: pick(after),
        });
      }
    }, SETTINGS_TRANSACTION);
    return this.get();
  }
}
