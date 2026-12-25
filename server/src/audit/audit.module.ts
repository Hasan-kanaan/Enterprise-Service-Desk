import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthGuard } from '../auth/auth.guard';
import { jwtConstants } from '../auth/auth.constants';
import { AuditController } from './audit.controller';
import { AuditService } from './audit.service';

@Module({
  imports: [JwtModule.register({ secret: jwtConstants.secret })],
  controllers: [AuditController],
  providers: [AuthGuard, AuditService],
})
export class AuditModule {}
