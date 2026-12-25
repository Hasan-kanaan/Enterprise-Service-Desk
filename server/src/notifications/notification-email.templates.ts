import {
  DeclineCategory,
  NotificationType,
  UserRole,
} from '../../generated/prisma/client';
import { ALWAYS_EMAILED_TYPES } from './notification-events';
import type { MailContent } from '../auth/mail.provider';
import { escapeHtml } from '../auth/security-email.templates';

type EmailNotification = {
  type: NotificationType;
  ticketId: number | null;
  subtaskId: number | null;
  actorName: string | null;
  /** Hours until automatic closing, for closing warnings. */
  closesInHours?: number | null;
  /** Sent because the recipient follows the ticket. */
  watching?: boolean;
  /** Why support declined, for TICKET_DECLINED emails. Fixed labels only. */
  declineCategory?: DeclineCategory | null;
  /** Who declined, for TICKET_DECLINED wording. */
  declineSource?: 'SUPPORT' | 'APPROVER' | null;
  subjectName?: string | null;
  selfAdded?: boolean;
  /** For DATA_EXPORT_REQUESTED: what was exported, when and why. */
  dataExport?: {
    createdAt: Date;
    format: string;
    ticketCount: number | null;
    reason: string | null;
    filters: string[];
  } | null;
};

/** Notifications for approvers: they open the approval page, not the ticket. */
export const APPROVER_TYPES: readonly NotificationType[] = [
  'APPROVAL_REQUESTED',
  'APPROVAL_REMINDER',
  'APPROVAL_ESCALATED',
  'APPROVAL_WITHDRAWN',
  'APPROVAL_DECIDED',
  'APPROVED_TICKET_DECLINED',
  'APPROVAL_ADMIN_ACTED',
  'APPROVAL_ANSWERED',
];

export const DECLINE_CATEGORY_LABELS: Record<DeclineCategory, string> = {
  OUT_OF_SCOPE: 'Out of scope',
  NOT_SUPPORTED: 'Not supported',
  AGAINST_POLICY: 'Against policy',
  OTHER: 'Other',
};

function declinedAs(n: EmailNotification) {
  return n.declineCategory
    ? ` (${DECLINE_CATEGORY_LABELS[n.declineCategory]})`
    : '';
}

/** Types that link the requester to their request page. */
export const REQUESTER_TICKET_TYPES: readonly NotificationType[] = [
  'SUPPORT_MESSAGE',
  'WAITING_FOR_EMPLOYEE',
  'RESOLVED',
  'AUTO_CLOSE_WARNING',
  'WAITING_REMINDER',
  'CLOSED_NO_RESPONSE',
  'WAITING_CLOSE_WARNING',
  'CLOSED_AUTOMATICALLY',
  'WATCHER_ADDED',
  'REQUEST_WATCHER_ADDED',
  'TICKET_MERGED',
  'TICKET_UNMERGED',
  'TICKET_DECLINED',
  'APPROVAL_GRANTED',
  'APPROVAL_STILL_WAITING',
  'APPROVAL_ADMIN_APPROVED',
  'APPROVAL_ADMIN_SKIPPED',
  'APPROVAL_QUESTION',
  'APPROVAL_QUESTION_REMINDER',
];

export const ARTICLE_TYPES: readonly NotificationType[] = [
  'ARTICLE_REQUESTED',
  'ARTICLE_READY',
  'ARTICLE_SENT_BACK',
];

