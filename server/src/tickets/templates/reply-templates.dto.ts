import {
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { NameText } from '../../common/input/text-decorators';
import { IsId } from '../../common/input/ids';
import { TicketStatus } from '../../../generated/prisma/client';

/** Statuses a template may set after its reply; they need nothing else. */
export const TEMPLATE_STATUSES = [
  TicketStatus.IN_PROGRESS,
  TicketStatus.WAITING_FOR_EMPLOYEE,
  TicketStatus.BLOCKED,
] as const;
export type TemplateStatus = (typeof TEMPLATE_STATUSES)[number];

export class CreateReplyTemplateDto {
  @IsIn(['personal', 'team'])
  scope!: 'personal' | 'team';

  @ValidateIf((dto: CreateReplyTemplateDto) => dto.scope === 'team')
  @IsId()
  teamId?: number;

  @NameText(80)
  title!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  body!: string;

  @IsOptional()
  @IsIn(TEMPLATE_STATUSES)
  setStatus?: TemplateStatus | null;
}

export class UpdateReplyTemplateDto {
  @IsOptional()
  @NameText(80)
  title?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  body?: string;

  /** null removes the follow-up status. */
  @ValidateIf((_dto, value) => value !== undefined && value !== null)
  @IsIn(TEMPLATE_STATUSES)
  setStatus?: TemplateStatus | null;
}
