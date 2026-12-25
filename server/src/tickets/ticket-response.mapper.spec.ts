import { Prisma, UserRole } from '../../generated/prisma/client';
import type { Ticket } from '../../generated/prisma/client';
import {
  mapTicketMutation,
  presentTicketDetail,
  presentTicketListItem,
  ticketFields,
} from './ticket-response.mapper';

const never = [
  'creationHash',
  'clientRequestId',
  'requesterActivityAt',
  'aiSuggestedCategoryId',
  'aiSuggestedPriority',
  'aiSuggestedTeamId',
  'aiSuggestedAgentId',
  'aiConfidence',
  'aiReason',
  'aiReviewedAt',
  'aiReviewedById',
];
const columns = Object.values(Prisma.TicketScalarFieldEnum);
const row = Object.fromEntries(
  [...columns, 'columnAddedLater'].map((column) => [column, 'value']),
) as unknown as Ticket;
const presenters = {
  write: mapTicketMutation,
  detail: presentTicketDetail,
  list: presentTicketListItem,
};

describe('ticket response fields', () => {
  it.each(Object.values(UserRole))(
    'never shows %s an unlisted column',
    (role) => {
      for (const present of Object.values(presenters)) {
        const keys = Object.keys(present(role, row));
        expect(keys).not.toContain('columnAddedLater');
        for (const column of never) expect(keys).not.toContain(column);
      }
    },
  );

  it('gives an employee only the requester list, and every staff role the staff list', () => {
    for (const kind of ['write', 'detail', 'list'] as const)
      for (const role of Object.values(UserRole)) {
        const fields: readonly string[] =
          role === UserRole.EMPLOYEE
            ? ticketFields[kind].requester
            : ticketFields[kind].staff;
        expect(Object.keys(presenters[kind](role, row)).sort()).toEqual(
          columns.filter((column) => fields.includes(column)).sort(),
        );
      }
  });
});
