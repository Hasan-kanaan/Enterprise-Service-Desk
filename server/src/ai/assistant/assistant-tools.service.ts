import { STATUS_NAMES } from '../../tickets/status-names';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import type {
  SubtaskStatus,
  TicketStatus,
} from '../../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  helpSearchMinSimilarity,
  HelpSearchService,
} from '../../help/help-search.service';
import { CompanyKnowledgeSearchService } from '../../company-knowledge/company-knowledge-search.service';
import { TicketVisibilityService } from '../../tickets/ticket-visibility.service';
import {
  LatestMessage,
  TicketCommunicationService,
} from '../../tickets/ticket-communication.service';
import { TicketAuthorizationUser } from '../../tickets/ticket-authorization.types';
import {
  currentForm,
  storedFields,
  validateAnswers,
} from '../../tickets/category-forms';
import { redact, redactPublishedTitle } from '../ai-contract';
import { AssistantChatsService } from './assistant-chats.service';
import {
  ASSISTANT_LIMITS,
  ASSISTANT_TOOLS,
  AssistantDraftData,
  AssistantToolName,
  DraftPayload,
  isSupportRole,
  isSupportTool,
  localTime,
  ToolDisplay,
} from './assistant.contract';

export type ToolOutcome = {
  name: AssistantToolName | 'unknown';
  response: Record<string, unknown>;
  display: ToolDisplay;
  draft?: AssistantDraftData;
};

type Args = Record<string, unknown>;

class ToolInputError extends Error {}

const NOT_FOUND = 'There is no request with this id that this person can read.';
const NOT_OWN =
  'No request with this id was raised or is followed by this person.';

const refusedDisplay = (tool: AssistantToolName): ToolDisplay =>
  tool === 'create_ticket' || tool === 'prepare_reply'
    ? { kind: 'draft_refused' }
    : { kind: 'error' };

const reads = (tool: AssistantToolName) =>
  tool === 'get_my_ticket' ||
  tool === 'read_conversation' ||
  tool === 'look_at_ticket';

const MAX_ID = 2147483647;

function args(value: unknown): Args {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new ToolInputError('Arguments must be an object');
  return value as Args;
}

function text(value: unknown, name: string, max: number) {
  if (typeof value !== 'string' || !value.trim())
    throw new ToolInputError(`${name} is required`);
  const trimmed = value.trim();
  if (trimmed.length > max)
    throw new ToolInputError(`${name} must be at most ${max} characters`);
  return trimmed;
}

function id(value: unknown, name: string) {
  if (
    !Number.isInteger(value) ||
    (value as number) < 1 ||
    (value as number) > MAX_ID
  )
    throw new ToolInputError(`${name} must be an id from a tool result`);
  return value as number;
}

function ids(value: unknown, name: string): number[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.length > 200)
    throw new ToolInputError(`${name} must be a list of ids`);
  const list = value.map((item) => id(item, name));
  return [...new Set(list)];
}

function flag(value: unknown, name: string) {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'boolean')
    throw new ToolInputError(`${name} must be true or false`);
  return value;
}

const SUBTASK_STATUS_NAMES: Record<SubtaskStatus, string> = {
  TODO: 'To do',
  IN_PROGRESS: 'In progress',
  COMPLETED: 'Done',
  CANCELLED: 'Cancelled',
};

const clean = (value: string | null | undefined, limit: number) =>
  value ? redact(value, limit) : null;

function fits(value: unknown, bytes: number) {
  return Buffer.byteLength(JSON.stringify(value)) <= bytes;
}

function fitting<T, R>(items: T[], answer: (kept: T[]) => R): R {
  const kept = [...items];
  while (kept.length && !fits(answer(kept), ASSISTANT_LIMITS.searchBytes))
    kept.pop();
  return answer(kept);
}

type Handled = { status: TicketStatus } | null | undefined;

const together = (handled: Handled) =>
  handled
    ? {
        handledTogether: {
          note: 'Support handles this request together with another one. Nothing more about the other one can be shown. Updates come on this request.',
          status:
            handled.status === 'WAITING_FOR_EMPLOYEE'
              ? 'Waiting for an answer from someone else'
              : STATUS_NAMES[handled.status],
        },
      }
    : {};

