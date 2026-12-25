import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Patch,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ParseIdPipe } from '../common/input/ids';
import { PrismaService } from '../prisma/prisma.service';
import { AuthGuard } from '../auth/auth.guard';
import { requireActiveActor, serializable } from '../prisma/transactions';
import {
  NotificationType,
  Prisma,
  UserRole,
} from '../../generated/prisma/client';
import { paged, pageWindow } from '../common/pagination';
import { after, listPage, listWindow } from '../common/list-query';
import {
  NotificationListQuery,
  ReadAllQuery,
} from './dto/notification-list.query';
import { signalNotificationsChanged } from './notification-signal';
import { UpdateNotificationPreferencesDto } from './dto/notification-preferences.dto';
import {
  EMAIL_ENABLED_BY_DEFAULT,
  notificationTypesForRole,
} from './notification-preferences';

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
  watching: true,
  actor: { select: { id: true, displayName: true } },
  subject: { select: { id: true, displayName: true } },
  dataExport: { select: { id: true, format: true, ticketCount: true } },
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
    const where: Prisma.NotificationWhereInput = {
      recipientUserId: request.user.sub,
      ...(query.status === 'unread' ? { readAt: null } : {}),
      ...(query.status === 'read' ? { readAt: { not: null } } : {}),
      ...(query.type ? { type: query.type } : {}),
    };
    const orderBy: Prisma.NotificationOrderByWithRelationInput[] = [
      { createdAt: 'desc' },
      { id: 'desc' },
    ];
    if (query.page !== undefined) {
      const { page, pageSize, skip, take } = pageWindow(query);
      const [total, rows] = await this.prisma.$transaction([
        this.prisma.notification.count({ where }),
        this.prisma.notification.findMany({
          where,
          orderBy,
          skip,
          take,
          select: projection,
        }),
      ]);
      return paged(rows, total, { page, pageSize });
    }
    const window = listWindow({ limit: query.limit, cursor: query.cursor });
    const rows = await this.prisma.notification.findMany({
      where: { ...where, ...after(window.position) },
      orderBy,
      take: window.limit + 1,
      select: projection,
    });
    return listPage(rows, window.limit);
  }

  @Get('preferences')
  async preferences(@Req() request: Request) {
    const saved = await this.prisma.notificationPreference.findMany({
      where: { userId: request.user.sub },
      select: { type: true, email: true },
    });
    const byType = new Map(saved.map((p) => [p.type, p.email]));
    return {
      items: notificationTypesForRole(request.user.role).map((type) => ({
        type,
        email: byType.get(type) ?? EMAIL_ENABLED_BY_DEFAULT,
      })),
    };
  }

  @Put('preferences')
  async updatePreferences(
    @Req() request: Request,
    @Body() body: UpdateNotificationPreferencesDto,
  ) {
    if (new Set(body.items.map((item) => item.type)).size !== body.items.length)
      throw new BadRequestException('Each notification type may appear once');
    const allowed = notificationTypesForRole(request.user.role);
    if (body.items.some((item) => !allowed.includes(item.type)))
      throw new BadRequestException(
        'One of these notification types has no email setting for your role',
      );
    await serializable(this.prisma, async (db) => {
      await requireActiveActor(db, { id: request.user.sub, ...request.user });
      for (const { type, email } of body.items)
        await db.notificationPreference.upsert({
          where: { userId_type: { userId: request.user.sub, type } },
          create: { userId: request.user.sub, type, email },
          update: { email },
        });
    });
    return this.preferences(request);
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
  readAll(@Req() request: Request, @Query() query: ReadAllQuery = {}) {
    return this.mark(request, undefined, query.type);
  }

  @Patch(':notificationId/read')
  read(
    @Param('notificationId', ParseIdPipe) id: number,
    @Req() request: Request,
  ) {
    return this.mark(request, id);
  }

  private mark(request: Request, id?: number, type?: NotificationType) {
    return serializable(this.prisma, async (db) => {
      await requireActiveActor(db, { id: request.user.sub, ...request.user });
      const where = {
        recipientUserId: request.user.sub,
        ...(id === undefined ? {} : { id }),
        ...(type ? { type } : {}),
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
