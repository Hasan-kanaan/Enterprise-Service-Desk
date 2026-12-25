import { AssistantToolsService } from './assistant-tools.service';
import { PrismaService } from '../../prisma/prisma.service';
import { HelpSearchService } from '../../help/help-search.service';
import { CompanyKnowledgeSearchService } from '../../company-knowledge/company-knowledge-search.service';
import { TicketVisibilityService } from '../../tickets/ticket-visibility.service';
import { TicketCommunicationService } from '../../tickets/ticket-communication.service';
import { NotFoundException } from '@nestjs/common';
import { AssistantChatsService } from './assistant-chats.service';
import type { DraftPayload } from './assistant.contract';
import { ToolOutcome } from './assistant-tools.service';

const requestDraft = ({ draft }: ToolOutcome) =>
  draft?.payload as DraftPayload | undefined;

const actor = { id: 7, role: 'AGENT' as const, sessionVersion: 0 };

const places = jest.fn((query?: { where?: { id?: { in: number[] } } }) =>
  Promise.resolve(
    (query?.where?.id?.in ?? []).map((id) => ({ id, name: `Place-${id}` })),
  ),
);

function setup(
  person = { regionId: 1 as number | null, departmentId: 2 as number | null },
) {
  const prisma = {
    ticket: { findFirst: jest.fn() },
    ticketCategory: {
      findFirst: jest.fn(() => Promise.resolve({ id: 3, name: 'Hardware' })),
      findMany: jest.fn(() => Promise.resolve([])),
    },
    categoryFormVersion: { findFirst: jest.fn(() => Promise.resolve(null)) },
    user: { findUniqueOrThrow: jest.fn(() => Promise.resolve(person)) },
    region: {
      findMany: places,
    },
    department: {
      findMany: places,
    },
  };
  const help = { suggest: jest.fn(), cachedVector: jest.fn() };
  const knowledge = {
    searchForEveryone: jest.fn(() => Promise.resolve([] as object[])),
  };
  const visibility = {
    listVisible: jest.fn(),
    findVisibleById: jest.fn(),
    searchOwnAndFollowed: jest.fn(),
    assignedWork: jest.fn(),
    cycleSubtasks: jest.fn(),
    ownOrFollowedWhere: jest.fn(() => ({ own: true })),
  };
  const communication = {
    read: jest.fn(),
    replyAccess: jest.fn(),
    latestMessages: jest.fn(() => Promise.resolve([] as object[])),
  };
  const chats = { older: jest.fn() };
  const tools = new AssistantToolsService(
    prisma as unknown as PrismaService,
    help as unknown as HelpSearchService,
    visibility as unknown as TicketVisibilityService,
    knowledge as unknown as CompanyKnowledgeSearchService,
    communication as unknown as TicketCommunicationService,
    chats as unknown as AssistantChatsService,
  );
  return { tools, prisma, help, visibility, knowledge, communication, chats };
}

const draftArgs = {
  title: 'Laptop broken',
  description: 'The screen stays black.',
  categoryId: 3,
};

