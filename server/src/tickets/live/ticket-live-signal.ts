import { isEditableField, type PresenceViewer } from './ticket-presence';

/** Sent by the "TicketLiveSignal" trigger with the ticket id as payload. */
export const TICKET_CHANGED_CHANNEL = 'ticket_changed';
/** Instances share their staff viewers of a ticket on this channel. */
export const TICKET_PRESENCE_CHANNEL = 'ticket_presence';
export const MAX_PRESENCE_VIEWERS = 50;
const MAX_PRESENCE_EDITORS = 20;

export type PresenceAnnouncement = {
  instanceId: string;
  ticketId: number;
  viewers: PresenceViewer[];
};

const positiveId = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) > 0;

export function parseTicketChange(payload: string | undefined) {
  const match = /^(\d{1,10})(:staff)?$/.exec(payload ?? '');
  const ticketId = Number(match?.[1]);
  return positiveId(ticketId)
    ? { ticketId, staffOnly: match?.[2] !== undefined }
    : null;
}

export function encodePresence(announcement: PresenceAnnouncement) {
  const editors = announcement.viewers
    .slice(0, MAX_PRESENCE_VIEWERS)
    .filter(({ editing }) => editing)
    .slice(0, MAX_PRESENCE_EDITORS)
    .map(({ userId, editing }) => [userId, editing]);
  return JSON.stringify({
    i: announcement.instanceId,
    t: announcement.ticketId,
    v: announcement.viewers
      .slice(0, MAX_PRESENCE_VIEWERS)
      .map(({ userId, typing, working }) => [
        userId,
        typing ? 1 : 0,
        working ? 1 : 0,
      ]),
    ...(editors.length ? { e: editors } : {}),
  });
}

export function parsePresence(
  payload: string | undefined,
): PresenceAnnouncement | null {
  if (!payload || payload.length > 4000) return null;
  try {
    const value: unknown = JSON.parse(payload);
    if (typeof value !== 'object' || value === null) return null;
    const { i, t, v, e } = value as Record<string, unknown>;
    if (
      typeof i !== 'string' ||
      !i ||
      i.length > 64 ||
      !positiveId(t) ||
      !Array.isArray(v) ||
      v.length > MAX_PRESENCE_VIEWERS
    )
      return null;
    const viewers: PresenceViewer[] = [];
    for (const item of v) {
      // Two-element entries come from instances older than read-only
      // viewers, where everyone listed was working.
      if (
        !Array.isArray(item) ||
        (item.length !== 2 && item.length !== 3) ||
        !positiveId(item[0]) ||
        (item[1] !== 0 && item[1] !== 1) ||
        (item.length === 3 && item[2] !== 0 && item[2] !== 1)
      )
        return null;
      viewers.push({
        userId: item[0],
        typing: item[1] === 1,
        working: item.length === 2 || item[2] === 1,
      });
    }
    if (Array.isArray(e))
      for (const item of e.slice(0, MAX_PRESENCE_EDITORS)) {
        if (!Array.isArray(item)) continue;
        const [userId, field] = item as unknown[];
        const viewer = viewers.find((known) => known.userId === userId);
        if (viewer && isEditableField(field)) viewer.editing = field;
      }
    return { instanceId: i, ticketId: t, viewers };
  } catch {
    return null;
  }
}
