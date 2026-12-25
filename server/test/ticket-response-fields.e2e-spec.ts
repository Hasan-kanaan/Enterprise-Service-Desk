import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ModulesContainer } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { inflateRawSync } from 'node:zlib';
import { io, type Socket } from 'socket.io-client';
import supertest from 'supertest';
import type { Prisma, TicketStatus } from '../generated/prisma/client';
import {
  AssistantModel,
  type ChatRequest,
  type ModelTurn,
} from '../src/ai/assistant/assistant-model';
import { AppModule } from '../src/app.module';
import { ApprovalRemindersService } from '../src/approvals/approval-reminders.service';
import { jwtConstants } from '../src/auth/auth.constants';
import { MailProvider } from '../src/auth/mail.provider';
import { ROLES_KEY } from '../src/auth/roles.decorator';
import { PrismaService } from '../src/prisma/prisma.service';
import { DataExportService } from '../src/privacy/exports/data-export.service';
import { SystemSettingsService } from '../src/settings/system-settings.service';
import { SlaBackfillService } from '../src/tickets/sla-backfill.service';
import { SlaEscalationService } from '../src/tickets/sla-escalation.service';
import { TicketRemindersService } from '../src/tickets/ticket-reminders.service';
import { FakeMailProvider } from './fake-mail.provider';
import { removeFixtures } from './fixture-cleanup';
import { configureTestSecurity } from './security-test-app';

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';
type Viewer = 'requester' | 'watcher';
type Call = {
  path: string;
  body?: object;
  status: Partial<Record<Viewer, number>>;
  keys?: string[];
};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const LEAK = 'INTERNAL-ONLY';
const viewers: Viewer[] = ['requester', 'watcher'];

const under = (prefix: string, keys: string[]) =>
  keys.map((key) => `${prefix}.${key}`);
const person = ['id', 'displayName'];
const named = ['id', 'name'];
const writeKeys = [
  'id',
  'title',
  'description',
  'requesterId',
  'categoryId',
  'priority',
  'status',
  'allRegions',
  'allDepartments',
  'assignedTeamId',
  'assignedAgentId',
  'resolvedAt',
  'closedAt',
  'createdAt',
  'updatedAt',
];
const slaKeys = ['target', 'dueAt', 'state', 'outsideHours'];
const cycleKeys = [
  'id',
  'sequenceNumber',
  'type',
  'isCurrent',
  'isEnded',
  'startedAt',
  'startedBy',
  ...under('startedBy', person),
  'startReason',
  'startDisposition',
  'outcome',
  'endedAt',
  'endedBy',
  ...under('endedBy', person),
  'closedAt',
  'closedBy',
  ...under('closedBy', person),
  'closeSource',
  'resolutionSummary',
  'declineSource',
  'declineCategory',
  'declineReason',
  'ownership',
  ...under('ownership', [
    'basis',
    'capturedAt',
    'team',
    ...under('team', named),
    'agent',
    ...under('agent', person),
  ]),
];
const formKeys = [
  'id',
  'formVersionId',
  'version',
  'category',
  ...under('category', named),
  'submittedAt',
  'supersededAt',
  'fields',
  ...under('fields', [
    'key',
    'label',
    'type',
    'required',
    'helpText',
    'options',
  ]),
  'answers',
  'answers.asset',
];
const watcherKeys = [
  'createdAt',
  'user',
  ...under('user', person),
  'addedBy',
  ...under('addedBy', person),
];
const listKeys = under('items', [
  ...writeKeys.filter((key) => key !== 'updatedAt'),
  'anonymized',
  'closeSource',
  'lastActivityAt',
  'rating',
  'sla',
  ...under('sla', slaKeys),
  'handledTogether',
  ...under('handledTogether', ['status', 'since']),
]);
const pageKeys = ['items', 'total', 'page', 'pageSize'];
const detailKeys = [
  ...writeKeys,
  'lastActivityAt',
  'autoCloseAt',
  'waitingCloseAt',
  'sla',
  'sla.current',
  ...under('sla.current', slaKeys),
  'category',
  ...under('category', named),
  'affectedRegionIds',
  'affectedRegions',
  ...under('affectedRegions', named),
  'affectedDepartmentIds',
  'affectedDepartments',
  ...under('affectedDepartments', named),
  'ownership',
  'ownership.managers',
  ...under('ownership.managers', person),
  'ownership.team',
  ...under('ownership.team', named),
  'ownership.agent',
  ...under('ownership.agent', person),
  'ownership.helpingTeams',
  ...under('ownership.helpingTeams', [
    ...named,
    'managers',
    ...under('managers', person),
  ]),
  'handledTogether',
  ...under('handledTogether', ['status', 'since']),
  'currentNotice',
  ...under('currentNotice', [
    'kind',
    'text',
    'by',
    ...under('by', person),
    'since',
  ]),
  'currentCycle',
  ...under('currentCycle', cycleKeys),
  'form',
  ...under('form', formKeys),
  'formHistory',
  ...under('formHistory', formKeys),
  'approvals',
  ...under('approvals', [
    'id',
    'rule',
    'state',
    'source',
    'skipReason',
    'skipNote',
    'requestedAt',
    'decidedAt',
    'recordedBy',
    ...under('recordedBy', person),
    'questions',
    ...under('questions', [
      'id',
      'question',
      'askedAt',
      'answer',
      'answeredAt',
      'closedAt',
      'askedBy',
      ...under('askedBy', person),
    ]),
    'approvers',
    ...under('approvers', [
      'slot',
      'askedAt',
      'decision',
      'decidedAt',
      'user',
      ...under('user', person),
      'actedBy',
      ...under('actedBy', person),
      'escalatedFrom',
      ...under('escalatedFrom', person),
    ]),
  ]),
  'watchers',
  ...under('watchers', watcherKeys),
  'watching',
];
const attachmentKeys = [
  'id',
  'filename',
  'contentType',
  'byteSize',
  'createdAt',
  'deletedAt',
  'retentionRemoved',
];
const messageKeys = [
  'id',
  'ticketId',
  'createdInCycleId',
  'authorId',
  'content',
  'createdAt',
  'editedAt',
  'deletedAt',
  'attachments',
  ...under('attachments', attachmentKeys),
  'author',
  ...under('author', person),
];
const ratingKeys = [
  'canRate',
  'visible',
  'rating',
  ...under('rating', ['score', 'comment', 'createdAt', 'updatedAt']),
];
const conversationKeys = ['id', 'title', 'createdAt', 'lastMessageAt'];
const displayTicket = ['id', 'title', 'status', 'own'];
const conversationDetailKeys = [
  ...conversationKeys,
  'messages',
  ...under('messages', [
    'id',
    'role',
    'content',
    'toolName',
    'toolResult',
    'toolResult.kind',
    'toolResult.ticket',
    ...under('toolResult.ticket', displayTicket),
    'toolResult.tickets',
    ...under('toolResult.tickets', displayTicket),
    'clientMessageId',
    'canRate',
    'feedback',
    'feedback.helpful',
    'feedback.reason',
    'createdAt',
  ]),
  'drafts',
  ...under('drafts', [
    'id',
    'kind',
    'status',
    'ticketId',
    'createdAt',
    'payload',
    ...under('payload', [
      'title',
      'description',
      'categoryId',
      'categoryName',
      'formVersionId',
      'formAnswers',
      'allRegions',
      'affectedRegionIds',
      'ticketId',
      'text',
      'cycleId',
      'allDepartments',
      'affectedDepartmentIds',
    ]),
  ]),
];
const exportKeys = [
  'id',
  'kind',
  'format',
  'filters',
  'reason',
  'status',
  'ticketCount',
  'byteSize',
  'error',
  'createdAt',
  'finishedAt',
  'expiresAt',
  'subject',
  ...under('subject', person),
];

