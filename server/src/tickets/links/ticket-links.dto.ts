import { IsIn, IsInt, Min } from 'class-validator';

/**
 * How this ticket relates to the other one. CAUSES is the incident's side of
 * CAUSED_BY: "the other ticket is affected by this one".
 */
export const LINK_KINDS = [
  'RELATED',
  'DUPLICATE_OF',
  'CAUSED_BY',
  'CAUSES',
] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

export class CreateTicketLinkDto {
  @IsIn(LINK_KINDS)
  kind!: LinkKind;

  @IsInt()
  @Min(1)
  otherTicketId!: number;
}