/** Wording for someone following a ticket they did not request. */
function watchingSummary(n: EmailNotification) {
  const ticket = `ticket #${n.ticketId}`;
  const actor = n.actorName;
  switch (n.type) {
    case 'WATCHER_ADDED':
      return actor
        ? `${actor} added you as a follower on ${ticket}. You'll get its updates.`
        : `You were added as a follower on ${ticket}. You'll get its updates.`;
    case 'SUPPORT_MESSAGE':
      return actor
        ? `${actor} from support replied on ${ticket}, which you follow.`
        : `Support replied on ${ticket}, which you follow.`;
    case 'WAITING_FOR_EMPLOYEE':
      return `Support is waiting for the requester's reply on ${ticket}, which you follow.`;
    case 'RESOLVED':
      return `${ticket[0].toUpperCase()}${ticket.slice(1)}, which you follow, was resolved.`;
    case 'REOPENED':
      return `${ticket[0].toUpperCase()}${ticket.slice(1)}, which you follow, was reopened.`;
    case 'REQUESTER_CANCELLED':
      return `Ticket #${n.ticketId}, which you follow, was cancelled by the requester.`;
    case 'REQUESTER_CLOSED':
      return `Ticket #${n.ticketId}, which you follow, was closed by the requester.`;
    case 'CLOSED_NO_RESPONSE':
      return `${ticket[0].toUpperCase()}${ticket.slice(1)}, which you follow, was closed because the requester didn't reply.`;
    case 'TICKET_MERGED':
      return `Support now handles ${ticket}, which you follow, together with another request.`;
    case 'TICKET_UNMERGED':
      return `${ticket[0].toUpperCase()}${ticket.slice(1)}, which you follow, is handled on its own again.`;
    case 'TICKET_DECLINED':
      return n.declineSource === 'APPROVER'
        ? `${ticket[0].toUpperCase()}${ticket.slice(1)}, which you follow, was declined at approval. Open it to read why.`
        : `Support declined ${ticket}, which you follow${declinedAs(n)}. Open it to read why.`;
    case 'APPROVAL_GRANTED':
      return `${ticket[0].toUpperCase()}${ticket.slice(1)}, which you follow, was approved and passed to support.`;
    default:
      return `There is an update on ${ticket}, which you follow.`;
  }
}

