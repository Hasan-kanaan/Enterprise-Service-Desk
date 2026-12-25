import { BadRequestException } from '@nestjs/common';
import { IsBoolean, IsIn, IsOptional } from 'class-validator';
import { AiFeedbackReason } from '../../generated/prisma/client';

export class AiFeedbackDto {
  @IsBoolean()
  helpful!: boolean;

  @IsOptional()
  @IsIn(Object.values(AiFeedbackReason))
  reason?: AiFeedbackReason | null;
}

export const feedbackSelect = { helpful: true, reason: true } as const;

export type AiFeedback = { helpful: boolean; reason: AiFeedbackReason | null };

export function feedbackVote({ helpful, reason }: AiFeedbackDto): AiFeedback {
  if (helpful && reason)
    throw new BadRequestException(
      'Only an answer that did not help can have a reason',
    );
  return { helpful, reason: reason ?? null };
}
