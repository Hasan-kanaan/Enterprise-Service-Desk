import {
  Body,
  Controller,
  HttpCode,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ParseIdPipe } from '../common/input/ids';
import { IsString, Length, MaxLength, MinLength } from 'class-validator';
import { AuthGuard, type AuthenticatedRequest } from './auth.guard';
import { Roles } from './roles.decorator';
import { RolesGuard } from './roles.guard';
import { UserRole } from '../users/user-role.enum';
import { OwnershipService } from './ownership.service';

class TransferOwnershipDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password!: string;

  /** A fresh code from the super admin's authenticator app. */
  @IsString()
  @Length(6, 20)
  code!: string;
}

type SignedIn = AuthenticatedRequest & {
  user: NonNullable<AuthenticatedRequest['user']>;
};

@Controller()
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.SUPER_ADMIN)
export class OwnershipController {
  constructor(private readonly ownership: OwnershipService) {}

  /** Makes this admin the super admin; the caller becomes an admin. */
  @Post('users/:id/transfer-ownership')
  @HttpCode(200)
  transfer(
    @Req() request: SignedIn,
    @Param('id', ParseIdPipe) id: number,
    @Body() dto: TransferOwnershipDto,
  ) {
    return this.ownership.transfer(request.user, id, dto.password, dto.code);
  }
}
