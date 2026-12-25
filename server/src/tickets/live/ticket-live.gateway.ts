import { isId } from '../../common/input/ids';
import { randomUUID } from 'node:crypto';
import {
  ForbiddenException,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { DefaultEventsMap, Namespace, Socket } from 'socket.io';
import { UserRole } from '../../../generated/prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { securityConfig } from '../../security/security.config';
import {
  authenticateSocketToken,
  isSocketAuthFailure,
  socketIdentityValidator,
  type SocketIdentity,
} from '../../security/socket-identity';
import { TicketVisibilityService } from '../ticket-visibility.service';
import { isStaffRole } from '../ticket-access';
import {
  TICKET_PRESENCE_CHANNEL,
  encodePresence,
  type PresenceAnnouncement,
} from './ticket-live-signal';
import {
  TicketPresence,
  isEditableField,
  samePresence,
  type PresenceViewer,
} from './ticket-presence';

export const TICKETS_NAMESPACE = '/tickets';
export const TICKET_CHANGED_EVENT = 'ticket:changed';
export const TICKET_PRESENCE_EVENT = 'ticket:presence';
/** One tab watches one ticket; a little headroom for quick navigation. */
const MAX_TICKETS_PER_SOCKET = 5;
const TICK_MS = 1000;
const HEARTBEAT_MS = 15_000;
const MIN_TYPING_INTERVAL_MS = 500;
const MIN_EDITING_INTERVAL_MS = 150;

/** viewer: an employee reading it; reading/working: staff. */
type Access = 'none' | 'viewer' | 'reading' | 'working';
const isStaffAccess = (access: Access) =>
  access === 'reading' || access === 'working';
export type TicketPresencePayload = {
  ticketId: number;
  viewers: {
    id: number;
    displayName: string;
    typing: boolean;
    working: boolean;
    editing?: string;
  }[];
};

type SocketData = {
  identity?: SocketIdentity;
  lastTypingAt?: number;
  lastEditingAt?: number;
};
type LiveSocket = Socket<
  DefaultEventsMap,
  DefaultEventsMap,
  DefaultEventsMap,
  SocketData
>;
type LiveNamespace = Namespace<
  DefaultEventsMap,
  DefaultEventsMap,
  DefaultEventsMap,
  SocketData
>;

const room = (ticketId: number) => `ticket:${ticketId}`;

function ticketIdFrom(body: unknown) {
  const ticketId = (body as { ticketId?: unknown } | null)?.ticketId;
  return isId(ticketId) ? ticketId : null;
}

/**
 * Live ticket pages. A page joins its ticket's room after the server checks it
 * can read the ticket; every committed change then sends a content-free
 * "ticket:changed" so the page refetches through the normal REST checks.
 * Staff (agents, managers, administrators) see who else on the staff side
 * has it open, as working or viewing; only working staff can show typing.
 * Employees and watchers get updates but never presence.
 */
@WebSocketGateway({
  namespace: TICKETS_NAMESPACE,
  cors: { origin: securityConfig().origins, credentials: true },
})
export class TicketLiveGateway
  implements
    OnGatewayInit,
    OnGatewayConnection,
    OnGatewayDisconnect,
    OnModuleInit,
    OnModuleDestroy
{
  private readonly logger = new Logger(TicketLiveGateway.name);
  private readonly instanceId = randomUUID();
  private readonly presence = new TicketPresence();
  /** Last viewer list sent to this instance's sockets, per ticket. */
  private readonly sent = new Map<number, PresenceViewer[]>();
  /** Last local viewer list announced to other instances, per ticket. */
  private readonly announced = new Map<number, PresenceViewer[]>();
  private readonly checking = new Map<string, { again: boolean }>();
  private namespace?: LiveNamespace;
  private timer?: ReturnType<typeof setInterval>;
  private lastHeartbeat = 0;

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly visibility: TicketVisibilityService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  afterInit(namespace: LiveNamespace) {
    this.namespace = namespace;
    namespace.use((socket, next) => void this.authenticate(socket, next));
  }

  handleConnection(socket: LiveSocket) {
    if (!socket.data.identity) socket.disconnect(true);
  }

  handleDisconnect(socket: LiveSocket) {
    for (const ticketId of this.presence.leaveAll(socket.id))
      void this.refreshPresence(ticketId);
  }

  @SubscribeMessage('ticket:join')
  async join(
    @ConnectedSocket() socket: LiveSocket,
    @MessageBody() body: unknown,
  ) {
    const ticketId = ticketIdFrom(body);
    const identity = socket.data.identity;
    if (!ticketId || !identity) return { ok: false };
    if (
      !this.presence.isJoined(socket.id, ticketId) &&
      this.presence.joinedCount(socket.id) >= MAX_TICKETS_PER_SOCKET
    )
      return { ok: false };
    const access = await this.access(identity.userId, ticketId);
    if (access === 'none' || !socket.connected) return { ok: false };
    await socket.join(room(ticketId));
    this.presence.join(
      socket.id,
      ticketId,
      identity.userId,
      isStaffAccess(access),
      access === 'working',
    );
    this.sent.delete(ticketId);
    await this.refreshPresence(ticketId);
    return { ok: true, presence: isStaffAccess(access) };
  }

  @SubscribeMessage('ticket:leave')
  async leave(
    @ConnectedSocket() socket: LiveSocket,
    @MessageBody() body: unknown,
  ) {
    const ticketId = ticketIdFrom(body);
    if (!ticketId) return;
    await socket.leave(room(ticketId));
    this.presence.leave(socket.id, ticketId);
    await this.refreshPresence(ticketId);
  }

  @SubscribeMessage('ticket:typing')
  async typing(
    @ConnectedSocket() socket: LiveSocket,
    @MessageBody() body: unknown,
  ) {
    const ticketId = ticketIdFrom(body);
    if (!ticketId || !this.presence.isWorking(socket.id, ticketId)) return;
    const typing = (body as { typing?: unknown }).typing === true;
    const now = Date.now();
    if (
      typing &&
      now - (socket.data.lastTypingAt ?? 0) < MIN_TYPING_INTERVAL_MS
    )
      return;
    socket.data.lastTypingAt = typing ? now : 0;
    this.presence.setTyping(socket.id, ticketId, typing, now);
    await this.refreshPresence(ticketId);
  }

  @SubscribeMessage('ticket:editing')
  async editing(
    @ConnectedSocket() socket: LiveSocket,
    @MessageBody() body: unknown,
  ) {
    const ticketId = ticketIdFrom(body);
    if (!ticketId || !this.presence.isWorking(socket.id, ticketId)) return;
    const sent = (body as { field?: unknown }).field;
    const field = isEditableField(sent) ? sent : null;
    const now = Date.now();
    if (
      field &&
      now - (socket.data.lastEditingAt ?? 0) < MIN_EDITING_INTERVAL_MS
    )
      return;
    socket.data.lastEditingAt = field ? now : 0;
    this.presence.setEditing(socket.id, ticketId, field, now);
    await this.refreshPresence(ticketId);
  }

  /** A committed change to a ticket: re-check viewers, then tell them. */
  async ticketChanged(ticketId: number, staffOnly = false) {
    if (!this.socketsIn(ticketId).length) return;
    const key = `${ticketId}:${staffOnly}`;
    const pending = this.checking.get(key);
    if (pending) {
      pending.again = true;
      return;
    }
    const state = { again: false };
    this.checking.set(key, state);
    try {
      do {
        state.again = false;
        await this.deliverChange(ticketId, staffOnly);
      } while (state.again);
    } catch {
      this.logger.error('Ticket change delivery failed');
    } finally {
      this.checking.delete(key);
    }
  }

  /** The listener reconnected: anything may have changed meanwhile. */
  async resync() {
    for (const ticketId of this.joinedTickets())
      await this.ticketChanged(ticketId);
    this.announced.clear();
    for (const ticketId of this.joinedTickets())
      await this.refreshPresence(ticketId);
  }

  remotePresence(announcement: PresenceAnnouncement) {
    if (announcement.instanceId === this.instanceId) return;
    this.presence.applyRemote(
      announcement.instanceId,
      announcement.ticketId,
      announcement.viewers,
      Date.now(),
    );
    void this.refreshPresence(announcement.ticketId);
  }

  private async deliverChange(ticketId: number, staffOnly: boolean) {
    const sockets = this.socketsIn(ticketId);
    if (!sockets.length) return;
    const valid = await socketIdentityValidator(
      this.prisma,
      sockets.map((socket) => socket.data.identity!),
    );
    const accessByUser = new Map<number, Access>();
    for (const socket of sockets) {
      const identity = socket.data.identity!;
      if (!valid(identity)) {
        socket.disconnect(true);
        continue;
      }
      let access = accessByUser.get(identity.userId);
      if (!access) {
        access = await this.access(identity.userId, ticketId);
        accessByUser.set(identity.userId, access);
      }
      if (staffOnly && access === 'viewer') continue;
      // A viewer who lost access still gets this signal; their refetch is
      // refused, which is how the page learns it should stop showing it.
      socket.emit(TICKET_CHANGED_EVENT, { ticketId });
      if (access === 'none') {
        await socket.leave(room(ticketId));
        this.presence.leave(socket.id, ticketId);
      } else
        this.presence.setStaff(
          socket.id,
          ticketId,
          isStaffAccess(access),
          access === 'working',
        );
    }
    await this.refreshPresence(ticketId);
  }

  private async access(userId: number, ticketId: number): Promise<Access> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true },
    });
    if (!user) return 'none';
    try {
      const readable = await this.prisma.ticket.findFirst({
        where: { AND: [{ id: ticketId }, this.visibility.readWhere(user)] },
        select: { id: true },
      });
      if (!readable) return 'none';
      if (!isStaffRole(user.role)) return 'viewer';
      // Administrators only ever read.
      if (user.role !== UserRole.AGENT && user.role !== UserRole.MANAGER)
        return 'reading';
      const working = await this.prisma.ticket.findFirst({
        where: {
          AND: [{ id: ticketId }, this.visibility.actWhere(user)],
        },
        select: { id: true },
      });
      return working ? 'working' : 'reading';
    } catch (error) {
      if (error instanceof ForbiddenException) return 'none';
      throw error;
    }
  }

  private async tick() {
    const now = Date.now();
    this.presence.expire(now);
    const heartbeat = now - this.lastHeartbeat >= HEARTBEAT_MS;
    if (heartbeat) {
      this.lastHeartbeat = now;
      this.announced.clear();
    }
    const ids = new Set([...this.presence.tickets(), ...this.sent.keys()]);
    for (const ticketId of ids) await this.refreshPresence(ticketId);
  }

  /**
   * Announces this instance's viewers when they changed (or on heartbeat) and
   * sends the merged list to local staff sockets when that changed.
   */
  private async refreshPresence(ticketId: number) {
    const now = Date.now();
    const local = this.presence.localViewers(ticketId, now);
    const announced = this.announced.get(ticketId);
    if (!announced || !samePresence(announced, local)) {
      if (local.length || announced?.length) {
        this.announced.set(ticketId, local);
        await this.announce(ticketId, local);
      }
      if (!local.length) this.announced.delete(ticketId);
    }
    const viewers = this.presence.viewers(ticketId, now);
    const previous = this.sent.get(ticketId);
    const staffSockets = this.socketsIn(ticketId).filter((socket) =>
      this.presence.isStaff(socket.id, ticketId),
    );
    if (!staffSockets.length) {
      this.sent.delete(ticketId);
      return;
    }
    if (previous && samePresence(previous, viewers)) return;
    this.sent.set(ticketId, viewers);
    try {
      const users = viewers.length
        ? await this.prisma.user.findMany({
            where: { id: { in: viewers.map((viewer) => viewer.userId) } },
            select: { id: true, displayName: true },
          })
        : [];
      const names = new Map(users.map((user) => [user.id, user.displayName]));
      const payload: TicketPresencePayload = {
        ticketId,
        viewers: viewers.flatMap(({ userId, typing, working, editing }) =>
          names.has(userId)
            ? [
                {
                  id: userId,
                  displayName: names.get(userId)!,
                  typing,
                  working,
                  ...(editing ? { editing } : {}),
                },
              ]
            : [],
        ),
      };
      for (const socket of staffSockets)
        socket.emit(TICKET_PRESENCE_EVENT, payload);
    } catch {
      this.sent.delete(ticketId);
      this.logger.error('Ticket presence delivery failed');
    }
  }

  private async announce(ticketId: number, viewers: PresenceViewer[]) {
    const payload = encodePresence({
      instanceId: this.instanceId,
      ticketId,
      viewers,
    });
    try {
      await this.prisma
        .$executeRaw`SELECT pg_notify(${TICKET_PRESENCE_CHANNEL}, ${payload})`;
    } catch {
      this.announced.delete(ticketId);
      this.logger.warn('Ticket presence announcement failed');
    }
  }

  private socketsIn(ticketId: number): LiveSocket[] {
    const ids = this.namespace?.adapter.rooms.get(room(ticketId));
    if (!ids) return [];
    return [...ids].flatMap((id) => {
      const socket = this.namespace?.sockets.get(id);
      return socket?.data.identity ? [socket] : [];
    });
  }

  private joinedTickets() {
    const ids: number[] = [];
    for (const name of this.namespace?.adapter.rooms.keys() ?? []) {
      const match = /^ticket:(\d+)$/.exec(name);
      if (match) ids.push(Number(match[1]));
    }
    return ids;
  }

  private async authenticate(
    socket: LiveSocket,
    next: (error?: Error) => void,
  ) {
    try {
      socket.data.identity = await authenticateSocketToken(
        this.jwt,
        this.prisma,
        socket.handshake.auth?.token,
      );
      next();
    } catch (error) {
      if (isSocketAuthFailure(error)) {
        next(new Error('Unauthorized'));
        return;
      }
      this.logger.error('Ticket socket authentication failed');
      next(new Error('Authentication unavailable'));
    }
  }
}
