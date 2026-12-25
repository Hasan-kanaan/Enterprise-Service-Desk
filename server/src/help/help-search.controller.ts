import {
  Body,
  Controller,
  HttpCode,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { IsString, MaxLength } from 'class-validator';
import { AuthGuard } from '../auth/auth.guard';
import { HelpSearchService } from './help-search.service';

export class HelpSuggestionsDto {
  @IsString()
  @MaxLength(4000)
  text!: string;
}

@Controller('help')
@UseGuards(AuthGuard)
export class HelpSearchController {
  constructor(private readonly search: HelpSearchService) {}

  /** POST so the typed description stays out of URLs and access logs. */
  @Post('suggestions')
  @HttpCode(200)
  suggestions(
    @Req() request: { user: { sub: number } },
    @Body() dto: HelpSuggestionsDto,
  ) {
    return this.search.suggest(request.user.sub, dto.text);
  }
}
