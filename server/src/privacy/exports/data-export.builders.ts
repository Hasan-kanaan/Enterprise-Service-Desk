import { Prisma, UserRole } from '../../../generated/prisma/client';
import { isStaffRole } from '../../tickets/ticket-access';
import {
  activeManagerWhere,
  helpingSubtasksSelect,
} from '../../tickets/ticket-ownership';
import { AttachmentStorage } from '../../tickets/attachment-storage';
import { hidePeople } from '../anonymize';
import { csvDocument } from './csv';
import { ZipWriter } from './zip';

type Db = Prisma.TransactionClient;
type Viewer = { id: number; role: UserRole };
const BATCH = 200;

const sentence = (value: string) =>
  value.charAt(0) + value.slice(1).toLowerCase().replace(/_/g, ' ');

const person = { select: { id: true, displayName: true } } as const;

const ticketSelect = {
  id: true,
  title: true,
  description: true,
  status: true,
  priority: true,
  createdAt: true,
  updatedAt: true,
  firstRespondedAt: true,
  resolvedAt: true,
  closedAt: true,
  firstResponseDueAt: true,
  resolutionDueAt: true,
  anonymizedAt: true,
  requesterId: true,
  assignedAgentId: true,
  category: { select: { name: true } },
  assignedTeam: {
    select: {
      name: true,
      managers: {
        where: activeManagerWhere,
        orderBy: { assignedAt: 'asc' },
        select: { manager: person },
      },
    },
  },
  workCycles: {
    orderBy: { sequenceNumber: 'desc' },
    take: 1,
    select: { subtasks: helpingSubtasksSelect },
  },
  assignedAgent: person,
  requester: person,
  tags: { select: { tag: { select: { name: true } } } },
  ratings: {
    where: { clearedAt: null },
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: { score: true, comment: true, createdAt: true },
  },
} satisfies Prisma.TicketSelect;
type TicketRow = Prisma.TicketGetPayload<{ select: typeof ticketSelect }>;

export const TICKET_CSV_HEADER = [
  'Ticket',
  'Title',
  'Status',
  'Priority',
  'Category',
  'Team',
  'Team managers',
  'Assigned agent',
  'Requester',
  'Created',
  'First response',
  'Resolved',
  'Closed',
  'First response due',
  'Resolution due',
  'Rating',
  'Tags',
  'Anonymized',
];

/** A rating is shown to the requester and to whoever owns the work. */
function ownsRating(viewer: Viewer, ticket: TicketRow) {
  return (
    ticket.requesterId === viewer.id ||
    ((viewer.role === 'AGENT' || viewer.role === 'MANAGER') &&
      ticket.assignedAgentId === viewer.id) ||
    (viewer.role === 'MANAGER' &&
      (!!ticket.assignedTeam?.managers.some(
        (m) => m.manager.id === viewer.id,
      ) ||
        !!ticket.workCycles[0]?.subtasks.some((s) =>
          s.assignedTeam?.managers.some((m) => m.managerId === viewer.id),
        )))
  );
}

function managersOf(ticket: TicketRow) {
  return (
    ticket.assignedTeam?.managers.map(({ manager }) => manager.displayName) ??
    []
  );
}

function shown(ticket: TicketRow) {
  return ticket.anonymizedAt ? hidePeople(ticket) : ticket;
}

function csvLine(viewer: Viewer, raw: TicketRow): unknown[] {
  const ticket = shown(raw);
  return [
    ticket.id,
    ticket.title,
    ticket.status,
    ticket.priority,
    ticket.category.name,
    ticket.assignedTeam?.name ?? '',
    managersOf(ticket).join('; '),
    ticket.assignedAgent?.displayName ?? '',
    ticket.requester.displayName,
    ticket.createdAt,
    ticket.firstRespondedAt,
    ticket.resolvedAt,
    ticket.closedAt,
    ticket.firstResponseDueAt,
    ticket.resolutionDueAt,
    ownsRating(viewer, raw) ? (ticket.ratings[0]?.score ?? '') : '',
    ticket.tags.map((item) => item.tag.name).join('; '),
    ticket.anonymizedAt ? 'Yes' : 'No',
  ];
}

/** Every matching ticket in id order, a batch at a time. */
async function* ticketsIn(db: Db, where: Prisma.TicketWhereInput) {
  let after = 0;
  for (;;) {
    const rows = await db.ticket.findMany({
      where: { AND: [where, { id: { gt: after } }] },
      orderBy: { id: 'asc' },
      take: BATCH,
      select: ticketSelect,
    });
    if (!rows.length) return;
    yield rows;
    after = rows[rows.length - 1].id;
  }
}

