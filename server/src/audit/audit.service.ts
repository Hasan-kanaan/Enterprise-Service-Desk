import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, UserRole } from '../../generated/prisma/client';
import { paged, pageWindow } from '../common/pagination';
import { PrismaService } from '../prisma/prisma.service';
import { ListAuditEventsDto } from './audit.dto';

/** A plain date ("2026-12-08") as "to" means the whole of that day. */
function boundary(value: string, end: boolean) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime()))
    throw new BadRequestException('Invalid date');
  if (end && /^\d{4}-\d{2}-\d{2}$/.test(value))
    date.setUTCDate(date.getUTCDate() + 1);
  return date;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The super admin sees everything. An admin sees business history only:
   * no security events (sign-ins, password resets, session revocations) and
   * no technical setting changes.
   */
  async list(viewer: { role: UserRole }, query: ListAuditEventsDto) {
    const window = pageWindow(query);
    const superAdmin = viewer.role === 'SUPER_ADMIN';
    const where: Prisma.AuditEventWhereInput[] = [];
    if (!superAdmin) where.push({ scope: 'BUSINESS' });
    if (query.scope) where.push({ scope: query.scope });
    if (query.actorId) where.push({ actorId: query.actorId });
    if (query.action)
      where.push(
        query.action.includes('.')
          ? { action: query.action }
          : { action: { startsWith: `${query.action}.` } },
      );
    if (query.entityType) where.push({ entityType: query.entityType });
    if (query.entityId) where.push({ entityId: query.entityId });
    if (query.from)
      where.push({ createdAt: { gte: boundary(query.from, false) } });
    if (query.to) where.push({ createdAt: { lt: boundary(query.to, true) } });
    const person = query.person?.trim().replace(/[\\%_]/g, '\\$&');
    if (person)
      where.push({
        OR: [
          { actorName: { contains: person, mode: 'insensitive' } },
          {
            entityType: 'User',
            entityLabel: { contains: person, mode: 'insensitive' },
          },
          {
            details: {
              path: ['member'],
              string_contains: query.person!.trim(),
            },
          },
        ],
      });
    // The count uses the same where (scope rule included) as the page.
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.auditEvent.count({ where: { AND: where } }),
      this.prisma.auditEvent.findMany({
        where: { AND: where },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: window.skip,
        take: window.take,
        select: {
          id: true,
          createdAt: true,
          scope: true,
          action: true,
          entityType: true,
          entityId: true,
          entityLabel: true,
          actorId: true,
          actorName: true,
          actorRole: true,
          sessionId: superAdmin,
          requestId: superAdmin,
          ipAddress: superAdmin,
          changes: true,
          details: true,
        },
      }),
    ]);
    return paged(rows, total, window);
  }
}