/** Mirrors the in-app wording; never includes message or ticket content. */
export function notificationSummary(n: EmailNotification) {
  if (n.watching || n.type === 'WATCHER_ADDED') return watchingSummary(n);
  const ticket = `ticket #${n.ticketId}`;
  const actor = n.actorName;
  switch (n.type) {
    case 'PRIMARY_AGENT_ASSIGNED':
      return actor
        ? `${actor} assigned you ${ticket}.`
        : `You were assigned ${ticket}.`;
    case 'SUBTASK_ASSIGNED':
      return actor
        ? `${actor} assigned you a subtask on ${ticket}.`
        : `You were assigned a subtask on ${ticket}.`;
    case 'PRIMARY_AGENT_UNASSIGNED':
      return `Ticket #${n.ticketId} is no longer assigned to you${actor ? `. ${actor} changed the assignment.` : '.'}`;
    case 'SUBTASK_UNASSIGNED':
      return `A subtask on ${ticket} is no longer assigned to you${actor ? `. ${actor} changed the assignment.` : '.'}`;
    case 'TICKET_REACHED_TEAM':
      return `Ticket #${n.ticketId} is now with your team.`;
    case 'SUBTASK_REACHED_TEAM':
      return `A subtask on ${ticket} is now with your team. It has no agent yet.`;
    case 'REQUESTER_CANCELLED':
      return actor
        ? `${actor} cancelled ${ticket}.`
        : `Ticket #${n.ticketId} was cancelled.`;
    case 'REQUESTER_CLOSED':
      return actor
        ? `${actor} closed ${ticket}.`
        : `Ticket #${n.ticketId} was closed.`;
    case 'REQUESTER_MESSAGE':
      return actor
        ? `${actor} replied on ${ticket}.`
        : `The requester replied on ${ticket}.`;
    case 'SUPPORT_MESSAGE':
      return actor
        ? `${actor} from support replied on ${ticket}.`
        : `Support replied on ${ticket}.`;
    case 'WAITING_FOR_EMPLOYEE':
      return `Ticket #${n.ticketId} is waiting for your response.`;
    case 'RESOLVED':
      return actor
        ? `${actor} resolved ticket #${n.ticketId}. How did it go? Rate your experience.`
        : `Ticket #${n.ticketId} was resolved. How did it go? Rate your experience.`;
    case 'REOPENED':
      return actor
        ? `${actor} reopened ticket #${n.ticketId}.`
        : `Ticket #${n.ticketId} was reopened.`;
    case 'AUTO_CLOSE_WARNING':
      return n.closesInHours
        ? `Ticket #${n.ticketId} will close automatically in about ${n.closesInHours} ${n.closesInHours === 1 ? 'hour' : 'hours'}. Reopen it if the issue isn't fixed.`
        : `Ticket #${n.ticketId} will close automatically soon. Reopen it if the issue isn't fixed.`;
    case 'WAITING_REMINDER':
      return `Reminder: ticket #${n.ticketId} is still waiting for your response. If we don't hear back, it will close automatically.`;
    case 'CLOSED_NO_RESPONSE':
      return `Ticket #${n.ticketId} was closed because we didn't hear back. If you still need help, open it and reopen it with a reason.`;
    case 'WAITING_CLOSE_WARNING':
      return n.closesInHours
        ? `Support is waiting for your reply on ticket #${n.ticketId}. Without one, it will close automatically in about ${n.closesInHours} ${n.closesInHours === 1 ? 'hour' : 'hours'}.`
        : `Support is waiting for your reply on ticket #${n.ticketId}. Without one, it will close automatically soon.`;
    case 'CLOSED_AUTOMATICALLY':
      return `Ticket #${n.ticketId} was resolved and has now closed automatically. If the problem is still there, open it and reopen it with a reason.`;
    case 'TICKET_MERGED':
      return `Support now handles ticket #${n.ticketId} together with another request. Updates still come on ticket #${n.ticketId}.`;
    case 'TICKET_UNMERGED':
      return `Ticket #${n.ticketId} is handled on its own again.`;
    case 'TICKET_DECLINED':
      return n.declineSource === 'APPROVER'
        ? `Ticket #${n.ticketId} was declined at approval. Open the ticket to read why. If you still need help, you can raise a new request.`
        : `Support declined ticket #${n.ticketId}${declinedAs(n)}. Open the ticket to read why. If you still need help, you can raise a new request.`;
    case 'APPROVAL_REQUESTED':
      return actor
        ? `${actor} asked for your approval on ${ticket}.`
        : `${ticket[0].toUpperCase()}${ticket.slice(1)} needs your approval.`;
    case 'APPROVAL_REMINDER':
      return `Reminder: ${ticket} is still waiting for your approval.`;
    case 'APPROVAL_ESCALATED':
      return `${ticket[0].toUpperCase()}${ticket.slice(1)} has waited too long for approval and was passed to you.`;
    case 'APPROVAL_GRANTED':
      return actor
        ? `${actor} approved ${ticket}. It is now with support.`
        : `${ticket[0].toUpperCase()}${ticket.slice(1)} was approved. It is now with support.`;
    case 'APPROVAL_STILL_WAITING':
      return `${ticket[0].toUpperCase()}${ticket.slice(1)} is still waiting for approval and there is nobody else to ask. Contact your line manager, or cancel it.`;
    case 'APPROVAL_WITHDRAWN':
      return actor
        ? `${actor} cancelled ${ticket}, so it no longer needs your approval.`
        : `${ticket[0].toUpperCase()}${ticket.slice(1)} was cancelled and no longer needs your approval.`;
    case 'APPROVAL_DECIDED':
      return `${ticket[0].toUpperCase()}${ticket.slice(1)} no longer needs your decision: another approver decided it.`;
    case 'APPROVED_TICKET_DECLINED':
      return `Support declined ${ticket}, which you approved.`;
    case 'APPROVAL_ADMIN_APPROVED':
      return `An administrator${actor ? `, ${actor},` : ''} approved ${ticket} on behalf of the approver. It is now with support.`;
    case 'APPROVAL_ADMIN_SKIPPED':
      return `An administrator${actor ? `, ${actor},` : ''} skipped approval for ${ticket}. It is now with support.`;
    case 'APPROVAL_QUESTION':
      return actor
        ? `${actor} has a question about ${ticket} before approving it. Open the request to answer.`
        : `Your approver has a question about ${ticket}. Open the request to answer.`;
    case 'APPROVAL_QUESTION_REMINDER':
      return `Reminder: your approver is waiting for your answer on ${ticket}.`;
    case 'APPROVAL_ANSWERED':
      return actor
        ? `${actor} answered a question on ${ticket}. It is waiting for your decision.`
        : `The requester answered a question on ${ticket}.`;
    case 'APPROVAL_ADMIN_ACTED':
      return `An administrator${actor ? `, ${actor},` : ''} acted on the approval for ${ticket}. Open it to see what changed.`;
    case 'LOW_RATING':
      return actor
        ? `${actor} gave ${ticket} a low rating. It may need a follow-up.`
        : `${ticket[0].toUpperCase()}${ticket.slice(1)} got a low rating. It may need a follow-up.`;
    case 'REQUEST_WATCHER_ADDED': {
      const added = n.subjectName ?? 'someone';
      const happened = n.selfAdded
        ? `${actor ?? 'Someone from support'} now follows ${ticket}.`
        : `${actor ?? 'Support'} added ${added} as a follower on ${ticket}.`;
      return `${happened} They can read the whole ticket. You can remove them on the request page.`;
    }
    case 'SLA_BREACHED':
      return `Ticket #${n.ticketId} missed its response target. Check in with whoever is working on it.`;
    case 'ARTICLE_REQUESTED':
      return actor
        ? `${actor} asked you to write a help article from ${ticket}.`
        : `You were asked to write a help article from ${ticket}.`;
    case 'ARTICLE_NOT_USEFUL':
      return `${actor ?? 'The person you asked'} said a help article from ${ticket} isn't useful. Open the ticket to read why.`;
    case 'ARTICLE_NEEDS_PERSON':
      return `The help article from ${ticket} needs another person. Open the ticket to choose someone.`;
    case 'ARTICLE_READY':
      return `The help article from ${ticket} is ready for your review.`;
    case 'ARTICLE_SENT_BACK':
      return `${actor ?? 'A manager'} sent back your help article from ${ticket}. Open it to read what should change.`;
    case 'ARTICLE_REJECTED':
      return `${actor ?? 'A manager'} rejected your help article from ${ticket}. Open the ticket to read why.`;
    case 'BACKUP_FAILED':
      return 'The database backup failed. Open System health to see why and back up again.';
    case 'DATA_EXPORT_REQUESTED': {
      const count = n.dataExport?.ticketCount;
      const what =
        count === null || count === undefined
          ? 'tickets'
          : `${count.toLocaleString('en-US')} ${count === 1 ? 'ticket' : 'tickets'}`;
      return `${actor ?? 'Someone'} exported ${what} as ${n.dataExport?.format ?? 'a file'}.`;
    }
    default:
      return 'You have a new service desk update.';
  }
}