async function conversation(db: Db, ids: number[], notes: boolean) {
  const messages = await db.ticketMessage.findMany({
    where: { ticketId: { in: ids } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      ticketId: true,
      createdAt: true,
      editedAt: true,
      deletedAt: true,
      content: true,
      author: person,
      attachments: { select: { filename: true, deletedAt: true } },
    },
  });
  const internal = notes
    ? await db.ticketInternalNote.findMany({
        where: { ticketId: { in: ids } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          ticketId: true,
          createdAt: true,
          editedAt: true,
          deletedAt: true,
          content: true,
          author: person,
          attachments: { select: { filename: true, deletedAt: true } },
        },
      })
    : [];
  const files = await db.attachment.findMany({
    where: { ticketId: { in: ids }, messageId: null, internalNoteId: null },
    select: { ticketId: true, filename: true, deletedAt: true },
  });
  const entry = (item: (typeof messages)[number]) => ({
    at: item.createdAt,
    editedAt: item.editedAt,
    author: item.author.displayName,
    text: item.deletedAt ? null : item.content,
    deleted: Boolean(item.deletedAt),
    // Names only: the files themselves are not part of the export.
    attachments: item.attachments
      .filter((file) => !file.deletedAt)
      .map((file) => file.filename),
  });
  const byTicket = new Map<
    number,
    { messages: unknown[]; notes: unknown[]; attachments: string[] }
  >();
  const slot = (id: number) => {
    let value = byTicket.get(id);
    if (!value) {
      value = { messages: [], notes: [], attachments: [] };
      byTicket.set(id, value);
    }
    return value;
  };
  for (const item of messages) slot(item.ticketId).messages.push(entry(item));
  for (const item of internal) slot(item.ticketId).notes.push(entry(item));
  for (const file of files)
    if (file.ticketId && !file.deletedAt)
      slot(file.ticketId).attachments.push(file.filename);
  return byTicket;
}

function jsonTicket(
  viewer: Viewer,
  raw: TicketRow,
  extra: { messages: unknown[]; notes: unknown[]; attachments: string[] },
  notes: boolean,
) {
  const ticket = shown(raw);
  const rating = ownsRating(viewer, raw) ? (ticket.ratings[0] ?? null) : null;
  const value = {
    id: ticket.id,
    title: ticket.title,
    description: ticket.description,
    status: ticket.status,
    priority: ticket.priority,
    category: ticket.category.name,
    team: ticket.assignedTeam?.name ?? null,
    teamManagers: managersOf(ticket),
    assignedAgent: ticket.assignedAgent?.displayName ?? null,
    requester: ticket.requester.displayName,
    createdAt: ticket.createdAt,
    firstRespondedAt: ticket.firstRespondedAt,
    resolvedAt: ticket.resolvedAt,
    closedAt: ticket.closedAt,
    anonymized: Boolean(ticket.anonymizedAt),
    tags: ticket.tags.map((item) => item.tag.name),
    rating: rating ? { score: rating.score, comment: rating.comment } : null,
    attachments: extra.attachments,
    messages: extra.messages,
    ...(notes ? { internalNotes: extra.notes } : {}),
  };
  return ticket.anonymizedAt ? hidePeople(value) : value;
}

export async function ticketsCsv(
  db: Db,
  viewer: Viewer,
  where: Prisma.TicketWhereInput,
) {
  const rows: unknown[][] = [];
  for await (const batch of ticketsIn(db, where))
    for (const ticket of batch) rows.push(csvLine(viewer, ticket));
  return {
    bytes: Buffer.from(csvDocument(TICKET_CSV_HEADER, rows)),
    count: rows.length,
  };
}

/** Tickets with their conversations (and notes for staff) as JSON lines. */
export async function ticketsJsonl(
  db: Db,
  viewer: Viewer,
  where: Prisma.TicketWhereInput,
  notes: boolean,
) {
  const lines: string[] = [];
  const csv: unknown[][] = [];
  for await (const batch of ticketsIn(db, where)) {
    const extra = await conversation(
      db,
      batch.map((ticket) => ticket.id),
      notes,
    );
    for (const ticket of batch) {
      const more = extra.get(ticket.id) ?? {
        messages: [],
        notes: [],
        attachments: [],
      };
      lines.push(JSON.stringify(jsonTicket(viewer, ticket, more, notes)));
      csv.push(csvLine(viewer, ticket));
    }
  }
  return {
    jsonl: lines.join('\n') + (lines.length ? '\n' : ''),
    csv: csvDocument(TICKET_CSV_HEADER, csv),
    count: lines.length,
  };
}