describe('AssistantToolsService', () => {
  it('lists only requests the person raised or follows, even for staff', async () => {
    const { tools, visibility } = setup();
    const row = (id: number, requesterId: number, title: string) => ({
      id,
      title,
      requesterId,
      status: 'NEW',
      categoryId: 3,
      createdAt: new Date(id * 1000),
    });
    visibility.listVisible.mockImplementation(
      (_actor: unknown, { queue }: { queue: string }) =>
        Promise.resolve({
          items:
            queue === 'requests'
              ? [row(1, 7, 'Mine'), row(2, 8, 'Not mine')]
              : [row(3, 8, 'Followed')],
          total: 1,
        }),
    );
    const result = await tools.run(actor, 'list_my_tickets', {}, true);
    expect(visibility.listVisible).toHaveBeenCalledWith(
      actor,
      expect.objectContaining({ queue: 'requests' }),
    );
    expect(visibility.listVisible).toHaveBeenCalledWith(
      actor,
      expect.objectContaining({ queue: 'watching' }),
    );
    expect(result.display).toEqual({
      kind: 'tickets',
      tickets: [
        { id: 3, title: 'Followed', status: 'NEW', own: false },
        { id: 1, title: 'Mine', status: 'NEW', own: true },
      ],
    });
  });

  it.each(['EMPLOYEE', 'ADMIN', 'SUPER_ADMIN'] as const)(
    'refuses the support tools for %s even when the model calls them',
    async (role) => {
      const { tools, visibility } = setup();
      for (const name of ['my_work', 'look_at_ticket']) {
        const result = await tools.run(
          { ...actor, role },
          name,
          { ticketId: 5 },
          true,
        );
        expect(result.response).toEqual({
          error: 'This tool is only for agents and managers.',
        });
        expect(result.display).toEqual({ kind: 'error' });
      }
      expect(visibility.assignedWork).not.toHaveBeenCalled();
      expect(visibility.findVisibleById).not.toHaveBeenCalled();
    },
  );

  it('asks which request is meant when two match the words', async () => {
    const { tools, visibility } = setup();
    const match = (id: number) => ({
      id,
      title: `Laptop ${id}`,
      description: 'Mail a@b.com',
      status: 'NEW',
      requesterId: id,
      createdAt: new Date(0),
      category: { name: 'Hardware' },
    });
    visibility.searchOwnAndFollowed.mockResolvedValue([match(7), match(8)]);
    const { response, display } = await tools.run(
      actor,
      'find_my_requests',
      { words: 'laptop' },
      true,
    );
    expect(response.note).toContain('Ask which one');
    expect(response.tickets).toMatchObject([
      { relation: 'raised by the person', description: 'Mail [email]' },
      { relation: 'followed' },
    ]);
    expect(display).toMatchObject({
      tickets: [
        { id: 7, own: true },
        { id: 8, own: false },
      ],
    });
  });

  it('reads a conversation newest first, redacted and capped', async () => {
    const { tools, visibility, communication } = setup();
    visibility.findVisibleById.mockResolvedValue({
      id: 5,
      requesterId: 8,
      title: 'VPN',
      status: 'WAITING_FOR_EMPLOYEE',
      approvals: [],
      handledTogether: null,
      currentNotice: {
        kind: 'WAITING',
        text: 'Which model? a@b.com',
        by: { id: 9, displayName: 'Adam' },
        since: new Date(0),
      },
    });
    communication.read.mockResolvedValue({
      total: 30,
      records: Array.from({ length: 20 }, (_, index) => ({
        authorId: index % 2 ? 7 : 8,
        author: { displayName: 'Sara' },
        createdAt: new Date(index * 60_000),
        content: index === 19 ? 'Call +44 20 7946 0958' : '漢'.repeat(4000),
        attachments: [],
      })),
    });
    communication.replyAccess.mockResolvedValue({ refusal: 'No' });
    const { response } = await tools.run(
      actor,
      'read_conversation',
      { ticketId: 5 },
      true,
    );
    const messages = response.messages as Record<string, unknown>[];
    expect(messages[0]).toMatchObject({
      from: 'you',
      role: 'support',
      text: 'Call [phone]',
    });
    expect(messages[1]).toMatchObject({ from: 'Sara', role: 'requester' });
    expect(response.olderMessagesNotShown).toBe(30 - messages.length);
    expect(response.openQuestion).toMatchObject({
      from: 'Adam',
      text: 'Which model? [email]',
    });
    expect(response.personCanReply).toBe(false);
    expect(Buffer.byteLength(JSON.stringify(response))).toBeLessThanOrEqual(
      7_500,
    );
    expect(communication.read).toHaveBeenCalledWith(5, actor, 'messages', {
      limit: 20,
    });
  });

  it('says only the state when the text of the notice is gone', async () => {
    const { tools, visibility, communication } = setup();
    visibility.findVisibleById.mockResolvedValue({
      id: 5,
      requesterId: 7,
      title: 'VPN',
      status: 'BLOCKED',
      approvals: [],
      handledTogether: null,
      currentNotice: {
        kind: 'BLOCKED',
        text: null,
        by: null,
        since: new Date(),
      },
    });
    communication.read.mockResolvedValue({ total: 0, records: [] });
    communication.replyAccess.mockResolvedValue({ refusal: null });
    const { response } = await tools.run(
      actor,
      'read_conversation',
      { ticketId: 5 },
      true,
    );
    expect(response).toMatchObject({ request: { status: 'Blocked' } });
    expect(response).not.toHaveProperty('blockedReason');
    expect(response).not.toHaveProperty('openQuestion');
  });

  it('drafts a reply only where the person may write', async () => {
    const { tools, communication } = setup();
    communication.replyAccess.mockResolvedValueOnce({
      title: 'VPN',
      cycleId: 3,
      refusal: 'Only the requester, agents and managers can write here.',
    });
    const refused = await tools.run(
      actor,
      'prepare_reply',
      { ticketId: 5, text: 'It is an X1' },
      true,
    );
    expect(refused).toMatchObject({
      response: {
        error: 'Only the requester, agents and managers can write here.',
      },
      display: { kind: 'draft_refused' },
    });
    expect(refused.draft).toBeUndefined();
    communication.replyAccess.mockResolvedValueOnce({
      title: 'VPN',
      cycleId: 3,
      refusal: null,
    });
    const drafted = await tools.run(
      actor,
      'prepare_reply',
      { ticketId: 5, text: ' It is an X1 ' },
      true,
    );
    expect(drafted.draft).toMatchObject({
      kind: 'REPLY',
      payload: { ticketId: 5, title: 'VPN', text: 'It is an X1', cycleId: 3 },
    });
    communication.replyAccess.mockRejectedValueOnce(new NotFoundException());
    const unreadable = await tools.run(
      actor,
      'prepare_reply',
      { ticketId: 6, text: 'Hi' },
      true,
    );
    expect(unreadable.response).toEqual({
      error: 'There is no request with this id that this person can read.',
    });
  });

  it('puts work with a new reply from the requester first', async () => {
    const { tools, visibility, communication } = setup();
    const ticket = (id: number) => ({
      id,
      title: `Ticket ${id}`,
      status: 'IN_PROGRESS',
      sla: { dueAt: null },
    });
    visibility.assignedWork.mockResolvedValue({
      tickets: [ticket(1), ticket(2)],
      ticketTotal: 2,
      followers: [],
      merged: [{ id: 15, mergedIntoId: 1 }],
      subtasks: [
        {
          id: 9,
          title: 'Check',
          status: 'TODO',
          ticket: { ...ticket(3), currentDueAt: null },
        },
      ],
      subtaskTotal: 1,
    });
    const message = (
      ticketId: number,
      authorId: number,
      fromRequester: boolean,
    ) => ({
      ticketId,
      sourceId: ticketId,
      authorId,
      fromRequester,
      authorName: 'Sara',
      createdAt: new Date(0),
    });
    communication.latestMessages.mockResolvedValue([
      message(1, 9, false),
      message(2, 8, true),
    ]);
    const { response } = await tools.run(actor, 'my_work', {}, true);
    expect(response).toMatchObject({
      assignedTickets: 2,
      assignedSubtasks: 1,
      notShown: 0,
      work: [
        { id: 2, newReply: { by: 'Sara' } },
        { id: 1, mergedTickets: [15] },
        { type: 'subtask', title: 'Check', status: 'To do' },
      ],
    });
    expect((response.work as object[])[1]).not.toHaveProperty('newReply');
  });

  it("does not read a ticket the person didn't raise and doesn't follow", async () => {
    const { tools, prisma, visibility } = setup();
    prisma.ticket.findFirst.mockResolvedValue(null);
    const result = await tools.run(
      actor,
      'get_my_ticket',
      { ticketId: 99 },
      true,
    );
    expect(prisma.ticket.findFirst).toHaveBeenCalledWith({
      where: { AND: [{ id: 99 }, { own: true }] },
      select: { id: true },
    });
    expect(visibility.findVisibleById).not.toHaveBeenCalled();
    expect(result.response).toEqual({ error: expect.any(String) as unknown });
    expect(result.display).toEqual({ kind: 'ticket', ticket: null });
  });

  it('returns a redacted summary of an own ticket', async () => {
    const { tools, prisma, visibility } = setup();
    prisma.ticket.findFirst.mockResolvedValue({ id: 5 });
    visibility.findVisibleById.mockResolvedValue({
      id: 5,
      requesterId: 7,
      title: 'VPN',
      status: 'RESOLVED',
      description: 'Call me on +44 20 7946 0958 or a@b.com',
      category: { name: 'Network' },
      currentCycle: { resolutionSummary: 'Reset profile', declineReason: null },
    });
    const result = await tools.run(
      actor,
      'get_my_ticket',
      { ticketId: 5 },
      true,
    );
    const ticket = (result.response as { ticket: Record<string, unknown> })
      .ticket;
    expect(ticket.description).toBe('Call me on [phone] or [email]');
    expect(ticket.resolutionSummary).toBe('Reset profile');
  });

  it('rejects ids that are not whole numbers', async () => {
    const { tools, prisma } = setup();
    const result = await tools.run(
      actor,
      'get_my_ticket',
      { ticketId: '5 OR 1=1' },
      true,
    );
    expect(result.response).toEqual({ error: expect.any(String) as unknown });
    expect(prisma.ticket.findFirst).not.toHaveBeenCalled();
  });

  it('refuses unknown tools', async () => {
    const { tools } = setup();
    const result = await tools.run(actor, 'delete_ticket', {}, true);
    expect(result.response).toEqual({ error: 'Unknown tool' });
  });

  it('drafts with the default region and department and never creates', async () => {
    const { tools } = setup();
    const result = await tools.run(actor, 'create_ticket', draftArgs, true);
    expect(result.draft?.payload).toEqual(
      expect.objectContaining({
        title: 'Laptop broken',
        categoryId: 3,
        formVersionId: null,
        allRegions: false,
        affectedRegionIds: [1],
        affectedDepartmentIds: [2],
      }),
    );
    expect(result.response).toEqual(
      expect.objectContaining({ status: 'awaiting_user_confirmation' }),
    );
  });

  it('never fills in a scope the person has no default for, even when the model passes one', async () => {
    const { tools } = setup({ regionId: null, departmentId: null });
    const result = await tools.run(
      actor,
      'create_ticket',
      { ...draftArgs, affectedRegionIds: [4], allDepartments: true },
      true,
    );
    expect(result.draft?.payload).toEqual(
      expect.objectContaining({
        allRegions: false,
        affectedRegionIds: [],
        allDepartments: false,
        affectedDepartmentIds: [],
        pickRegions: true,
        pickDepartments: true,
      }),
    );
    expect(result.response).toEqual(
      expect.objectContaining({
        scope: expect.stringContaining(
          'picks the affected regions and departments on the draft card',
        ) as unknown,
      }),
    );
  });

  it('keeps the default scope for a person who has one, with no pick flags', async () => {
    const { tools } = setup();
    const result = await tools.run(actor, 'create_ticket', draftArgs, true);
    expect(result.draft?.payload).not.toHaveProperty('pickRegions');
    expect(result.draft?.payload).not.toHaveProperty('pickDepartments');
    expect(result.response).not.toHaveProperty('scope');
  });

  it('keeps a chosen region or department only when the person named it', async () => {
    const { tools } = setup();
    const chosen = {
      ...draftArgs,
      affectedRegionIds: [4],
      affectedDepartmentIds: [5],
    };
    const guessed = await tools.run(
      actor,
      'create_ticket',
      chosen,
      true,
      'My laptop is broken',
    );
    expect(guessed.draft?.payload).toMatchObject({
      affectedRegionIds: [1],
      affectedDepartmentIds: [2],
    });
    const named = await tools.run(
      actor,
      'create_ticket',
      chosen,
      true,
      'The laptops in PLACE-4 are broken for place-5',
    );
    expect(named.draft?.payload).toMatchObject({
      affectedRegionIds: [4],
      affectedDepartmentIds: [5],
    });
  });

  it('leaves required answers the person did not give for the draft card', async () => {
    const { tools, prisma } = setup();
    prisma.categoryFormVersion.findFirst.mockResolvedValue({
      id: 9,
      version: 1,
      fields: [
        { key: 'model', label: 'Laptop model', type: 'TEXT', required: true },
        { key: 'colour', label: 'Colour', type: 'TEXT', required: false },
      ],
    } as never);
    const missing = await tools.run(actor, 'create_ticket', draftArgs, true);
    expect(requestDraft(missing)?.formAnswers).toEqual({});
    expect(missing.response).toEqual(
      expect.objectContaining({ unanswered: ['Laptop model'] }),
    );
    expect(missing.draft).toMatchObject({ open: ['Colour'] });
    for (const guess of ['N/A', 'unknown', 'Not provided', '-']) {
      const guessed = await tools.run(
        actor,
        'create_ticket',
        { ...draftArgs, formAnswers: { model: guess } },
        true,
      );
      expect(requestDraft(guessed)?.formAnswers).toEqual({});
    }
    const answered = await tools.run(
      actor,
      'create_ticket',
      { ...draftArgs, formAnswers: { model: 'X1' } },
      true,
    );
    expect(answered.draft?.payload).toEqual(
      expect.objectContaining({
        formVersionId: 9,
        formAnswers: { model: 'X1' },
      }),
    );
  });

  it('refuses a second draft in the same reply', async () => {
    const { tools } = setup();
    const result = await tools.run(actor, 'create_ticket', draftArgs, false);
    expect(result.draft).toBeUndefined();
    expect(result.display).toEqual({ kind: 'draft_refused' });
  });

  describe('company documents in the article search', () => {
    const passage = (documentId: number, text = 'Use the VPN client.') => ({
      documentId,
      documentTitle: `Policy ${documentId}`,
      sectionPath: ['Access'],
      text,
    });
    const query = 'How do I connect to the VPN from home?';

    it('adds redacted, marked passages and shows each document once', async () => {
      const { tools, help, knowledge } = setup();
      help.suggest.mockResolvedValue({ mode: 'HYBRID', articles: [] });
      help.cachedVector.mockResolvedValue([1, 0]);
      knowledge.searchForEveryone.mockResolvedValue([
        passage(4, 'Mail a@b.com for access.'),
        passage(4),
      ]);
      const result = await tools.run(
        actor,
        'search_help_articles',
        { query },
        true,
      );
      expect(knowledge.searchForEveryone).toHaveBeenCalledWith(
        expect.objectContaining({ query, vector: [1, 0], limit: 3 }),
      );
      expect(result.response).toMatchObject({
        articles: [],
        companyDocuments: [
          {
            source: 'company document',
            title: 'Policy 4',
            section: 'Access',
            excerpt: 'Mail [email] for access.',
          },
          { excerpt: 'Use the VPN client.' },
        ],
      });
      expect(result.display).toEqual({
        kind: 'articles',
        articles: [],
        documents: [{ id: 4, title: 'Policy 4' }],
      });
    });

    it('uses words only when the article search did', async () => {
      const { tools, help, knowledge } = setup();
      help.suggest.mockResolvedValue({ mode: 'KEYWORD', articles: [] });
      await tools.run(actor, 'search_help_articles', { query }, true);
      expect(help.cachedVector).not.toHaveBeenCalled();
      expect(knowledge.searchForEveryone).toHaveBeenCalledWith(
        expect.objectContaining({ vector: null }),
      );
    });

    it('drops passages that do not fit and keeps the articles', async () => {
      const { tools, help, knowledge } = setup();
      const article = {
        id: 1,
        title: 'é'.repeat(200),
        excerpt: '漢'.repeat(160),
      };
      help.suggest.mockResolvedValue({
        mode: 'KEYWORD',
        articles: Array.from({ length: 5 }, (_, id) => ({ ...article, id })),
      });
      knowledge.searchForEveryone.mockResolvedValue(
        [1, 2, 3].map((id) => passage(id, '漢 '.repeat(400))),
      );
      const { response } = await tools.run(
        actor,
        'search_help_articles',
        { query },
        true,
      );
      expect(response.articles).toHaveLength(5);
      expect((response.companyDocuments as object[]).length).toBeLessThan(3);
      expect(Buffer.byteLength(JSON.stringify(response))).toBeLessThan(7_500);
    });

    it('keeps the articles when the document search fails', async () => {
      const { tools, help, knowledge } = setup();
      help.suggest.mockResolvedValue({
        mode: 'KEYWORD',
        articles: [{ id: 1, title: 'VPN', excerpt: 'Open it.' }],
      });
      knowledge.searchForEveryone.mockRejectedValue(new Error('down'));
      const { response } = await tools.run(
        actor,
        'search_help_articles',
        { query },
        true,
      );
      expect(response).toEqual({
        articles: [{ id: 1, title: 'VPN', excerpt: 'Open it.' }],
      });
    });
  });
});