const newest = (messages: LatestMessage[]) =>
  messages.reduce<LatestMessage | undefined>(
    (latest, message) =>
      !latest || message.createdAt > latest.createdAt ? message : latest,
    undefined,
  );

const mergedSource = (message: LatestMessage) =>
  message.sourceId === message.ticketId
    ? {}
    : { fromMergedTicket: message.sourceId };

const lastReply = (message: LatestMessage | undefined, actorId: number) =>
  message
    ? {
        ...mergedSource(message),
        by:
          message.authorId === actorId
            ? 'you'
            : redact(message.authorName, 100),
        role: message.fromRequester ? 'requester' : 'support',
        at: localTime(message.createdAt),
      }
    : null;

const GUESS =
  /^(n\s*\/?\s*a|none|unknown|not (provided|specified|known|given|sure)|tbd|[-?.]+)$/i;
const withoutGuesses = (answers: Args) =>
  Object.fromEntries(
    Object.entries(answers).filter(
      ([, value]) => !(typeof value === 'string' && GUESS.test(value.trim())),
    ),
  );

@Injectable()
export class AssistantToolsService {
  private readonly logger = new Logger(AssistantToolsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly help: HelpSearchService,
    private readonly visibility: TicketVisibilityService,
    private readonly knowledge: CompanyKnowledgeSearchService,
    private readonly communication: TicketCommunicationService,
    private readonly chats: AssistantChatsService,
  ) {}

  async run(
    actor: TicketAuthorizationUser,
    name: string,
    input: unknown,
    draftAllowed: boolean,
    said = '',
    conversationId = '',
  ): Promise<ToolOutcome> {
    if (!(ASSISTANT_TOOLS as readonly string[]).includes(name))
      return {
        name: 'unknown',
        response: { error: 'Unknown tool' },
        display: { kind: 'error' },
      };
    const tool = name as AssistantToolName;
    if (isSupportTool(tool) && !isSupportRole(actor.role))
      return {
        name: tool,
        response: { error: 'This tool is only for agents and managers.' },
        display: { kind: 'error' },
      };
    try {
      const values = args(input);
      switch (tool) {
        case 'search_help_articles':
          return await this.searchArticles(actor, values);
        case 'list_my_tickets':
          return await this.listTickets(actor, values);
        case 'find_my_requests':
          return await this.findTickets(actor, values);
        case 'get_my_ticket':
          return await this.getTicket(actor, values);
        case 'read_conversation':
          return await this.readConversation(actor, values);
        case 'prepare_reply':
          if (!draftAllowed)
            throw new ToolInputError(
              'A draft was already prepared in this reply',
            );
          return await this.draftReply(actor, values);
        case 'look_in_older_chats':
          return await this.olderChats(actor, values, conversationId);
        case 'my_work':
          return await this.myWork(actor);
        case 'look_at_ticket':
          return await this.lookAtTicket(actor, values);
        case 'list_categories':
          return await this.listCategories(actor);
        case 'create_ticket':
          if (!draftAllowed)
            throw new ToolInputError(
              'A draft was already prepared in this reply',
            );
          return await this.draftTicket(actor, values, said);
      }
    } catch (error) {
      if (
        error instanceof ToolInputError ||
        error instanceof BadRequestException
      )
        return {
          name: tool,
          response: { error: error.message },
          display: refusedDisplay(tool),
        };
      if (error instanceof NotFoundException)
        return {
          name: tool,
          response: { error: NOT_FOUND },
          display: reads(tool)
            ? { kind: 'ticket', ticket: null }
            : refusedDisplay(tool),
        };
      throw error;
    }
  }

