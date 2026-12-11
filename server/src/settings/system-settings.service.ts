import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { requireActiveActor } from '../prisma/transactions';
import { UpdateSystemSettingsDto } from './system-settings.dto';
import type { UserRole } from '../../generated/prisma/client';
import { validTimezone } from '../tickets/sla';
import { recordAudit } from '../audit/audit';
import {
  MFA_ROLE_SETTING,
  syncMfaSetupSessions,
} from '../auth/mfa/mfa-requirement';
import {
  RuntimeSettings,
  SETTINGS_DEFAULTS,
  setRuntimeSettings,
} from './runtime-settings';

export const FEATURE_KEYS = [
  'aiDraftAssistance',
  'aiVoiceDictation',
  'aiRoutingSuggestions',
  'aiKnowledgeSuggestions',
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
] as const satisfies readonly (keyof RuntimeSettings)[];
const SETTING_KEYS = Object.keys(
  SETTINGS_DEFAULTS,
) as (keyof RuntimeSettings)[];

/** Refresh interval, so several server processes pick up a save quickly. */
export const SETTINGS_REFRESH_MS = 30 * 1000;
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
      aiDraftAssistance: settings.aiDraftAssistance,
      aiVoiceDictation: settings.aiVoiceDictation,
      aiRoutingSuggestions: settings.aiRoutingSuggestions,
      aiKnowledgeSuggestions: settings.aiKnowledgeSuggestions,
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
        'Only the super admin can change AI, search, email, backup and export settings.',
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
    await this.prisma.$transaction(async (db) => {
      await requireActiveActor(db, actor);
      const before = { ...SETTINGS_DEFAULTS };
      const row = await db.systemSettings.findUnique({ where: { id: 1 } });
      if (row)
        for (const key of SETTING_KEYS)
          (before as Record<string, unknown>)[key] = row[key];
      await db.systemSettings.upsert({
        where: { id: 1 },
        create: { id: 1, ...dto, updatedById: actor.id },
        update: { ...dto, updatedById: actor.id },
      });
      // A role newly (not) required for two-step sign-in: open sessions
      // follow at once, not at the next sign-in.
      const changedRoles = Object.entries(MFA_ROLE_SETTING)
        .filter(([, key]) => dto[key] !== undefined && dto[key] !== before[key])
        .map(([role]) => role as UserRole);
      if (changedRoles.length)
        await syncMfaSetupSessions(db, { roles: changedRoles });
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
    });
    return this.get();
  }
}
