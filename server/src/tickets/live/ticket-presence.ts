/** How long one "typing" signal counts; clients repeat it while typing. */
export const TYPING_WINDOW_MS = 5000;
/** Another instance's snapshot is dropped if not repeated within this time. */
export const REMOTE_PRESENCE_TTL_MS = 40_000;

/** working: they act on the ticket; otherwise they are only viewing it. */
export type PresenceViewer = {
  userId: number;
  typing: boolean;
  working: boolean;
};

type LocalEntry = {
  userId: number;
  staff: boolean;
  working: boolean;
  typingUntil: number;
};
type RemoteSnapshot = { viewers: PresenceViewer[]; expiresAt: number };

function merge(lists: PresenceViewer[][]): PresenceViewer[] {
  const byUser = new Map<number, { typing: boolean; working: boolean }>();
  for (const list of lists)
    for (const { userId, typing, working } of list) {
      const seen = byUser.get(userId);
      byUser.set(userId, {
        typing: (seen?.typing ?? false) || typing,
        working: (seen?.working ?? false) || working,
      });
    }
  return [...byUser]
    .map(([userId, flags]) => ({ userId, ...flags }))
    .sort((a, b) => a.userId - b.userId);
}

export function samePresence(a: PresenceViewer[], b: PresenceViewer[]) {
  return (
    a.length === b.length &&
    a.every(
      (viewer, i) =>
        viewer.userId === b[i].userId &&
        viewer.typing === b[i].typing &&
        viewer.working === b[i].working,
    )
  );
}

/**
 * Who on the support side is viewing or typing on each ticket. Sockets on this
 * instance are tracked directly; other instances report their own viewers as
 * snapshots that expire unless repeated, so a crashed instance's viewers fade.
 * Only staff entries count: employees and watchers are never shown. Staff
 * who only read the ticket show as viewing; only working staff can type.
 */
export class TicketPresence {
  private readonly local = new Map<string, Map<number, LocalEntry>>();
  private readonly remote = new Map<number, Map<string, RemoteSnapshot>>();

  join(
    socketId: string,
    ticketId: number,
    userId: number,
    staff: boolean,
    working = staff,
  ) {
    const tickets = this.local.get(socketId) ?? new Map<number, LocalEntry>();
    const existing = tickets.get(ticketId);
    tickets.set(ticketId, {
      userId,
      staff,
      working: staff && working,
      typingUntil: working ? (existing?.typingUntil ?? 0) : 0,
    });
    this.local.set(socketId, tickets);
  }

  joinedCount(socketId: string) {
    return this.local.get(socketId)?.size ?? 0;
  }

  isJoined(socketId: string, ticketId: number) {
    return !!this.local.get(socketId)?.has(ticketId);
  }

  setStaff(
    socketId: string,
    ticketId: number,
    staff: boolean,
    working = staff,
  ) {
    const entry = this.local.get(socketId)?.get(ticketId);
    if (!entry) return;
    entry.staff = staff;
    entry.working = staff && working;
    if (!entry.working) entry.typingUntil = 0;
  }

  isStaff(socketId: string, ticketId: number) {
    return !!this.local.get(socketId)?.get(ticketId)?.staff;
  }

  isWorking(socketId: string, ticketId: number) {
    return !!this.local.get(socketId)?.get(ticketId)?.working;
  }

  setTyping(socketId: string, ticketId: number, typing: boolean, now: number) {
    const entry = this.local.get(socketId)?.get(ticketId);
    if (!entry?.working) return;
    entry.typingUntil = typing ? now + TYPING_WINDOW_MS : 0;
  }

  leave(socketId: string, ticketId: number) {
    const tickets = this.local.get(socketId);
    tickets?.delete(ticketId);
    if (tickets && !tickets.size) this.local.delete(socketId);
  }

  /** Removes a socket everywhere; returns the tickets it was on. */
  leaveAll(socketId: string) {
    const ticketIds = [...(this.local.get(socketId)?.keys() ?? [])];
    this.local.delete(socketId);
    return ticketIds;
  }

  /** This instance's staff viewers of a ticket. */
  localViewers(ticketId: number, now: number): PresenceViewer[] {
    const lists: PresenceViewer[][] = [];
    for (const tickets of this.local.values()) {
      const entry = tickets.get(ticketId);
      if (entry?.staff)
        lists.push([
          {
            userId: entry.userId,
            typing: entry.typingUntil > now,
            working: entry.working,
          },
        ]);
    }
    return merge(lists);
  }

  applyRemote(
    instanceId: string,
    ticketId: number,
    viewers: PresenceViewer[],
    now: number,
  ) {
    const snapshots =
      this.remote.get(ticketId) ?? new Map<string, RemoteSnapshot>();
    if (viewers.length)
      snapshots.set(instanceId, {
        viewers,
        expiresAt: now + REMOTE_PRESENCE_TTL_MS,
      });
    else snapshots.delete(instanceId);
    if (snapshots.size) this.remote.set(ticketId, snapshots);
    else this.remote.delete(ticketId);
  }

  /** Everyone on the support side viewing a ticket, across all instances. */
  viewers(ticketId: number, now: number): PresenceViewer[] {
    const remote = [...(this.remote.get(ticketId)?.values() ?? [])]
      .filter((snapshot) => snapshot.expiresAt > now)
      .map((snapshot) => snapshot.viewers);
    return merge([this.localViewers(ticketId, now), ...remote]);
  }

  /** Drops expired remote snapshots. */
  expire(now: number) {
    for (const [ticketId, snapshots] of this.remote) {
      for (const [instanceId, snapshot] of snapshots)
        if (snapshot.expiresAt <= now) snapshots.delete(instanceId);
      if (!snapshots.size) this.remote.delete(ticketId);
    }
  }

  /** Tickets with any local or remote presence. */
  tickets() {
    const ids = new Set<number>(this.remote.keys());
    for (const tickets of this.local.values())
      for (const ticketId of tickets.keys()) ids.add(ticketId);
    return [...ids];
  }
}