  private async searchArticles(actor: TicketAuthorizationUser, values: Args) {
    const query = text(values.query, 'query', ASSISTANT_LIMITS.queryChars);
    const { articles, mode } = await this.help.suggest(actor.id, query);
    const found = articles.slice(0, 5).map((article) => ({
      id: article.id,
      title: redactPublishedTitle(article.title, 200),
      excerpt: redact(article.excerpt ?? '', 400),
    }));
    const documents = await this.documentPassages(query, mode === 'HYBRID');
    const answer = () => ({
      articles: found,
      ...(found.length ? {} : { note: 'No published article matched.' }),
      ...(documents.length
        ? {
            companyDocuments: documents.map(({ title, section, excerpt }) => ({
              source: 'company document',
              title,
              section,
              excerpt,
            })),
          }
        : {}),
    });
    while (documents.length && !fits(answer(), ASSISTANT_LIMITS.searchBytes))
      documents.pop();
    const sources = new Map(documents.map(({ id, title }) => [id, title]));
    return {
      name: 'search_help_articles' as const,
      response: answer(),
      display: {
        kind: 'articles' as const,
        articles: found.map(({ id, title }) => ({ id, title })),
        ...(sources.size
          ? { documents: [...sources].map(([id, title]) => ({ id, title })) }
          : {}),
      },
    };
  }

  private async documentPassages(query: string, byMeaning: boolean) {
    try {
      const passages = await this.knowledge.searchForEveryone({
        query,
        vector: byMeaning ? await this.help.cachedVector(query) : null,
        minSimilarity: helpSearchMinSimilarity(),
        limit: ASSISTANT_LIMITS.documentPassages,
      });
      return passages.map((passage) => ({
        id: passage.documentId,
        title: redactPublishedTitle(passage.documentTitle, 200),
        section: redact(passage.sectionPath.join(' > '), 200),
        excerpt: redact(
          passage.text.replace(/\s+/g, ' ').trim(),
          ASSISTANT_LIMITS.passageChars,
        ),
      }));
    } catch (error) {
      this.logger.warn(
        `Company document search failed: ${
          error instanceof Error ? error.name : 'unknown error'
        }`,
      );
      return [];
    }
  }

  private async listTickets(actor: TicketAuthorizationUser, values: Args) {
    const active = flag(values.active, 'active');
    const list = (queue: 'requests' | 'watching') =>
      this.visibility.listVisible(actor, {
        queue,
        pageSize: ASSISTANT_LIMITS.listedTickets,
        sort: 'newest',
        ...(active === undefined ? {} : { active: active ? 'true' : 'false' }),
      });
    const [raised, followed] = await Promise.all([
      list('requests'),
      list('watching'),
    ]);
    const items = [
      ...raised.items.filter((item) => item.requesterId === actor.id),
      ...followed.items.filter((item) => item.requesterId !== actor.id),
    ]
      .sort((a, b) => +b.createdAt - +a.createdAt)
      .slice(0, ASSISTANT_LIMITS.listedTickets);
    const categories = await this.prisma.ticketCategory.findMany({
      where: { id: { in: [...new Set(items.map((item) => item.categoryId))] } },
      select: { id: true, name: true },
    });
    const categoryName = new Map(categories.map((c) => [c.id, c.name]));
    const tickets = items.map((item) => ({
      id: item.id,
      title: redact(item.title, 200),
      status: item.status,
      own: item.requesterId === actor.id,
      category: clean(categoryName.get(item.categoryId), 100),
      createdAt: item.createdAt,
      updatedAt: item.lastActivityAt,
      ...together(item.handledTogether),
    }));
    return {
      name: 'list_my_tickets' as const,
      response: {
        tickets: tickets.map(({ own, ...ticket }) => ({
          ...ticket,
          status: STATUS_NAMES[ticket.status],
          relation: own ? 'raised by the person' : 'followed',
        })),
        total: raised.total,
        followedTotal: followed.total,
      },
      display: {
        kind: 'tickets' as const,
        tickets: tickets.map(({ id, title, status, own }) => ({
          id,
          title,
          status,
          own,
        })),
      },
    };
  }

