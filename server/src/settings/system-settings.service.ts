import { ForbiddenException, Injectable } from '@nestjs/common';
import { HelpSearchMode } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { requireActiveActor } from '../prisma/transactions';
import { UpdateSystemSettingsDto } from './system-settings.dto';
import type { UserRole } from '../../generated/prisma/client';

export const FEATURE_KEYS = [
  'aiDraftAssistance',
  'aiVoiceDictation',
  'aiRoutingSuggestions',
  'aiKnowledgeSuggestions',
] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];

export type SystemSettingsView = Record<FeatureKey, boolean> & {
  helpSearchMode: HelpSearchMode;
};

const DEFAULTS: SystemSettingsView = {
  aiDraftAssistance: true,
  aiVoiceDictation: true,
  // Off until turned on: these suggestions were paused before this switch existed.
  aiRoutingSuggestions: false,
  aiKnowledgeSuggestions: true,
  helpSearchMode: HelpSearchMode.HYBRID,
};

export const DISABLED_BY_ADMINISTRATION = 'Disabled by administration';

@Injectable()
export class SystemSettingsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Current switches; defaults apply until a SUPER_ADMIN saves settings. */
  async get(): Promise<SystemSettingsView> {
    const row = await this.prisma.systemSettings.findUnique({
      where: { id: 1 },
    });
    if (!row) return { ...DEFAULTS };
    return {
      aiDraftAssistance: row.aiDraftAssistance,
      aiVoiceDictation: row.aiVoiceDictation,
      aiRoutingSuggestions: row.aiRoutingSuggestions,
      aiKnowledgeSuggestions: row.aiKnowledgeSuggestions,
      helpSearchMode: row.helpSearchMode,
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
    await this.prisma.$transaction(async (db) => {
      await requireActiveActor(db, actor);
      await db.systemSettings.upsert({
        where: { id: 1 },
        create: { id: 1, ...dto, updatedById: actor.id },
        update: { ...dto, updatedById: actor.id },
      });
    });
    return this.get();
  }
}
