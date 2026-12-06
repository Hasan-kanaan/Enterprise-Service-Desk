import {
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseIntPipe,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuthGuard } from '../auth/auth.guard';
import { requireActiveActor, serializable } from '../prisma/transactions';
import { Prisma, UserRole } from '../../generated/prisma/client';
import { after, listPage, listWindow } from '../common/list-query';
import { NotificationListQuery } from './dto/notification-list.query';
import { signalNotificationsChanged } from './notification-signal';

type Request = {
  user: { sub: number; role: UserRole; sessionVersion: number };
};
const projection = {
  id: true,
  type: true,
  ticketId: true,
  subtaskId: true,
  createdAt: true,
  readAt: true,
  actor: { select: { id: true, displayName: true } },
} as const satisfies Prisma.NotificationSelect;

@Controller('notifications')
@UseGuards(AuthGuard)
export class NotificationsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(
    @Req() request: Request,
    @Query() query: NotificationListQuery = {},
  ) {
    const window = listWindow({ limit: query.limit, cursor: query.cursor });
    const rows = await this.prisma.notification.findMany({
      where: {
        recipientUserId: request.user.sub,
        ...(query.status === 'unread' ? { readAt: null } : {}),
        ...(query.status === 'read' ? { readAt: { not: null } } : {}),
        ...(query.type ? { type: query.type } : {}),
        ...after(window.position),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: window.limit + 1,
      select: projection,
    });
    return listPage(rows, window.limit);
  }

  @Get('unread-count')
  async unread(@Req() request: Request) {
    return {
      count: await this.prisma.notification.count({
        where: { recipientUserId: request.user.sub, readAt: null },
      }),
    };
  }

  @Patch('read-all')
  readAll(@Req() request: Request) {
    return this.mark(request);
  }

  @Patch(':notificationId/read')
  read(
    @Param('notificationId', ParseIntPipe) id: number,
    @Req() request: Request,
  ) {
    return this.mark(request, id);
  }

  private mark(request: Request, id?: number) {
    return serializable(this.prisma, async (db) => {
      await requireActiveActor(db, { id: request.user.sub, ...request.user });
      const where = {
        recipientUserId: request.user.sub,
        ...(id === undefined ? {} : { id }),
      };
      if (
        id !== undefined &&
        !(await db.notification.findFirst({ where, select: { id: true } }))
      )
        throw new NotFoundException('Notification not found');
      const { count } = await db.notification.updateMany({
        where: { ...where, readAt: null },
        data: { readAt: new Date() },
      });
      if (count)
        await signalNotificationsChanged(db, [request.user.sub], 'read');
      return { success: true };
    });
  }
}