const withoutTickets = [
  /^[A-Z]+ \/$/,
  /^[A-Z]+ \/(auth|help|health|announcements|settings|users\/profile)(\/|$)/,
  /^GET \/privacy$/,
  /^POST \/notifications\/unsubscribe$/,
  /^(GET|PUT) \/notifications\/preferences$/,
  /^GET \/notifications\/unread-count$/,
  /^PATCH \/notifications\/(read-all|:notificationId\/read)$/,
  /^GET \/ticket-options(\/regions)?$/,
];

function keyPaths(value: unknown, prefix = ''): string[] {
  if (Array.isArray(value))
    return value.flatMap((item) => keyPaths(item, prefix));
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, item]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return [path, ...keyPaths(item, path)];
  });
}

function outside(value: unknown, allowed: string[]) {
  return [...new Set(keyPaths(value))].filter((key) => !allowed.includes(key));
}

function zipEntry(zip: Buffer, name: string) {
  for (let offset = 0; zip.readUInt32LE(offset) === 0x04034b50;) {
    const size = zip.readUInt32LE(offset + 18);
    const nameEnd = offset + 30 + zip.readUInt16LE(offset + 26);
    const start = nameEnd + zip.readUInt16LE(offset + 28);
    const data = zip.subarray(start, start + size);
    if (zip.subarray(offset + 30, nameEnd).toString('utf8') === name)
      return (
        zip.readUInt16LE(offset + 8) === 8 ? inflateRawSync(data) : data
      ).toString('utf8');
    offset = start + size;
  }
  throw new Error(`${name} is not in the ZIP`);
}

const waitFor = async (check: () => boolean | Promise<boolean>) => {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('Timed out waiting for condition');
};