  private async findTickets(actor: TicketAuthorizationUser, values: Args) {
    const words = text(values.words, 'words', ASSISTANT_LIMITS.queryChars);
    const found = await this.visibility.searchOwnAndFollowed(
      actor,
      words,
      ASSISTANT_LIMITS.foundTickets,
    );
    const tickets = found.map((ticket) => ({
      id: ticket.id,
      title: redact(ticket.title, 200),
      status: ticket.status,
      own: ticket.requesterId === actor.id,
      description: redact(ticket.description.replace(/\s+/g, ' '), 200),
      category: redact(ticket.category.name, 100),
      createdAt: localTime(ticket.createdAt),
      ...together(ticket.handledTogether),
    }));
    return {
      name: 'find_my_requests' as const,
      response: {
        tickets: tickets.map(({ own, ...ticket }) => ({
          ...ticket,
          status: STATUS_NAMES[ticket.status],
          relation: own ? 'raised by the person' : 'followed',
        })),
        note:
          tickets.length > 1
            ? 'More than one matched. Ask which one is meant unless it is clear.'
            : tickets.length
              ? 'One request matched.'
              : 'Nothing matched. Try other words or list_my_tickets.',
      },
      display: {
        kind: 'tickets' as const,
        tickets: tickets.map(({ id, title, status, own }) => ({
          id,
          title,
          status,
          own,
        })),
      },
    };
  }

  private async getTicket(actor: TicketAuthorizationUser, values: Args) {
    const ticketId = id(values.ticketId, 'ticketId');
    const missing = {
      name: 'get_my_ticket' as const,
      response: { error: NOT_OWN },
      display: { kind: 'ticket' as const, ticket: null },
    };
    const readable = await this.prisma.ticket.findFirst({
      where: {
        AND: [{ id: ticketId }, this.visibility.ownOrFollowedWhere(actor)],
      },
      select: { id: true },
    });
    if (!readable) return missing;
    const detail = await this.visibility.findVisibleById(ticketId, actor);
    const own = detail.requesterId === actor.id;
    if (!own && !detail.watchers.some(({ user }) => user.id === actor.id))
      return missing;
    const ticket = {
      id: detail.id,
      title: redact(detail.title, 200),
      status: detail.status,
      category: clean(detail.category?.name, 100),
      description: redact(detail.description, 2000),
      createdAt: detail.createdAt,
      updatedAt: detail.lastActivityAt,
      resolvedAt: detail.resolvedAt,
      closedAt: detail.closedAt,
      resolutionSummary: clean(detail.currentCycle?.resolutionSummary, 1000),
      declineReason: clean(detail.currentCycle?.declineReason, 1000),
    };
    return {
      name: 'get_my_ticket' as const,
      response: {
        ticket: {
          ...ticket,
          status: STATUS_NAMES[ticket.status],
          relation: own ? 'raised by the person' : 'followed',
          ...together(detail.handledTogether),
        },
      },
      display: {
        kind: 'ticket' as const,
        ticket: {
          id: ticket.id,
          title: ticket.title,
          status: ticket.status,
          own,
        },
      },
    };
  }

  private async readConversation(actor: TicketAuthorizationUser, values: Args) {
    const ticketId = id(values.ticketId, 'ticketId');
    const detail = await this.visibility.findVisibleById(ticketId, actor);
    const [page, access] = await Promise.all([
      this.communication.read(ticketId, actor, 'messages', {
        limit: ASSISTANT_LIMITS.readMessages,
      }),
      this.communication.replyAccess(ticketId, actor),
    ]);
    const notice = detail.currentNotice;
    const said =
      notice?.text &&
      ({
        ...(notice.by ? { from: redact(notice.by.displayName, 100) } : {}),
        at: localTime(notice.since),
        text: redact(notice.text, ASSISTANT_LIMITS.readMessageChars),
      } as const);
    const approvalQuestions = detail.approvals
      .flatMap(({ questions }) => questions)
      .filter((question) => !question.answeredAt && !question.closedAt)
      .slice(0, 2)
      .map((question) => ({
        from: redact(question.askedBy?.displayName ?? '', 100),
        at: localTime(question.askedAt),
        text: redact(question.question, ASSISTANT_LIMITS.readMessageChars),
      }));
    const messages = page.records
      .filter((record) => record.content !== null)
      .reverse()
      .map((record) => {
        const files = record.attachments.filter(
          (file) => !file.deletedAt,
        ).length;
        return {
          from:
            record.authorId === actor.id
              ? 'you'
              : redact(record.author.displayName, 100),
          role:
            record.authorId ===
            (record.origin?.requester.id ?? detail.requesterId)
              ? 'requester'
              : 'support',
          ...(record.origin
            ? { fromMergedTicket: record.origin.ticketId }
            : {}),
          at: localTime(record.createdAt),
          text: redact(record.content ?? '', ASSISTANT_LIMITS.readMessageChars),
          ...(files ? { files } : {}),
        };
      });
    const own = detail.requesterId === actor.id;
    const title = redact(detail.title, 200);
    return {
      name: 'read_conversation' as const,
      response: fitting(messages, (kept) => ({
        now: localTime(new Date()),
        request: { id: ticketId, title, status: STATUS_NAMES[detail.status] },
        ...(said && notice.kind === 'BLOCKED' ? { blockedReason: said } : {}),
        ...(said && notice.kind === 'WAITING' ? { openQuestion: said } : {}),
        ...together(detail.handledTogether),
        ...(approvalQuestions.length
          ? { openApprovalQuestions: approvalQuestions }
          : {}),
        messages: kept,
        olderMessagesNotShown: Math.max(0, page.total - kept.length),
        personCanReply: access.refusal === null,
      })),
      display: {
        kind: 'ticket' as const,
        ticket: { id: ticketId, title, status: detail.status, own },
      },
    };
  }