export const README = (title: string, lines: string[]) =>
  [
    title,
    '',
    ...lines,
    '',
    'Attachments are listed by file name only, except in "Download my data", which includes the files you uploaded.',
    'Dates are in UTC (ISO 8601).',
    '',
  ].join('\r\n');

/**
 * Everything the service desk holds about one person: their profile, the
 * requests they raised with the conversations (internal notes when the
 * viewer is staff), what they wrote on other tickets, their sign-ins,
 * notifications and the files they uploaded.
 */
export async function personZip(
  db: Db,
  storage: AttachmentStorage,
  subjectId: number,
  options: { notes: boolean; viewer: Viewer; cap: number; own?: boolean },
) {
  const zip = new ZipWriter();
  // The README speaks to the reader: "your" in their own export, "their"
  // in an administrator's export of someone else.
  const your = options.own ? 'your' : 'their';
  const you = options.own ? 'you' : 'this person';
  const user = await db.user.findUniqueOrThrow({
    where: { id: subjectId },
    select: {
      id: true,
      displayName: true,
      email: true,
      jobTitle: true,
      phoneNumber: true,
      role: true,
      status: true,
      createdAt: true,
      activatedAt: true,
      region: { select: { name: true } },
      department: { select: { name: true } },
      lineManagers: {
        select: { type: true, manager: { select: { displayName: true } } },
      },
      teamMemberships: { select: { team: { select: { name: true } } } },
      specialties: { select: { specialty: { select: { name: true } } } },
      notificationPreferences: { select: { type: true, email: true } },
      mfa: { select: { confirmedAt: true } },
    },
  });
  const { mfa, ...profile } = user;
  zip.add(
    'profile.json',
    JSON.stringify(
      { ...profile, twoStepSignIn: Boolean(mfa?.confirmedAt) },
      null,
      2,
    ),
  );
  const requested = await ticketsJsonl(
    db,
    options.viewer,
    { requesterId: subjectId },
    options.notes && isStaffRole(options.viewer.role),
  );
  zip.add('requests.csv', requested.csv);
  zip.add('requests.jsonl', requested.jsonl);
  const written = await db.ticketMessage.findMany({
    where: {
      authorId: subjectId,
      deletedAt: null,
      createdInCycle: { ticket: { NOT: { requesterId: subjectId } } },
    },
    orderBy: { id: 'asc' },
    take: options.cap,
    select: { ticketId: true, createdAt: true, content: true },
  });
  zip.add(
    'replies-on-other-tickets.csv',
    csvDocument(
      ['Ticket', 'Written', 'Text'],
      written.map((item) => [item.ticketId, item.createdAt, item.content]),
    ),
  );
  if (options.notes) {
    const notes = await db.ticketInternalNote.findMany({
      where: { authorId: subjectId, deletedAt: null },
      orderBy: { id: 'asc' },
      take: options.cap,
      select: { ticketId: true, createdAt: true, content: true },
    });
    zip.add(
      'internal-notes-written.csv',
      csvDocument(
        ['Ticket', 'Written', 'Text'],
        notes.map((item) => [item.ticketId, item.createdAt, item.content]),
      ),
    );
  }
  const sessions = await db.userSession.findMany({
    where: { userId: subjectId },
    orderBy: { createdAt: 'desc' },
    select: {
      createdAt: true,
      lastUsedAt: true,
      revokedAt: true,
      deviceLabel: true,
    },
  });
  zip.add(
    'sign-ins.csv',
    csvDocument(
      ['Signed in', 'Last used', 'Signed out', 'Device'],
      sessions.map((s) => [
        s.createdAt,
        s.lastUsedAt,
        s.revokedAt,
        s.deviceLabel,
      ]),
    ),
  );
  const notifications = await db.notification.findMany({
    where: { recipientUserId: subjectId },
    orderBy: { id: 'desc' },
    take: options.cap,
    select: { type: true, ticketId: true, createdAt: true, readAt: true },
  });
  zip.add(
    'notifications.csv',
    csvDocument(
      ['Type', 'Ticket', 'Sent', 'Read'],
      notifications.map((n) => [
        // "Line managers changed", not LINE_MANAGERS_CHANGED.
        sentence(n.type),
        n.ticketId,
        n.createdAt,
        n.readAt,
      ]),
    ),
  );
  const conversations = await db.assistantConversation.findMany({
    where: { userId: subjectId },
    orderBy: { createdAt: 'asc' },
    take: options.cap,
    select: {
      id: true,
      title: true,
      createdAt: true,
      lastMessageAt: true,
      deletedAt: true,
      summary: true,
      messages: {
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          role: true,
          content: true,
          toolName: true,
          toolArgs: true,
          toolResult: true,
          createdAt: true,
          feedback: {
            select: {
              helpful: true,
              reason: true,
              createdAt: true,
              updatedAt: true,
            },
          },
          missingArticle: { select: { phrase: true, askedAt: true } },
        },
      },
      drafts: {
        orderBy: { createdAt: 'asc' },
        select: {
          kind: true,
          status: true,
          payload: true,
          ticketId: true,
          createdAt: true,
          decidedAt: true,
        },
      },
    },
  });
  zip.add(
    'assistant-conversations.jsonl',
    conversations.map((item) => JSON.stringify(item) + '\n').join(''),
  );
  const votes = await db.ticketKnowledgeSuggestionFeedback.findMany({
    where: { userId: subjectId },
    orderBy: { createdAt: 'asc' },
    take: options.cap,
    select: {
      helpful: true,
      reason: true,
      createdAt: true,
      updatedAt: true,
      suggestion: { select: { ticketId: true } },
    },
  });
  zip.add(
    'suggested-solution-votes.csv',
    csvDocument(
      ['Ticket', 'Vote', 'Reason', 'First given', 'Changed'],
      votes.map((vote) => [
        vote.suggestion.ticketId,
        vote.helpful ? 'Helpful' : 'Not helpful',
        vote.reason ? sentence(vote.reason) : null,
        vote.createdAt,
        vote.updatedAt,
      ]),
    ),
  );
  const articleRequests = await db.ticketArticleRequest.findMany({
    where: {
      OR: [
        { requestedById: subjectId },
        { writerId: subjectId },
        { decidedById: subjectId },
      ],
    },
    orderBy: { id: 'asc' },
    take: options.cap,
    select: {
      ticketId: true,
      state: true,
      requestedById: true,
      writerId: true,
      decidedById: true,
      note: true,
      reason: true,
      createdAt: true,
      decidedAt: true,
    },
  });
  zip.add(
    'article-requests.csv',
    csvDocument(
      [
        'Ticket',
        'State',
        'Asked for it',
        'Writes it',
        'Decided it',
        'Asked',
        'Decided',
        'Note written',
        'Reason written',
      ],
      articleRequests.map((item) => [
        item.ticketId,
        sentence(item.state),
        item.requestedById === subjectId ? 'Yes' : 'No',
        item.writerId === subjectId ? 'Yes' : 'No',
        item.decidedById === subjectId ? 'Yes' : 'No',
        item.createdAt,
        item.decidedAt,
        item.requestedById === subjectId ? item.note : null,
        item.decidedById === subjectId ? item.reason : null,
      ]),
    ),
  );
  const files = await db.attachment.findMany({
    where: { uploaderId: subjectId, deletedAt: null },
    orderBy: { id: 'asc' },
    select: {
      storageKey: true,
      filename: true,
      createdAt: true,
      ticketId: true,
      message: { select: { ticketId: true } },
      internalNote: { select: { ticketId: true } },
    },
  });
  let missing = 0;
  for (const file of files) {
    const ticketId =
      file.ticketId ?? file.message?.ticketId ?? file.internalNote?.ticketId;
    // Files on notes are staff records: only when notes are included.
    if (file.internalNote && !options.notes) continue;
    try {
      zip.add(
        `files/ticket-${ticketId ?? 'none'}/${file.filename}`,
        await storage.read(file.storageKey),
        file.createdAt,
      );
    } catch {
      missing++;
    }
  }
  zip.add(
    'README.txt',
    README(`Personal data for ${user.displayName} (#${user.id})`, [
      `profile.json: ${your} account, organization and notification settings.`,
      `requests.csv and requests.jsonl: the requests ${you} raised, with their conversations.`,
      `replies-on-other-tickets.csv: what ${you} wrote on other people's tickets.`,
      ...(options.notes
        ? [`internal-notes-written.csv: internal notes written by ${you}.`]
        : []),
      `assistant-conversations.jsonl: ${your} conversations with the assistant, one per line, with their messages, the votes on its answers, the searches kept as missing articles, the short summary and the requests and replies it prepared. Conversations you deleted carry deletedAt until they are removed.`,
      `suggested-solution-votes.csv: ${your} votes on suggested solutions.`,
      `article-requests.csv: help articles from tickets that ${you} asked for, write or decided on.`,
      `sign-ins.csv and notifications.csv: ${your} sign-in sessions and notifications.`,
      `files/ (if any): the files ${you} uploaded that are still kept.`,
      ...(missing
        ? [
            `${missing} uploaded file(s) could not be read from storage and are missing.`,
          ]
        : []),
    ]),
  );
  return { bytes: zip.finish(), count: requested.count };
}
