import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Post,
  Query,
} from '@nestjs/common';
import { NotificationType } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UnsubscribeBody, UnsubscribeQuery } from './dto/unsubscribe.dto';
import { verifyUnsubscribeToken } from './notification-unsubscribe';

/**
 * Public (no login) by design: the signed token in the email proves which
 * person and notification type it is for. Only POST changes anything, so
 * link scanners that prefetch GET URLs cannot unsubscribe anyone.
 */
@Controller('notifications/unsubscribe')
export class NotificationUnsubscribeController {
  constructor(private readonly prisma: PrismaService) {}

  @Post()
  @HttpCode(200)
  async unsubscribe(
    @Query() query: UnsubscribeQuery = {},
    @Body() body: UnsubscribeBody = {},
  ) {
    const claim = verifyUnsubscribeToken(body.token ?? query.token);
    if (!claim)
      throw new BadRequestException(
        'This unsubscribe link is invalid or has expired',
      );
    const scope = body.scope ?? 'type';
    const types =
      scope === 'all' ? Object.values(NotificationType) : [claim.type];
    const user = await this.prisma.user.findUnique({
      where: { id: claim.userId },
      select: { id: true },
    });
    if (user)
      await this.prisma.$transaction(
        types.map((type) =>
          this.prisma.notificationPreference.upsert({
            where: { userId_type: { userId: user.id, type } },
            create: { userId: user.id, type, email: false },
            update: { email: false },
          }),
        ),
      );
    return { type: claim.type, scope };
  }
}