  private async draftReply(actor: TicketAuthorizationUser, values: Args) {
    const ticketId = id(values.ticketId, 'ticketId');
    const reply = text(values.text, 'text', ASSISTANT_LIMITS.replyChars);
    const access = await this.communication.replyAccess(ticketId, actor);
    if (access.refusal !== null || access.cycleId === null)
      throw new ToolInputError(
        access.refusal ?? 'Nobody can write in this request.',
      );
    const draftId = randomUUID();
    return {
      name: 'prepare_reply' as const,
      response: {
        status: 'awaiting_user_confirmation',
        note: 'Not sent. The person edits and sends the reply in the app.',
      },
      display: { kind: 'draft' as const, draftId },
      draft: {
        kind: 'REPLY' as const,
        id: draftId,
        payload: {
          ticketId,
          title: access.title,
          text: reply,
          cycleId: access.cycleId,
        },
      },
    };
  }

  private async olderChats(
    actor: TicketAuthorizationUser,
    values: Args,
    conversationId: string,
  ) {
    const words =
      typeof values.words === 'string' && values.words.trim()
        ? text(values.words, 'words', ASSISTANT_LIMITS.queryChars)
        : undefined;
    const chats = await this.chats.older(actor, conversationId, words);
    return {
      name: 'look_in_older_chats' as const,
      response: fitting(chats, (kept) => ({
        now: localTime(new Date()),
        chats: kept.map(({ title, lastMessage, summary, drafts }) => ({
          title,
          lastMessage,
          summary: summary ?? 'No summary available.',
          drafts,
        })),
        note: chats.length
          ? 'A summary says how things were then. Open the request for its status now.'
          : words
            ? 'No older chat matched. Leave out the words to get the latest ones.'
            : 'There are no older chats.',
      })),
      display: { kind: 'chats' as const, chatIds: chats.map(({ id }) => id) },
    };
  }