describe('What requesters and watchers see of a ticket (PostgreSQL and HTTP)', () => {
  let app: NestExpressApplication, db: PrismaService, url: string;
  let originalAgent: boolean | undefined;
  let prefix: string;
  let users: Record<string, number>;
  let sessions: Record<string, string>;
  let categoryId: number, plainCategoryId: number, formVersionId: number;
  let teamId: number,
    helpingTeamId: number,
    tagId: number,
    regionId: number,
    departmentId: number;
  let script: ModelTurn[] = [];
  let chats: ChatRequest[] = [];
  const sockets: Socket[] = [];
  const jwt = new JwtService({ secret: jwtConstants.secret });
  const token = (who: string) =>
    jwt.sign({ sub: users[who], sid: sessions[who], sessionVersion: 0 });
  const send = (method: Method, path: string, who: string, body?: object) => {
    const call = supertest(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token(who)}`);
    return body ? call.send(body) : call;
  };

  const internalColumns = () => ({
    clientRequestId: randomUUID(),
    creationHash: 'a'.repeat(64),
    firstResponseDueAt: new Date(Date.now() + HOUR),
    firstResponseWarnAt: new Date(Date.now() + HOUR / 2),
    firstRespondedAt: new Date(),
    resolutionDueAt: new Date(Date.now() + DAY),
    resolutionWarnAt: new Date(Date.now() + HOUR),
    resolutionClockStartedAt: new Date(),
    slaPausedMinutes: 7,
    waitingSince: new Date(),
    approvedAt: new Date(),
  });

  const ticket = async (
    status: TicketStatus,
    data: Partial<Prisma.TicketUncheckedCreateInput> = {},
  ) => {
    const ended = status === 'RESOLVED' || status === 'CLOSED';
    const now = new Date();
    const created = await db.ticket.create({
      data: {
        title: `Printer ${prefix}`,
        description: 'It jams.',
        requesterId: users.requester,
        categoryId: plainCategoryId,
        status,
        assignedTeamId: teamId,
        assignedAgentId: users.agent,
        allRegions: true,
        allDepartments: true,
        ...internalColumns(),
        ...(ended ? { resolvedAt: now } : {}),
        ...(status === 'CLOSED' ? { closedAt: now } : {}),
        watchers: {
          create: { userId: users.watcher, addedById: users.requester },
        },
        workCycles: {
          create: {
            sequenceNumber: 1,
            type: 'ORIGINAL',
            startedAt: now,
            startedById: users.requester,
            ...(ended
              ? {
                  outcome: status,
                  endedAt: now,
                  endedById: users.agent,
                  resolutionSummary: 'Replaced the roller.',
                  endingTeamId: teamId,
                  endingAgentId: users.agent,
                  ownershipSnapshotBasis: 'END_OF_WORK' as const,
                  ownershipCapturedAt: now,
                }
              : {}),
            ...(status === 'CLOSED'
              ? {
                  closedAt: now,
                  closedById: users.requester,
                  closeSource: 'MANUAL' as const,
                }
              : {}),
          },
        },
        ...data,
      },
      include: { workCycles: true },
    });
    return { id: created.id, cycleId: created.workCycles[0].id };
  };

  const file = (data: object) =>
    db.attachment.create({
      data: {
        uploaderId: users.requester,
        filename: 'photo.png',
        contentType: 'image/png',
        byteSize: 5,
        storageKey: randomUUID(),
        ...data,
      },
    });
  const message = (of: { id: number; cycleId: number }, author: string) =>
    db.ticketMessage.create({
      data: {
        ticketId: of.id,
        createdInCycleId: of.cycleId,
        authorId: users[author],
        content: 'Any news?',
        clientRequestId: randomUUID(),
        creationHash: 'b'.repeat(64),
      },
    });

  const world = async () => {
    const main = await ticket('IN_PROGRESS', {
      categoryId,
      allRegions: false,
      allDepartments: false,
      affectedRegions: { create: { regionId } },
      affectedDepartments: { create: { departmentId } },
      tags: { create: { tagId } },
      formSubmissions: {
        create: [
          {
            formVersionId,
            answers: { asset: 'OLD' },
            createdById: users.requester,
            supersededAt: new Date(),
          },
          {
            formVersionId,
            answers: { asset: 'NEW' },
            createdById: users.requester,
          },
        ],
      },
      changes: {
        create: {
          field: 'TITLE',
          before: 'Old',
          after: 'New',
          changedById: users.manager,
        },
      },
      priorityChanges: {
        create: {
          fromPriority: 'LOW',
          toPriority: 'MEDIUM',
          changedById: users.manager,
        },
      },
      approvals: {
        create: {
          rule: 'ANY',
          state: 'APPROVED',
          source: 'LINE_MANAGERS',
          decidedAt: new Date(),
        },
      },
    });
    const approval = await db.ticketApproval.findFirstOrThrow({
      where: { ticketId: main.id },
    });
    const first = await db.ticketApprover.create({
      data: {
        approvalId: approval.id,
        userId: users.approver,
        slot: 'PRIMARY',
        askedAt: new Date(),
        comment: `${LEAK} comment`,
      },
    });
    await db.ticketApprover.create({
      data: {
        approvalId: approval.id,
        userId: users.other,
        slot: 'ESCALATION',
        askedAt: new Date(),
        decision: 'APPROVED',
        decidedAt: new Date(),
        escalatedFromId: first.id,
        actedById: users.admin,
        actedReason: `${LEAK} acted`,
      },
    });
    await db.ticketApprovalQuestion.create({
      data: {
        approvalId: approval.id,
        approverId: first.id,
        askedById: users.approver,
        question: 'Which printer?',
        askedAt: new Date(),
        answer: 'The big one.',
        answeredAt: new Date(),
        answeredById: users.requester,
      },
    });
    const mine = await message(main, 'requester');
    const gone = await message(main, 'requester');
    const mineFile = await file({ messageId: mine.id });
    const requestFile = await file({ ticketId: main.id });
    const note = await db.ticketInternalNote.create({
      data: {
        ticketId: main.id,
        createdInCycleId: main.cycleId,
        authorId: users.agent,
        content: `${LEAK} note`,
        clientRequestId: randomUUID(),
        creationHash: 'c'.repeat(64),
      },
    });
    const noteFile = await file({
      internalNoteId: note.id,
      uploaderId: users.agent,
      filename: `${LEAK}.png`,
    });
    const subtask = await db.subtask.create({
      data: {
        ticketId: main.id,
        createdInCycleId: main.cycleId,
        title: `${LEAK} subtask`,
        description: '',
        assignedTeamId: teamId,
        assignedAgentId: users.agent,
      },
    });
    await db.subtask.create({
      data: {
        ticketId: main.id,
        createdInCycleId: main.cycleId,
        title: `${LEAK} help`,
        description: '',
        assignedTeamId: helpingTeamId,
      },
    });
    const together = await ticket('IN_PROGRESS', {
      title: `${LEAK} main ticket`,
      requesterId: users.other,
      watchers: undefined,
    });
    await db.$transaction([
      db.$executeRaw`SELECT set_config('esd.actor_id', ${String(users.agent)}, true), set_config('esd.event_reason', 'Waiting for a part', true)`,
      db.ticket.update({
        where: { id: main.id },
        data: {
          status: 'BLOCKED',
          mergedIntoId: together.id,
          mergedAt: new Date(),
          mergedById: users.agent,
        },
      }),
    ]);
    const resolved = await ticket('RESOLVED');
    await db.ticketRating.create({
      data: { ticketId: resolved.id, cycleId: resolved.cycleId, score: 4 },
    });
    const link = await db.ticketLink.create({
      data: {
        fromTicketId: resolved.id,
        toTicketId: main.id,
        type: 'CAUSED_BY',
        createdById: users.agent,
      },
    });
    const pending = await ticket('PENDING_APPROVAL', {
      assignedTeamId: null,
      assignedAgentId: null,
      approvals: {
        create: { rule: 'PRIMARY', state: 'PENDING', source: 'LINE_MANAGERS' },
      },
    });
    const pendingApproval = await db.ticketApproval.findFirstOrThrow({
      where: { ticketId: pending.id },
    });
    const pendingApprover = await db.ticketApprover.create({
      data: {
        approvalId: pendingApproval.id,
        userId: users.approver,
        slot: 'PRIMARY',
        askedAt: new Date(),
      },
    });
    const question = await db.ticketApprovalQuestion.create({
      data: {
        approvalId: pendingApproval.id,
        approverId: pendingApprover.id,
        askedById: users.approver,
        question: 'Why is it needed?',
        askedAt: new Date(),
      },
    });
    const conversation = await db.assistantConversation.create({
      data: { userId: users.requester, title: 'Printer' },
    });
    const answer = await db.assistantMessage.create({
      data: {
        conversationId: conversation.id,
        role: 'ASSISTANT',
        content: 'It is in progress.',
      },
    });
    const draft = () =>
      db.assistantTicketDraft.create({
        data: {
          conversationId: conversation.id,
          userId: users.requester,
          payload: {
            title: `From the assistant ${prefix}`,
            description: 'The printer jams.',
            categoryId: plainCategoryId,
            categoryName: 'Printers',
            formVersionId: null,
            formAnswers: {},
            allRegions: true,
            affectedRegionIds: [],
            allDepartments: true,
            affectedDepartmentIds: [],
          },
        },
      });
    return {
      main,
      mine,
      gone,
      mineFile,
      requestFile,
      note,
      noteFile,
      subtask,
      resolved,
      link,
      pending,
      question,
      conversation,
      answer,
      draft: await draft(),
      discarded: await draft(),
      replyDraft: await db.assistantTicketDraft.create({
        data: {
          conversationId: conversation.id,
          userId: users.requester,
          kind: 'REPLY',
          ticketId: main.id,
          payload: {
            ticketId: main.id,
            title: 'Printer',
            text: 'The model is X1.',
            cycleId: main.cycleId,
          },
        },
      }),
      editable: await ticket('NEW'),
      cancellable: await ticket('ASSIGNED'),
      closable: await ticket('RESOLVED'),
      reopenable: await ticket('CLOSED'),
      rateable: await ticket('CLOSED'),
    };
  };

  const calls = (w: Awaited<ReturnType<typeof world>>) => {
    const t = `/tickets/${w.main.id}`;
    const both = (status: number) => ({ requester: status, watcher: status });
    const create = {
      clientRequestId: randomUUID(),
      title: `Created ${prefix}`,
      description: 'New request.',
      categoryId: plainCategoryId,
      allRegions: true,
      allDepartments: true,
      affectedRegionIds: [],
      affectedDepartmentIds: [],
    };
    const reply = { content: 'Hello', expectedCycleId: w.main.cycleId };
    const note = { ...reply, clientRequestId: randomUUID() };
    const cycle = { expectedCycleId: w.main.cycleId };
    const table: Record<string, Call | Call[]> = {
      'GET /tickets': [
        {
          path: '/tickets?queue=requests',
          status: { requester: 200 },
          keys: [...pageKeys, ...listKeys],
        },
        {
          path: '/tickets?queue=watching',
          status: both(200),
          keys: [...pageKeys, ...listKeys],
        },
        {
          path: '/tickets',
          status: both(200),
          keys: [...pageKeys, ...listKeys],
        },
        { path: '/tickets?queue=all', status: both(403) },
        { path: '/tickets?sort=activity', status: both(400) },
        { path: '/tickets?sort=quiet', status: both(400) },
        { path: '/tickets?stale=true', status: both(400) },
      ],
      'GET /tickets/summary': {
        path: '/tickets/summary',
        status: both(200),
        keys: ['counts'],
      },
      'GET /tickets/:ticketId': [
        { path: t, status: both(200), keys: detailKeys },
        {
          path: `/tickets/${w.resolved.id}`,
          status: both(200),
          keys: detailKeys,
        },
        {
          path: `/tickets/${w.pending.id}`,
          status: both(200),
          keys: detailKeys,
        },
      ],
      'GET /tickets/:ticketId/history': [w.main, w.resolved].map(({ id }) => ({
        path: `/tickets/${id}/history`,
        status: both(200),
        keys: [
          'ticketId',
          'currentCycleId',
          'hasMore',
          'nextCursor',
          'subtasksAccess',
          'cycles',
          ...under('cycles', cycleKeys),
        ],
      })),
      'GET /tickets/:ticketId/events': {
        path: `${t}/events`,
        status: both(403),
      },
      'GET /tickets/:ticketId/changes': {
        path: `${t}/changes`,
        status: both(200),
        keys: [
          'hasMore',
          'nextCursor',
          'items',
          ...under('items', [
            'id',
            'field',
            'question',
            'before',
            'after',
            'createdAt',
            'changedBy',
            ...under('changedBy', person),
          ]),
        ],
      },
      'POST /tickets': {
        path: '/tickets',
        body: create,
        status: both(201),
        keys: writeKeys,
      },
      'PATCH /tickets/:ticketId': {
        path: `/tickets/${w.editable.id}`,
        body: { title: `Edited ${prefix}` },
        status: { watcher: 403, requester: 200 },
        keys: writeKeys,
      },
      'POST /tickets/:ticketId/cancel': {
        path: `/tickets/${w.cancellable.id}/cancel`,
        status: { watcher: 403, requester: 201 },
        keys: writeKeys,
      },
      'PATCH /tickets/:ticketId/status': {
        path: `/tickets/${w.closable.id}/status`,
        body: { status: 'CLOSED' },
        status: { watcher: 403, requester: 200 },
        keys: writeKeys,
      },
      'POST /tickets/:ticketId/reopen': {
        path: `/tickets/${w.reopenable.id}/reopen`,
        body: { reason: 'It jams again.' },
        status: { watcher: 403, requester: 201 },
        keys: writeKeys,
      },
      'POST /tickets/:ticketId/merge': {
        path: `${t}/merge`,
        body: { intoTicketId: w.resolved.id },
        status: both(403),
      },
      'DELETE /tickets/:ticketId/merge': {
        path: `${t}/merge`,
        status: both(403),
      },
      'POST /tickets/:ticketId/take': {
        path: `${t}/take`,
        body: { teamId },
        status: both(403),
      },
      'POST /tickets/subtasks/:subtaskId/take': {
        path: `/tickets/subtasks/${w.subtask.id}/take`,
        status: both(403),
      },
      'PATCH /tickets/:ticketId/assignment': {
        path: `${t}/assignment`,
        body: { teamId },
        status: both(403),
      },
      'POST /tickets/:ticketId/decline': {
        path: `${t}/decline`,
        body: { category: 'OTHER', reason: 'Not something we do.' },
        status: both(403),
      },
      'GET /tickets/subtasks': { path: '/tickets/subtasks', status: both(403) },
      'GET /tickets/subtasks/:subtaskId': {
        path: `/tickets/subtasks/${w.subtask.id}`,
        status: both(403),
      },
      'GET /tickets/:ticketId/subtasks': {
        path: `${t}/subtasks`,
        status: both(403),
      },
      'GET /tickets/:ticketId/history/:cycleId/subtasks': {
        path: `${t}/history/${w.main.cycleId}/subtasks`,
        status: both(403),
      },
      'POST /tickets/:ticketId/subtasks': {
        path: `${t}/subtasks`,
        body: { title: 'Mine', description: '' },
        status: both(403),
      },
      'PATCH /tickets/subtasks/:subtaskId': {
        path: `/tickets/subtasks/${w.subtask.id}`,
        body: { title: 'Mine' },
        status: both(403),
      },
      'GET /tickets/:ticketId/rating': {
        path: `/tickets/${w.resolved.id}/rating`,
        status: both(200),
        keys: ratingKeys,
      },
      'PUT /tickets/:ticketId/rating': {
        path: `/tickets/${w.rateable.id}/rating`,
        body: { score: 5, comment: 'Thanks' },
        status: { watcher: 403, requester: 200 },
        keys: ratingKeys,
      },
      'GET /tickets/:ticketId/messages': {
        path: `${t}/messages`,
        status: both(200),
        keys: [
          'ticketId',
          'total',
          'hasMore',
          'nextCursor',
          'currentCycleId',
          'canPost',
          'canReadNotes',
          'cycles',
          ...under('cycles', [
            'id',
            'sequenceNumber',
            'type',
            'outcome',
            'isEnded',
          ]),
          'records',
          ...under('records', [...messageKeys, 'canEdit', 'canDelete']),
        ],
      },
      'POST /tickets/:ticketId/messages': {
        path: `${t}/messages`,
        body: { ...reply, clientRequestId: randomUUID() },
        status: { watcher: 403, requester: 201 },
        keys: messageKeys,
      },
      'PATCH /tickets/:ticketId/messages/:recordId': {
        path: `${t}/messages/${w.mine.id}`,
        body: reply,
        status: { watcher: 403, requester: 200 },
        keys: messageKeys,
      },
      'DELETE /tickets/:ticketId/messages/:recordId/attachments/:attachmentId':
        {
          path: `${t}/messages/${w.mine.id}/attachments/${w.mineFile.id}`,
          body: cycle,
          status: { watcher: 403, requester: 200 },
          keys: attachmentKeys,
        },
      'DELETE /tickets/:ticketId/messages/:recordId': {
        path: `${t}/messages/${w.gone.id}`,
        body: cycle,
        status: { watcher: 403, requester: 200 },
        keys: messageKeys,
      },
      'GET /tickets/:ticketId/internal-notes': {
        path: `${t}/internal-notes`,
        status: both(403),
      },
      'POST /tickets/:ticketId/internal-notes': {
        path: `${t}/internal-notes`,
        body: note,
        status: both(403),
      },
      'PATCH /tickets/:ticketId/internal-notes/:recordId': {
        path: `${t}/internal-notes/${w.note.id}`,
        body: reply,
        status: both(403),
      },
      'DELETE /tickets/:ticketId/internal-notes/:recordId': {
        path: `${t}/internal-notes/${w.note.id}`,
        body: cycle,
        status: both(403),
      },
      'DELETE /tickets/:ticketId/internal-notes/:recordId/attachments/:attachmentId':
        {
          path: `${t}/internal-notes/${w.note.id}/attachments/${w.noteFile.id}`,
          body: cycle,
          status: both(403),
        },
      'GET /tickets/:ticketId/attachments': {
        path: `${t}/attachments`,
        status: both(200),
        keys: attachmentKeys,
      },
      'GET /tickets/attachments/:attachmentId/download': {
        path: `/tickets/attachments/${w.noteFile.id}/download`,
        status: both(404),
      },
      'GET /tickets/:ticketId/links': {
        path: `${t}/links`,
        status: both(200),
        keys: ['links', 'canLink', 'incident'],
      },
      'POST /tickets/:ticketId/links': {
        path: `${t}/links`,
        body: { kind: 'RELATED', otherTicketId: w.editable.id },
        status: both(403),
      },
      'DELETE /tickets/:ticketId/links/:linkId': {
        path: `${t}/links/${w.link.id}`,
        status: both(403),
      },
      'GET /tickets/:ticketId/watchers/candidates': {
        path: `${t}/watchers/candidates?search=${prefix}`,
        status: { watcher: 403, requester: 200 },
        keys: ['id', 'displayName', 'jobTitle', 'department', 'lineManager'],
      },
      'GET /tickets/:ticketId/watchers/line-managers': {
        path: `${t}/watchers/line-managers`,
        status: { watcher: 403, requester: 200 },
        keys: ['id', 'displayName', 'jobTitle', 'department'],
      },
      'POST /tickets/:ticketId/watchers': {
        path: `${t}/watchers`,
        body: { userId: users.other },
        status: { watcher: 403, requester: 201 },
        keys: watcherKeys,
      },
      'DELETE /tickets/:ticketId/watchers/:userId': {
        path: `${t}/watchers/${users.other}`,
        status: { watcher: 403, requester: 200 },
        keys: ['removed'],
      },
      'GET /approvals': {
        path: '/approvals?show=all',
        status: both(200),
        keys: ['items', 'hasMore', 'nextCursor'],
      },
      'GET /approvals/summary': {
        path: '/approvals/summary',
        status: both(200),
        keys: ['pending', 'asked'],
      },
      'GET /approvals/:ticketId': {
        path: `/approvals/${w.pending.id}`,
        status: both(404),
      },
      'POST /approvals/:ticketId/approve': {
        path: `/approvals/${w.pending.id}/approve`,
        body: {},
        status: both(404),
      },
      'POST /approvals/:ticketId/decline': {
        path: `/approvals/${w.pending.id}/decline`,
        body: { reason: 'Not needed at all.' },
        status: both(404),
      },
      'POST /approvals/:ticketId/questions': {
        path: `/approvals/${w.pending.id}/questions`,
        body: { text: 'Is this really needed?' },
        status: both(404),
      },
      'POST /approvals/:ticketId/questions/:questionId/answer': {
        path: `/approvals/${w.pending.id}/questions/${w.question.id}/answer`,
        body: { text: 'Yes, every single day.' },
        status: { watcher: 404, requester: 201 },
        keys: ['answered'],
      },
      'GET /notifications': {
        path: '/notifications',
        status: both(200),
        keys: [
          'items',
          'hasMore',
          'nextCursor',
          ...under('items', [
            'id',
            'type',
            'ticketId',
            'subtaskId',
            'createdAt',
            'readAt',
            'watching',
            'actor',
            ...under('actor', person),
            'subject',
            ...under('subject', person),
            'dataExport',
            ...under('dataExport', ['id', 'format', 'ticketCount']),
          ]),
        ],
      },
      'GET /assistant/conversations': {
        path: '/assistant/conversations',
        status: both(200),
        keys: conversationKeys,
      },
      'POST /assistant/conversations': {
        path: '/assistant/conversations',
        status: both(201),
        keys: conversationKeys,
      },
      'POST /assistant/conversations/:id/messages': {
        path: `/assistant/conversations/${w.conversation.id}/messages`,
        body: { text: 'How is my ticket?', clientMessageId: randomUUID() },
        status: { watcher: 404, requester: 200 },
        keys: conversationDetailKeys,
      },
      'GET /assistant/conversations/:id': {
        path: `/assistant/conversations/${w.conversation.id}`,
        status: { watcher: 404, requester: 200 },
        keys: conversationDetailKeys,
      },
      'PUT /assistant/messages/:id/feedback': {
        path: `/assistant/messages/${w.answer.id}/feedback`,
        body: { helpful: false, reason: 'OUT_OF_DATE' },
        status: { watcher: 404, requester: 200 },
        keys: ['helpful', 'reason'],
      },
      'DELETE /assistant/messages/:id/feedback': {
        path: `/assistant/messages/${w.answer.id}/feedback`,
        status: { watcher: 404, requester: 204 },
        keys: [],
      },
      'POST /assistant/drafts/:id/confirm': {
        path: `/assistant/drafts/${w.draft.id}/confirm`,
        body: {},
        status: { watcher: 404, requester: 200 },
        keys: ['ticketId'],
      },
      'POST /assistant/drafts/:id/send': {
        path: `/assistant/drafts/${w.replyDraft.id}/send`,
        body: { text: 'The model is X1.' },
        status: { watcher: 404, requester: 200 },
        keys: ['ticketId'],
      },
      'POST /assistant/drafts/:id/discard': {
        path: `/assistant/drafts/${w.discarded.id}/discard`,
        status: { watcher: 404, requester: 204 },
        keys: [],
      },
      'DELETE /assistant/conversations/:id': {
        path: `/assistant/conversations/${w.conversation.id}`,
        status: { watcher: 404, requester: 204 },
        keys: [],
      },
      'POST /exports': {
        path: '/exports',
        body: { kind: 'MY_DATA' },
        status: both(201),
        keys: exportKeys,
      },
      'GET /exports': { path: '/exports', status: both(200), keys: exportKeys },
      'GET /exports/:id/file': {
        path: '/exports/2147483647/file',
        status: both(404),
      },
    };
    return table;
  };

  const employeeRoutes = () => {
    const found = new Map<string, boolean>();
    for (const module of app.get(ModulesContainer).values())
      for (const { metatype } of module.controllers.values()) {
        if (typeof metatype !== 'function') continue;
        const base = Reflect.getMetadata(PATH_METADATA, metatype) as string;
        const handlers = metatype.prototype as Record<string, unknown>;
        for (const name of Object.getOwnPropertyNames(handlers)) {
          const handler = handlers[name];
          if (name === 'constructor' || typeof handler !== 'function') continue;
          const path = Reflect.getMetadata(PATH_METADATA, handler) as
            string | undefined;
          if (path === undefined) continue;
          const method = Reflect.getMetadata(
            METHOD_METADATA,
            handler,
          ) as RequestMethod;
          const roles = (Reflect.getMetadata(ROLES_KEY, handler) ??
            Reflect.getMetadata(ROLES_KEY, metatype)) as string[] | undefined;
          const full = `/${base}/${path}`
            .replace(/\/+/g, '/')
            .replace(/(.)\/$/, '$1');
          found.set(
            `${RequestMethod[method]} ${full}`,
            !roles || roles.includes('EMPLOYEE'),
          );
        }
      }
    return found;
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MailProvider)
      .useValue(new FakeMailProvider())
      .overrideProvider(AssistantModel)
      .useValue({
        chat: (chat: ChatRequest) => {
          chats.push(JSON.parse(JSON.stringify(chat)) as ChatRequest);
          return Promise.resolve(script.shift()!);
        },
      })
      .compile();
    app = module.createNestApplication<NestExpressApplication>({
      bodyParser: false,
    });
    configureTestSecurity(app);
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address() as AddressInfo;
    url = `http://127.0.0.1:${address.port}`;
    db = app.get(PrismaService);
    originalAgent = (await db.systemSettings.findUnique({ where: { id: 1 } }))
      ?.aiAgent;
    await db.systemSettings.upsert({
      where: { id: 1 },
      create: { id: 1, aiAgent: true },
      update: { aiAgent: true },
    });
    await app.get(SystemSettingsService).get();
  });

  afterAll(async () => {
    if (db)
      await db.systemSettings.updateMany({
        where: { id: 1 },
        data: { aiAgent: originalAgent ?? false },
      });
    await app?.close();
  });

  beforeEach(async () => {
    prefix = randomUUID().slice(0, 8);
    users = {};
    sessions = {};
    chats = [];
    script = [];
    for (const [name, role] of [
      ['requester', 'EMPLOYEE'],
      ['watcher', 'EMPLOYEE'],
      ['approver', 'EMPLOYEE'],
      ['other', 'EMPLOYEE'],
      ['agent', 'AGENT'],
      ['second', 'AGENT'],
      ['manager', 'MANAGER'],
      ['admin', 'ADMIN'],
    ] as const) {
      sessions[name] = randomUUID();
      users[name] = (
        await db.user.create({
          data: {
            displayName: `${name} ${prefix}`,
            email: `${name}-${prefix}@example.test`,
            role,
            status: 'ACTIVE',
            activatedAt: new Date(),
            sessions: { create: { id: sessions[name] } },
          },
        })
      ).id;
    }
    regionId = (await db.region.create({ data: { name: `r-${prefix}` } })).id;
    departmentId = (
      await db.department.create({ data: { name: `d-${prefix}` } })
    ).id;
    tagId = (await db.ticketTag.create({ data: { name: `t-${prefix}` } })).id;
    plainCategoryId = (
      await db.ticketCategory.create({ data: { name: `Plain ${prefix}` } })
    ).id;
    categoryId = (
      await db.ticketCategory.create({ data: { name: `Form ${prefix}` } })
    ).id;
    formVersionId = (
      await db.categoryFormVersion.create({
        data: {
          categoryId,
          version: 1,
          fields: [
            { key: 'asset', label: 'Asset', type: 'TEXT', required: true },
          ],
        },
      })
    ).id;
    teamId = (
      await db.team.create({
        data: {
          name: `Team ${prefix}`,
          scope: 'GLOBAL',
          members: {
            create: [{ userId: users.agent }, { userId: users.second }],
          },
          managers: { create: { managerId: users.manager } },
        },
      })
    ).id;
    helpingTeamId = (
      await db.team.create({
        data: {
          name: `Helping ${prefix}`,
          scope: 'GLOBAL',
          managers: { create: { managerId: users.manager } },
        },
      })
    ).id;
  });

  afterEach(async () => {
    for (const socket of sockets.splice(0)) socket.disconnect();
    await db.attachment.deleteMany({
      where: { uploaderId: { in: Object.values(users) } },
    });
    await removeFixtures(db, {
      users: Object.values(users),
      teams: [teamId, helpingTeamId],
      categories: [categoryId, plainCategoryId],
      regions: [regionId],
      departments: [departmentId],
    });
    await db.ticketTag.deleteMany({ where: { id: tagId } });
  });

  it('covers every route an employee can call', async () => {
    const covered = Object.keys(calls(await world()));
    const routes = employeeRoutes();
    expect(routes.size).toBeGreaterThan(150);
    const open = [...routes]
      .filter(([, allowed]) => allowed)
      .map(([key]) => key);
    expect(
      open.filter(
        (key) =>
          !covered.includes(key) &&
          !withoutTickets.some((pattern) => pattern.test(key)),
      ),
    ).toEqual([]);
    expect(covered.filter((key) => !open.includes(key))).toEqual([]);
  });

  it('refuses the staff ticket routes to requesters and watchers', async () => {
    const { main, subtask } = await world();
    const staffRoutes = [...employeeRoutes()].filter(
      ([key, allowed]) =>
        !allowed && /^[A-Z]+ \/(tickets|ticket-|my-work|admin\/app)/.test(key),
    );
    expect(staffRoutes.length).toBeGreaterThan(20);
    for (const [key] of staffRoutes) {
      const [method, route] = key.split(' ');
      const path = route
        .replace(':ticketId', String(main.id))
        .replace(':subtaskId', String(subtask.id))
        .replace(/:\w+/g, '1');
      for (const viewer of viewers) {
        const response = await send(
          method.toLowerCase() as Method,
          path,
          viewer,
        );
        expect([key, viewer, response.status]).toEqual([key, viewer, 403]);
        expect(
          outside(response.body, ['statusCode', 'message', 'error']),
        ).toEqual([]);
      }
    }
  });

  it('returns only allowed fields on every route, to the requester and to a watcher', async () => {
    const w = await world();
    script = [
      {
        parts: [
          {
            functionCall: {
              name: 'get_my_ticket',
              args: { ticketId: w.main.id },
            },
          },
        ],
        text: '',
        calls: [{ name: 'get_my_ticket', args: { ticketId: w.main.id } }],
      },
      {
        parts: [{ functionCall: { name: 'list_my_tickets', args: {} } }],
        text: '',
        calls: [{ name: 'list_my_tickets', args: {} }],
      },
      {
        parts: [{ text: 'It is in progress.' }],
        text: 'It is in progress.',
        calls: [],
      },
    ];
    const seen = new Set<string>();
    for (const [route, entry] of Object.entries(calls(w)))
      for (const call of [entry].flat())
        for (const viewer of ['watcher', 'requester'] as const) {
          const status = call.status[viewer];
          if (status === undefined) continue;
          const method = route.split(' ')[0].toLowerCase() as Method;
          const response = await send(method, call.path, viewer, call.body);
          expect([route, viewer, response.status]).toEqual([
            route,
            viewer,
            status,
          ]);
          const allowed =
            status < 400 ? call.keys! : ['statusCode', 'message', 'error'];
          expect([route, viewer, outside(response.body, allowed)]).toEqual([
            route,
            viewer,
            [],
          ]);
          expect(JSON.stringify(response.body)).not.toContain(LEAK);
          if (status < 400)
            for (const key of keyPaths(response.body))
              seen.add(`${route} ${key}`);
        }
    for (const key of detailKeys)
      if (
        !['fields.helpText', 'fields.options'].some((end) =>
          key.endsWith(end),
        ) &&
        !key.includes('closedBy.') &&
        !key.includes('recordedBy.')
      )
        expect(seen).toContain(`GET /tickets/:ticketId ${key}`);
    for (const key of listKeys) expect(seen).toContain(`GET /tickets ${key}`);

    const tools = chats
      .at(-1)!
      .contents.flatMap((content) => content.parts)
      .flatMap((part) =>
        part.functionResponse ? [part.functionResponse] : [],
      );
    expect(tools).toHaveLength(2);
    const summary = [
      'id',
      'title',
      'status',
      'category',
      'createdAt',
      'updatedAt',
    ];
    const text = JSON.stringify(tools);
    expect(text).not.toContain(LEAK);
    for (const hidden of ['aiReason', 'firstResponse', 'sla', 'lastActivityAt'])
      expect(text).not.toContain(hidden);
    const keys = keyPaths(tools.map((tool) => tool.response));
    for (const key of summary)
      expect(keys.some((path) => path.endsWith(`.${key}`))).toBe(true);
  });

  it('keeps notes and internal routing fields out of a personal export, and keeps its response times', async () => {
    const { main } = await world();
    const { body } = (await send('post', '/exports', 'requester', {
      kind: 'MY_DATA',
    }).expect(201)) as { body: unknown };
    await app.get(DataExportService).tick();
    const zip = await send(
      'get',
      `/exports/${(body as { id: number }).id}/file`,
      'requester',
    )
      .buffer(true)
      .parse((response, done) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const requests = zipEntry(zip.body as Buffer, 'requests.jsonl')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { id: number });
    expect(JSON.stringify(requests)).not.toContain(LEAK);
    expect(
      outside(requests, [
        'id',
        'title',
        'description',
        'status',
        'priority',
        'category',
        'team',
        'teamManagers',
        'assignedAgent',
        'requester',
        'createdAt',
        'firstRespondedAt',
        'resolvedAt',
        'closedAt',
        'anonymized',
        'tags',
        'rating',
        'rating.score',
        'rating.comment',
        'attachments',
        'messages',
        ...under('messages', [
          'at',
          'editedAt',
          'author',
          'text',
          'deleted',
          'attachments',
        ]),
      ]),
    ).toEqual([]);
    expect(requests.find((row) => row.id === main.id)).toHaveProperty(
      'firstRespondedAt',
      expect.any(String),
    );
    const csv = zipEntry(zip.body as Buffer, 'requests.csv');
    expect(csv).not.toContain(LEAK);
    expect(
      csv
        .replace(/^\uFEFF/, '')
        .split(/\r?\n/)[0]
        .replace(/"/g, ''),
    ).toBe(
      'Ticket,Title,Status,Priority,Category,Team,Team managers,Assigned agent,Requester,Created,First response,Resolved,Closed,First response due,Resolution due,Rating,Tags,Anonymized',
    );
  });

  it('sends requesters and watchers only the ticket id over the live socket', async () => {
    const { main, note, subtask } = await world();
    await waitFor(
      async () =>
        (
          await db.$queryRaw<{ count: bigint }[]>`
            SELECT count(*) AS count FROM pg_stat_activity
            WHERE datname = current_database()
              AND query = 'LISTEN ticket_presence'`
        )[0].count > 0n,
    );
    const events: Record<string, unknown[][]> = {};
    for (const who of [...viewers, 'agent']) {
      const socket = io(`${url}/tickets`, {
        auth: { token: token(who) },
        transports: ['websocket'],
        forceNew: true,
      });
      sockets.push(socket);
      events[who] = [];
      socket.onAny((...event: unknown[]) => events[who].push(event));
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', () => resolve());
        socket.once('connect_error', reject);
      });
      expect(
        await socket.emitWithAck('ticket:join', { ticketId: main.id }),
      ).toEqual({ ok: true, presence: who === 'agent' });
    }
    await db.ticketInternalNote.update({
      where: { id: note.id },
      data: { content: `${LEAK} again`, editedAt: new Date() },
    });
    await db.subtask.update({
      where: { id: subtask.id },
      data: { status: 'COMPLETED' },
    });
    await waitFor(() => viewers.every((viewer) => events[viewer].length > 0));
    await waitFor(() =>
      events.agent.some(([name]) => name === 'ticket:presence'),
    );
    for (const viewer of viewers)
      for (const event of events[viewer])
        expect(event).toEqual(['ticket:changed', { ticketId: main.id }]);
  });

  it('still gives staff every field they work with', async () => {
    const { main, editable } = await world();
    const internal = [
      'approvedAt',
      'waitingSince',
      'firstResponseDueAt',
      'firstResponseWarnAt',
      'firstRespondedAt',
      'resolutionDueAt',
      'resolutionWarnAt',
      'resolutionClockStartedAt',
      'slaPausedMinutes',
      'currentDueAt',
      'lastActivityAt',
      'anonymizedAt',
    ];
    const row = await db.ticket.findUniqueOrThrow({ where: { id: main.id } });
    for (const who of ['agent', 'manager', 'admin']) {
      const { body } = (await send('get', `/tickets/${main.id}`, who).expect(
        200,
      )) as { body: unknown };
      const keys = keyPaths(body);
      for (const key of [
        ...detailKeys.filter((name) => !name.includes('.')),
        ...internal,
        'sla.firstResponse.state',
        'sla.resolution.dueAt',
        'sla.current.dueAt',
        'ownership.managers.displayName',
        'ownership.agent.status',
        'priorityChanges.toPriority',
        'tagIds',
        'tags.name',
        'requester.id',
        'requester.displayName',
        'requesterStatus',
        'staffAccess',
        'mergedInto.title',
        'mergedTickets',
      ])
        expect(keys).toContain(key);
      expect(body).toHaveProperty(
        'lastActivityAt',
        row.lastActivityAt.toISOString(),
      );
      expect(JSON.stringify(body)).not.toContain(`${LEAK} reason`);
    }
    const list = await send(
      'get',
      `/tickets?queue=all&teamId=${teamId}`,
      'agent',
    ).expect(200);
    expect(keyPaths(list.body)).toEqual(
      expect.arrayContaining([
        ...listKeys,
        'items.updatedAt',
        'items.stale',
        'items.isCurrentCollaborator',
        'items.assignedTeam.name',
        'items.assignedAgent.displayName',
        'items.mergedInto.title',
      ]),
    );
    const written = await send('patch', `/tickets/${editable.id}`, 'manager', {
      priority: 'HIGH',
    }).expect(200);
    expect(Object.keys(written.body as object).sort()).toEqual(
      [...writeKeys, ...internal].sort(),
    );
    for (const query of ['sort=activity', 'sort=quiet', 'stale=true'])
      await send('get', `/tickets?queue=assigned&${query}`, 'agent').expect(
        200,
      );
  });

  describe('"Updated" for employees', () => {
    const past = new Date(Date.now() - 10 * DAY);
    const reset = (id: number) =>
      db.$executeRaw`UPDATE "Ticket" SET "requesterActivityAt" = ${past}, "lastActivityAt" = ${past}, "updatedAt" = ${past} WHERE id = ${id}`;
    const shown = async (id: number) => {
      const values: number[] = [];
      for (const viewer of viewers) {
        const queue = viewer === 'watcher' ? 'watching' : 'requests';
        const list = await send(
          'get',
          `/tickets?queue=${queue}&pageSize=50`,
          viewer,
        ).expect(200);
        const item = (
          list.body as { items: { id: number; lastActivityAt: string }[] }
        ).items.find((row) => row.id === id)!;
        const detail = await send('get', `/tickets/${id}`, viewer).expect(200);
        const { lastActivityAt } = detail.body as { lastActivityAt: string };
        expect(lastActivityAt).toBe(item.lastActivityAt);
        values.push(Date.parse(lastActivityAt));
      }
      expect(new Set(values).size).toBe(1);
      return values[0];
    };
    const moves = async (
      id: number,
      what: string,
      change: () => PromiseLike<unknown>,
    ) => {
      await reset(id);
      await change();
      expect([what, (await shown(id)) > past.getTime()]).toEqual([what, true]);
    };
    const stays = async (
      id: number,
      what: string,
      change: () => PromiseLike<unknown>,
    ) => {
      await reset(id);
      await change();
      expect([what, await shown(id)]).toEqual([what, past.getTime()]);
    };

    it('moves on status, assignment, priority and detail changes', async () => {
      const work = await ticket('ASSIGNED', { assignedAgentId: null });
      const path = `/tickets/${work.id}`;
      const agent = (body: object) =>
        send('patch', `${path}/status`, 'agent', body).expect(200);
      const manager = (at: string, body: object) =>
        send('patch', `${path}${at}`, 'manager', body).expect(200);
      await moves(work.id, 'agent assigned', () =>
        manager('/assignment', { agentId: users.agent }),
      );
      await moves(work.id, 'agent changed', () =>
        manager('/assignment', { agentId: users.second }),
      );
      await manager('/assignment', { agentId: users.agent });
      await moves(work.id, 'in progress', () =>
        agent({ status: 'IN_PROGRESS' }),
      );
      await moves(work.id, 'blocked', () =>
        agent({ status: 'BLOCKED', message: 'Waiting for a part' }),
      );
      await moves(work.id, 'title', () =>
        manager('', { title: `Renamed ${prefix}` }),
      );
      await moves(work.id, 'description', () =>
        manager('', { description: 'More detail.' }),
      );
      await moves(work.id, 'priority', () => manager('', { priority: 'HIGH' }));
      await moves(work.id, 'tags', () => manager('', { tagIds: [tagId] }));
      await moves(work.id, 'regions', () =>
        manager('', { allRegions: false, affectedRegionIds: [regionId] }),
      );
      await moves(work.id, 'departments', () =>
        manager('', {
          allDepartments: false,
          affectedDepartmentIds: [departmentId],
        }),
      );
      await moves(work.id, 'category and form', () =>
        manager('', {
          categoryId,
          formVersionId,
          formAnswers: { asset: 'A-1' },
        }),
      );
      await moves(work.id, 'form answers', () =>
        manager('', { formVersionId, formAnswers: { asset: 'A-2' } }),
      );
      await agent({ status: 'IN_PROGRESS' });
      await moves(work.id, 'resolved', () =>
        agent({ status: 'RESOLVED', resolutionSummary: 'Fixed.' }),
      );
      await moves(work.id, 'rated', () =>
        send('put', `${path}/rating`, 'requester', { score: 5 }).expect(200),
      );
    });

    it('moves on messages, their files, request files and watchers', async () => {
      const work = await ticket('IN_PROGRESS');
      const path = `/tickets/${work.id}`;
      const cycle = { expectedCycleId: work.cycleId };
      let id = 0;
      await moves(work.id, 'message', async () => {
        const { body } = (await send('post', `${path}/messages`, 'agent', {
          ...cycle,
          content: 'Looking at it.',
          clientRequestId: randomUUID(),
        }).expect(201)) as { body: unknown };
        id = (body as { id: number }).id;
      });
      await moves(work.id, 'message edited', () =>
        send('patch', `${path}/messages/${id}`, 'agent', {
          ...cycle,
          content: 'Still looking.',
        }).expect(200),
      );
      const attached = await file({ messageId: id, uploaderId: users.agent });
      await moves(work.id, 'message file removed', () =>
        send(
          'delete',
          `${path}/messages/${id}/attachments/${attached.id}`,
          'agent',
          cycle,
        ).expect(200),
      );
      await moves(work.id, 'message deleted', () =>
        send('delete', `${path}/messages/${id}`, 'agent', cycle).expect(200),
      );
      await moves(work.id, 'request file', () => file({ ticketId: work.id }));
      await moves(work.id, 'watcher added', () =>
        send('post', `${path}/watchers`, 'requester', {
          userId: users.other,
        }).expect(201),
      );
      await moves(work.id, 'watcher removed', () =>
        send('delete', `${path}/watchers/${users.other}`, 'requester').expect(
          200,
        ),
      );
    });

    it('moves on approver questions, answers and decisions', async () => {
      const work = await ticket('PENDING_APPROVAL', {
        assignedTeamId: null,
        assignedAgentId: null,
        approvals: {
          create: { rule: 'ALL', state: 'PENDING', source: 'LINE_MANAGERS' },
        },
      });
      const { id: approvalId } = await db.ticketApproval.findFirstOrThrow({
        where: { ticketId: work.id },
      });
      await db.ticketApprover.createMany({
        data: (['approver', 'other'] as const).map((name) => ({
          approvalId,
          userId: users[name],
          slot: 'ADDITIONAL' as const,
          askedAt: new Date(),
        })),
      });
      const path = `/approvals/${work.id}`;
      await moves(work.id, 'question', () =>
        send('post', `${path}/questions`, 'approver', {
          text: 'Why is this needed?',
        }).expect(201),
      );
      const question = await db.ticketApprovalQuestion.findFirstOrThrow({
        where: { approvalId },
      });
      await moves(work.id, 'answer', () =>
        send('post', `${path}/questions/${question.id}/answer`, 'requester', {
          text: 'The old one is broken.',
        }).expect(201),
      );
      await moves(work.id, 'first decision', () =>
        send('post', `${path}/approve`, 'approver', {}).expect(201),
      );
      expect(
        (await db.ticket.findUniqueOrThrow({ where: { id: work.id } })).status,
      ).toBe('PENDING_APPROVAL');
      await moves(work.id, 'last decision', () =>
        send('post', `${path}/approve`, 'other', {}).expect(201),
      );
    });

    it('stays still for internal notes, their files and subtasks', async () => {
      const work = await ticket('IN_PROGRESS');
      const path = `/tickets/${work.id}`;
      const cycle = { expectedCycleId: work.cycleId };
      let id = 0;
      await stays(work.id, 'note', async () => {
        const { body } = (await send(
          'post',
          `${path}/internal-notes`,
          'agent',
          {
            ...cycle,
            content: `${LEAK} note`,
            clientRequestId: randomUUID(),
          },
        ).expect(201)) as { body: unknown };
        id = (body as { id: number }).id;
      });
      expect(
        (
          await db.ticket.findUniqueOrThrow({ where: { id: work.id } })
        ).lastActivityAt.getTime(),
      ).toBeGreaterThan(past.getTime());
      await stays(work.id, 'note edited', () =>
        send('patch', `${path}/internal-notes/${id}`, 'agent', {
          ...cycle,
          content: `${LEAK} edited`,
        }).expect(200),
      );
      let attached = 0;
      await stays(work.id, 'note file', async () => {
        attached = (await file({ internalNoteId: id, uploaderId: users.agent }))
          .id;
      });
      await stays(work.id, 'note file removed', () =>
        send(
          'delete',
          `${path}/internal-notes/${id}/attachments/${attached}`,
          'agent',
          cycle,
        ).expect(200),
      );
      await stays(work.id, 'note deleted', () =>
        send('delete', `${path}/internal-notes/${id}`, 'agent', cycle).expect(
          200,
        ),
      );
      let subtaskId = 0;
      await stays(work.id, 'subtask', async () => {
        const { body } = (await send('post', `${path}/subtasks`, 'manager', {
          title: 'Order a roller',
          description: '',
          assignedTeamId: teamId,
          assignedAgentId: users.agent,
        }).expect(201)) as { body: unknown };
        subtaskId = (body as { id: number }).id;
      });
      for (const change of [
        { title: 'Order two rollers' },
        { assignedAgentId: users.second },
        { status: 'IN_PROGRESS' },
        { status: 'COMPLETED' },
      ])
        await stays(work.id, `subtask ${JSON.stringify(change)}`, () =>
          send(
            'patch',
            `/tickets/subtasks/${subtaskId}`,
            'manager',
            change,
          ).expect(200),
        );
    });

    it('stays still when reminders, escalations and the SLA backfill touch the ticket', async () => {
      const now = new Date();
      const waiting = await ticket('WAITING_FOR_EMPLOYEE', {
        waitingSince: new Date(now.getTime() - 3 * DAY),
      });
      await stays(waiting.id, 'reminder', () =>
        app.get(TicketRemindersService).runSweep(now),
      );
      expect(
        await db.notification.count({
          where: { ticketId: waiting.id, type: 'WAITING_REMINDER' },
        }),
      ).toBeGreaterThan(0);

      const overdue = await ticket('IN_PROGRESS', {
        resolutionDueAt: new Date(now.getTime() - HOUR),
      });
      await stays(overdue.id, 'escalation', () =>
        app.get(SlaEscalationService).runSweep(now),
      );
      expect(
        await db.ticketSlaEscalation.count({ where: { ticketId: overdue.id } }),
      ).toBeGreaterThan(0);

      const unset = await ticket('IN_PROGRESS', { firstResponseDueAt: null });
      await stays(unset.id, 'SLA backfill', () =>
        app.get(SlaBackfillService).run(),
      );
      const filled = await db.ticket.findUniqueOrThrow({
        where: { id: unset.id },
      });
      expect(filled.firstResponseDueAt).not.toBeNull();
      expect(filled.updatedAt.getTime()).toBeGreaterThan(past.getTime());

      const pending = await ticket('PENDING_APPROVAL', {
        assignedTeamId: null,
        assignedAgentId: null,
        approvals: {
          create: {
            rule: 'PRIMARY',
            state: 'PENDING',
            source: 'LINE_MANAGERS',
          },
        },
      });
      const { id: approvalId } = await db.ticketApproval.findFirstOrThrow({
        where: { ticketId: pending.id },
      });
      const approver = await db.ticketApprover.create({
        data: {
          approvalId,
          userId: users.approver,
          slot: 'PRIMARY',
          askedAt: new Date(now.getTime() - 3 * DAY),
        },
      });
      await stays(pending.id, 'approval reminder', () =>
        app.get(ApprovalRemindersService).runSweep(now),
      );
      expect(
        (
          await db.ticketApprover.findUniqueOrThrow({
            where: { id: approver.id },
          })
        ).remindersSent,
      ).toBeGreaterThan(0);
    });
  });
});