/** When, what and why, for an export alert; empty for every other type. */
export function exportDetails(n: EmailNotification): string[] {
  if (n.type !== 'DATA_EXPORT_REQUESTED' || !n.dataExport) return [];
  const e = n.dataExport;
  return [
    `When: ${e.createdAt.toISOString().replace('T', ' ').slice(0, 16)} UTC`,
    `Format: ${e.format}`,
    `Tickets: ${e.ticketCount ?? 'unknown'}`,
    `Filters: ${e.filters.join('; ')}`,
    `Reason: ${e.reason ?? 'none given'}`,
  ];
}

/** Same routing as the web client's notification links. */
export function notificationPath(n: EmailNotification, role: UserRole) {
  if (n.type === 'BACKUP_FAILED') return '/admin/system-health';
  if (n.type === 'DATA_EXPORT_REQUESTED') return '/admin/data-protection';
  if (n.ticketId && ARTICLE_TYPES.includes(n.type))
    return `/help/from-ticket/${n.ticketId}`;
  if (n.ticketId && APPROVER_TYPES.includes(n.type))
    return `/approvals/${n.ticketId}`;
  if (
    n.ticketId &&
    (n.watching ||
      REQUESTER_TICKET_TYPES.includes(n.type) ||
      role === UserRole.ADMIN ||
      role === UserRole.SUPER_ADMIN)
  )
    return `/tickets/${n.ticketId}`;
  if (n.subtaskId && role !== UserRole.EMPLOYEE)
    return `/work/subtasks/${n.subtaskId}`;
  return n.ticketId ? `/tickets/${n.ticketId}` : '/notifications';
}