  private async myWork(actor: TicketAuthorizationUser) {
    const work = await this.visibility.assignedWork(
      actor,
      ASSISTANT_LIMITS.listedWork,
    );
    const latest = await this.communication.latestMessages(
      [
        ...new Set([
          ...work.tickets.map(({ id }) => id),
          ...work.subtasks.map(({ ticket }) => ticket.id),
        ]),
      ],
      actor,
    );
    const newReply = (ticketId: number) => {
      const message = newest(
        latest.filter(
          (item) =>
            item.ticketId === ticketId &&
            item.fromRequester &&
            item.authorId !== actor.id,
        ),
      );
      return message
        ? {
            newReply: {
              ...mergedSource(message),
              by: redact(message.authorName, 100),
              at: localTime(message.createdAt),
            },
          }
        : {};
    };
    const mergedHere = (ticketId: number) => {
      const ids = work.merged
        .filter(({ mergedIntoId }) => mergedIntoId === ticketId)
        .map(({ id }) => id);
      return ids.length ? { mergedTickets: ids } : {};
    };
    const due = (at: Date | null | undefined) => (at ? localTime(at) : null);
    const rows = [
      ...work.tickets.map((ticket) => ({
        type: 'ticket',
        id: ticket.id,
        title: redact(ticket.title, 150),
        status: STATUS_NAMES[ticket.status],
        due: due(ticket.sla.dueAt),
        ...(ticket.helpingTeams?.length
          ? {
              helpingTeams: ticket.helpingTeams.map(({ name }) =>
                redact(name, 100),
              ),
            }
          : {}),
        ...mergedHere(ticket.id),
        ...newReply(ticket.id),
      })),
      ...work.followers.map((ticket) => ({
        type: 'merged ticket',
        id: ticket.id,
        title: redact(ticket.title, 150),
        status: `Merged into #${ticket.mergedIntoId}`,
      })),
      ...work.subtasks.map(({ title, status, ticket }) => ({
        type: 'subtask',
        title: redact(title, 150),
        status: SUBTASK_STATUS_NAMES[status],
        onTicket: { id: ticket.id, title: redact(ticket.title, 150) },
        due: due(ticket.currentDueAt),
        ...newReply(ticket.id),
      })),
    ].sort((a, b) => Number('newReply' in b) - Number('newReply' in a));
    const shown = new Map(
      [
        ...work.tickets.filter(({ id }) => 'newReply' in newReply(id)),
        ...work.tickets,
        ...work.followers,
        ...work.subtasks.map(({ ticket }) => ticket),
      ].map(({ id, title, status }) => [
        id,
        { id, title: redact(title, 200), status, own: false },
      ]),
    );
    return {
      name: 'my_work' as const,
      response: fitting(rows, (kept) => ({
        now: localTime(new Date()),
        assignedTickets: work.ticketTotal,
        assignedSubtasks: work.subtaskTotal,
        work: kept,
        notShown:
          work.ticketTotal +
          work.followers.length +
          work.subtaskTotal -
          kept.length,
      })),
      display: {
        kind: 'tickets' as const,
        tickets: [...shown.values()].slice(0, ASSISTANT_LIMITS.shownWork),
      },
    };
  }

  private async lookAtTicket(actor: TicketAuthorizationUser, values: Args) {
    const ticketId = id(values.ticketId, 'ticketId');
    const detail = await this.visibility.findVisibleById(ticketId, actor);
    const cycle = detail.currentCycle;
    const [subtasks, latest] = await Promise.all([
      cycle
        ? this.visibility.cycleSubtasks(ticketId, cycle.id, actor, {
            limit: ASSISTANT_LIMITS.lookedAtSubtasks,
          })
        : { items: [], hasMore: false },
      this.communication.latestMessages([ticketId], actor),
    ]);
    const name = (person: { displayName: string } | null) =>
      person ? redact(person.displayName, 100) : null;
    const title = redact(detail.title, 200);
    const dueAt = detail.sla.current.dueAt;
    return {
      name: 'look_at_ticket' as const,
      response: fitting(subtasks.items, (kept) => ({
        now: localTime(new Date()),
        ticket: {
          id: ticketId,
          title,
          status: STATUS_NAMES[detail.status],
          due: dueAt ? localTime(dueAt) : null,
          team: clean(detail.ownership.team?.name, 100),
          agent:
            detail.ownership.agent?.id === actor.id
              ? 'you'
              : name(detail.ownership.agent),
          managers: detail.ownership.managers.slice(0, 10).map(name),
          ...(detail.ownership.helpingTeams.length
            ? {
                helpingTeams: detail.ownership.helpingTeams.map((team) => ({
                  team: redact(team.name, 100),
                  managers: team.managers.slice(0, 10).map(name),
                })),
              }
            : {}),
          ...(detail.mergedInto
            ? {
                mergedInto: {
                  id: detail.mergedInto.id,
                  title: redact(detail.mergedInto.title, 150),
                  status: STATUS_NAMES[detail.mergedInto.status],
                },
              }
            : {}),
          ...(detail.mergedTickets?.length
            ? {
                mergedTickets: detail.mergedTickets
                  .slice(0, ASSISTANT_LIMITS.shownMerged)
                  .map((ticket) => ({
                    id: ticket.id,
                    title: redact(ticket.title, 100),
                    status: STATUS_NAMES[ticket.status],
                    requester: redact(ticket.requester.displayName, 100),
                  })),
                mergedTotal: detail.mergedTickets.length,
              }
            : {}),
          lastReply: lastReply(newest(latest), actor.id),
        },
        subtasks: kept.map((subtask) => ({
          title: redact(subtask.title, 150),
          status: SUBTASK_STATUS_NAMES[subtask.status],
          team: clean(subtask.assignedTeam?.name, 100),
          agent:
            subtask.assignedAgent?.id === actor.id
              ? 'you'
              : name(subtask.assignedAgent),
        })),
        moreSubtasks: subtasks.hasMore || kept.length < subtasks.items.length,
      })),
      display: {
        kind: 'ticket' as const,
        ticket: {
          id: ticketId,
          title,
          status: detail.status,
          own: detail.requesterId === actor.id,
        },
      },
    };
  }

