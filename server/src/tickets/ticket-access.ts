import { Prisma, UserRole } from '../../generated/prisma/client';

type Viewer = { id: number; role: UserRole };

/** Agents, managers and both admin roles: they read every ticket. */
export function isStaffRole(role: UserRole) {
  return (
    role === UserRole.AGENT ||
    role === UserRole.MANAGER ||
    role === UserRole.ADMIN ||
    role === UserRole.SUPER_ADMIN
  );
}

export function isAdminRole(role: UserRole) {
  return role === UserRole.ADMIN || role === UserRole.SUPER_ADMIN;
}

export const ADMIN_READ_ONLY_MESSAGE =
  'Administrators can read tickets but not change them.';

/**
 * Who may READ a ticket. Staff read every ticket except requests still
 * waiting for approval (those stay with the requester and the approvers).
 * Employees read their own requests and the tickets they follow. Pure, so
 * the email worker and the services share exactly one rule.
 */
export function ticketReadWhere(user: Viewer): Prisma.TicketWhereInput {
  const own: Prisma.TicketWhereInput[] = [
    { requesterId: user.id },
    { watchers: { some: { userId: user.id } } },
  ];
  if (isStaffRole(user.role))
    return { OR: [...own, { status: { not: 'PENDING_APPROVAL' } }] };
  return { OR: own };
}
