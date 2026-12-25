import type { TicketStatus } from '../../generated/prisma/client';

export const STATUS_NAMES: Record<TicketStatus, string> = {
  PENDING_APPROVAL: 'Waiting for approval',
  NEW: 'New',
  ASSIGNED: 'Assigned',
  IN_PROGRESS: 'In progress',
  WAITING_FOR_EMPLOYEE: 'Waiting for employee',
  BLOCKED: 'Blocked',
  RESOLVED: 'Resolved',
  CLOSED: 'Closed',
  CANCELLED: 'Cancelled',
  DECLINED: 'Declined',
};