  private async options(actor: TicketAuthorizationUser) {
    const where = { archivedAt: null };
    const select = { id: true, name: true } as const;
    const orderBy = { name: 'asc' } as const;
    const [categories, regions, departments, person] = await Promise.all([
      this.prisma.ticketCategory.findMany({
        where,
        select: {
          ...select,
          hint: true,
          formVersions: {
            orderBy: { version: 'desc' },
            take: 1,
            select: { id: true, fields: true },
          },
        },
        orderBy,
        take: 200,
      }),
      this.prisma.region.findMany({ where, select, orderBy, take: 200 }),
      this.prisma.department.findMany({ where, select, orderBy, take: 200 }),
      this.prisma.user.findUniqueOrThrow({
        where: { id: actor.id },
        select: { regionId: true, departmentId: true },
      }),
    ]);
    return { categories, regions, departments, person };
  }

  private async listCategories(actor: TicketAuthorizationUser) {
    const { categories, regions, departments, person } =
      await this.options(actor);
    const named = (items: { id: number; name: string }[]) =>
      items.map((item) => ({ id: item.id, name: redact(item.name, 100) }));
    const full = categories.map((category) => {
      const fields = category.formVersions[0]
        ? storedFields(category.formVersions[0].fields)
        : [];
      return {
        id: category.id,
        name: redact(category.name, 100),
        hint: clean(category.hint, 200),
        questions: fields.map((field) => ({
          key: field.key,
          label: redact(field.label, 120),
          type: field.type,
          required: field.required,
          ...(field.options ? { options: field.options } : {}),
        })),
      };
    });
    const result = {
      categories: full,
      regions: named(regions),
      departments: named(departments),
      defaultRegionId: person.regionId,
      defaultDepartmentId: person.departmentId,
    };
    const limit = ASSISTANT_LIMITS.categoriesBytes;
    const response = fits(result, limit)
      ? result
      : fits(
            {
              ...result,
              categories: full.map((c) => ({ ...c, hint: null })),
            },
            limit,
          )
        ? { ...result, categories: full.map((c) => ({ ...c, hint: null })) }
        : {
            ...result,
            categories: full.map(({ id, name }) => ({ id, name })),
            note: 'Too many categories to list their questions.',
          };
    return {
      name: 'list_categories' as const,
      response: fits(response, limit)
        ? response
        : { error: 'There are too many categories to list here.' },
      display: { kind: 'categories' as const },
    };
  }