export function notificationEmail(
  n: EmailNotification,
  role: UserRole,
  urls: { app: string; api: string | null; unsubscribeToken: string },
): {
  subject: string;
  content: MailContent;
  headers: Record<string, string>;
} {
  const appUrl = urls.app;
  const summary = notificationSummary(n);
  const link = `${appUrl}${notificationPath(n, role)}`;
  const settings = `${appUrl}/profile#notification-settings`;
  const token = encodeURIComponent(urls.unsubscribeToken);
  const unsubscribe = `${appUrl}/unsubscribe#token=${token}`;
  // A decision about the recipient's own request is always sent: no opt-out.
  const always = ALWAYS_EMAILED_TYPES.includes(n.type);
  const headers: Record<string, string> = always
    ? {}
    : urls.api
      ? {
          'List-Unsubscribe': `<${urls.api}/notifications/unsubscribe?token=${token}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        }
      : { 'List-Unsubscribe': `<${unsubscribe}>` };
  const reason =
    n.type === 'BACKUP_FAILED'
      ? 'You received this email because you are the super admin. Backup alerts are always sent.'
      : n.type === 'DATA_EXPORT_REQUESTED'
        ? 'You received this email because you are the super admin. Export alerts are always sent.'
        : always
          ? 'You received this email because it is a decision about a ticket you raised or follow. These emails are always sent.'
          : 'You received this email because email notifications are on for this kind of update.';
  const footerLinks = always
    ? `<a href="${escapeHtml(settings)}" style="color:#155e75;">All email settings</a>`
    : `<a href="${escapeHtml(unsubscribe)}" style="color:#155e75;">Unsubscribe</a> · <a href="${escapeHtml(settings)}" style="color:#155e75;">All email settings</a>`;
  const label = n.ticketId
    ? ARTICLE_TYPES.includes(n.type)
      ? 'Open article'
      : 'Open ticket'
    : n.type === 'BACKUP_FAILED'
      ? 'Open System health'
      : n.type === 'DATA_EXPORT_REQUESTED'
        ? 'Open Data protection'
        : 'View notifications';
  const details = exportDetails(n);
  const text = [
    'Kino Service Desk',
    summary,
    ...(details.length ? [details.join('\n')] : []),
    `${label}:\n${link}`,
    reason,
    ...(always ? [] : [`Unsubscribe from these emails:\n${unsubscribe}`]),
    `All email settings:\n${settings}`,
  ].join('\n\n');
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(summary)}</title></head>
<body style="margin:0;padding:0;background-color:#f1f5f7;color:#17212b;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f1f5f7;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;background-color:#ffffff;border:1px solid #d7e0e6;border-radius:12px;">
<tr><td style="padding:24px;border-bottom:1px solid #d7e0e6;color:#155e75;font-size:18px;font-weight:bold;">Kino Service Desk</td></tr>
<tr><td style="padding:28px 24px;font-size:16px;line-height:1.6;">
<p style="margin:0 0 24px;font-size:18px;">${escapeHtml(summary)}</p>${details.length ? `<p style="margin:0 0 24px;font-size:15px;">${details.map(escapeHtml).join('<br>')}</p>` : ''}
<table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td bgcolor="#155e75" style="border-radius:6px;text-align:center;"><a href="${escapeHtml(link)}" style="display:inline-block;padding:14px 24px;border:1px solid #155e75;border-radius:6px;color:#ffffff;font-size:16px;font-weight:bold;text-decoration:none;">${escapeHtml(label)}</a></td></tr></table>
<p style="margin:24px 0 0;font-size:13px;color:#566575;word-break:break-all;overflow-wrap:anywhere;"><a href="${escapeHtml(link)}" style="color:#155e75;">${escapeHtml(link)}</a></p>
</td></tr>
<tr><td style="padding:20px 24px;background-color:#f8fafb;border-top:1px solid #d7e0e6;font-size:12px;line-height:1.6;color:#566575;">${escapeHtml(reason)}<br>${footerLinks}<br>Kino Service Desk · Notifications</td></tr>
</table></td></tr></table>
</body></html>`;
  return {
    subject: (n.type === 'TICKET_DECLINED'
      ? summary.replace(/\. Open .*$/, '')
      : summary
    ).replace(/\.$/, ''),
    content: { text, html },
    headers,
  };
}
