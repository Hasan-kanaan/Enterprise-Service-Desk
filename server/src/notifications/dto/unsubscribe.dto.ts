import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class UnsubscribeQuery {
  @IsOptional()
  @IsString()
  @MaxLength(512)
  token?: string;
}

/**
 * Accepts both the web page's JSON body and the RFC 8058 one-click body
 * (`List-Unsubscribe=One-Click`) that mail apps POST to the header URL.
 */
export class UnsubscribeBody {
  @IsOptional()
  @IsString()
  @MaxLength(512)
  token?: string;

  @IsOptional()
  @IsIn(['type', 'all'])
  scope?: 'type' | 'all';

  @IsOptional()
  @IsIn(['One-Click'])
  'List-Unsubscribe'?: 'One-Click';
}