  private async draftTicket(
    actor: TicketAuthorizationUser,
    values: Args,
    said: string,
  ) {
    const title = text(values.title, 'title', ASSISTANT_LIMITS.titleChars);
    const description = text(
      values.description,
      'description',
      ASSISTANT_LIMITS.descriptionChars,
    );
    const categoryId = id(values.categoryId, 'categoryId');
    const category = await this.prisma.ticketCategory.findFirst({
      where: { id: categoryId, archivedAt: null },
      select: { id: true, name: true },
    });
    if (!category)
      throw new ToolInputError(
        'Unknown category: use an id from list_categories',
      );
    const form = await currentForm(this.prisma, categoryId);
    if (
      !form &&
      values.formAnswers &&
      Object.keys(args(values.formAnswers)).length
    )
      throw new ToolInputError('This category has no questions');
    const formAnswers = form
      ? validateAnswers(
          form.fields,
          withoutGuesses(args(values.formAnswers ?? {})),
          { allowMissing: true },
        )
      : {};
    const unanswered = (form?.fields ?? [])
      .filter(({ key, required }) => required && !formAnswers[key])
      .map(({ label }) => redact(label, 120));
    const open = (form?.fields ?? [])
      .filter(
        ({ key, required }) => !required && formAnswers[key] === undefined,
      )
      .map(({ label }) => redact(label, 120));
    const person = await this.prisma.user.findUniqueOrThrow({
      where: { id: actor.id },
      select: { regionId: true, departmentId: true },
    });
    const pickRegions = person.regionId === null;
    const pickDepartments = person.departmentId === null;
    const regions =
      person.regionId === null
        ? { all: false, ids: [] as number[] }
        : await this.scope(
            'region',
            flag(values.allRegions, 'allRegions'),
            ids(values.affectedRegionIds, 'affectedRegionIds'),
            person.regionId,
            said,
          );
    const departments =
      person.departmentId === null
        ? { all: false, ids: [] as number[] }
        : await this.scope(
            'department',
            flag(values.allDepartments, 'allDepartments'),
            ids(values.affectedDepartmentIds, 'affectedDepartmentIds'),
            person.departmentId,
            said,
          );
    const payload: DraftPayload = {
      title,
      description,
      categoryId,
      categoryName: category.name,
      formVersionId: form?.id ?? null,
      formAnswers,
      allRegions: regions.all,
      affectedRegionIds: regions.ids,
      allDepartments: departments.all,
      affectedDepartmentIds: departments.ids,
      ...(pickRegions ? { pickRegions } : {}),
      ...(pickDepartments ? { pickDepartments } : {}),
    };
    const unset = [
      ...(pickRegions ? ['regions'] : []),
      ...(pickDepartments ? ['departments'] : []),
    ];
    const draftId = randomUUID();
    return {
      name: 'create_ticket' as const,
      response: {
        status: 'awaiting_user_confirmation',
        note: 'Not created. The person reviews and confirms the draft in the app.',
        ...(unset.length
          ? {
              scope: `The person has no default ${unset.join(' or ')} and picks the affected ${unset.join(' and ')} on the draft card. Do not say they are set.`,
            }
          : {}),
        ...(unanswered.length
          ? {
              unanswered,
              unansweredNote:
                'The person fills these in on the draft card. Tell them which ones are open.',
            }
          : {}),
      },
      display: { kind: 'draft' as const, draftId },
      draft: { kind: 'REQUEST' as const, id: draftId, payload, open },
    };
  }

  private async scope(
    kind: 'region' | 'department',
    all: boolean | undefined,
    chosen: number[] | undefined,
    fallback: number,
    said: string,
  ) {
    if (all) {
      if (chosen?.length)
        throw new ToolInputError(
          `Give either all ${kind}s or a list of ${kind}s, not both`,
        );
      return { all: true, ids: [] as number[] };
    }
    const list = chosen?.length ? chosen : [fallback];
    const query = {
      where: { id: { in: list }, archivedAt: null },
      select: { id: true, name: true },
    };
    const found =
      kind === 'region'
        ? await this.prisma.region.findMany(query)
        : await this.prisma.department.findMany(query);
    if (found.length !== list.length)
      throw new ToolInputError(`Use ${kind} ids from list_categories`);
    const spoken = said.toLowerCase();
    const named = found.filter(
      ({ id, name }) => id === fallback || spoken.includes(name.toLowerCase()),
    );
    return {
      all: false,
      ids: named.length
        ? list.filter((id) => named.some((item) => item.id === id))
        : [fallback],
    };
  }
}
