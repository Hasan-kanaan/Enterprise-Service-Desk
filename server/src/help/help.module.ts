import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthGuard } from '../auth/auth.guard';
import { jwtConstants } from '../auth/auth.constants';
import { HelpArticlesController } from './help-articles.controller';
import { HelpArticlesService } from './help-articles.service';

@Module({
  imports: [JwtModule.register({ secret: jwtConstants.secret })],
  controllers: [HelpArticlesController],
  providers: [AuthGuard, HelpArticlesService],
  exports: [HelpArticlesService],
})
export class HelpModule {}
