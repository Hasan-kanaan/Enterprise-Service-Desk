import { NotificationType, UserRole } from '../../generated/prisma/client';
import type { MailContent } from '../auth/mail.provider';
import { escapeHtml } from '../auth/security-email.templates';

type EmailNotification = {
  type: NotificationType;
  ticketId: number | null;
  subtaskId: number | null;
  actorName: string | null;
};

/** Mirrors the in-app wording; never includes message or ticket content. */
export function notificationSummary(n: EmailNotification) {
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
        ? `${actor} resolved ticket #${n.ticketId}.`
        : `Ticket #${n.ticketId} was resolved.`;
    case 'REOPENED':
      return actor
        ? `${actor} reopened ticket #${n.ticketId}.`
        : `Ticket #${n.ticketId} was reopened.`;
    case 'MANAGER_TRANSFERRED':
      return actor
        ? `${actor} transferred responsibility for ${ticket} to you.`
        : `Responsibility for ${ticket} was transferred to you.`;
    default:
      return 'You have a new service desk update.';
  }
}

/** Same routing as the web client's notification links. */
export function notificationPath(n: EmailNotification, role: UserRole) {
  if (
    n.ticketId &&
    (['SUPPORT_MESSAGE', 'WAITING_FOR_EMPLOYEE', 'RESOLVED'].includes(n.type) ||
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
  appUrl: string,
): { subject: string; content: MailContent } {
  const summary = notificationSummary(n);
  const link = `${appUrl}${notificationPath(n, role)}`;
  const settings = `${appUrl}/profile#notification-settings`;
  const label = n.ticketId ? 'Open ticket' : 'View notifications';
  const text = [
    'Kino Service Desk',
    summary,
    `${label}:\n${link}`,
    `You received this email because email notifications are on for this kind of update. Change your email settings:\n${settings}`,
  ].join('\n\n');
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(summary)}</title></head>
<body style="margin:0;padding:0;background-color:#f1f5f7;color:#17212b;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f1f5f7;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;background-color:#ffffff;border:1px solid #d7e0e6;border-radius:12px;">
<tr><td style="padding:24px;border-bottom:1px solid #d7e0e6;color:#155e75;font-size:18px;font-weight:bold;">Kino Service Desk</td></tr>
<tr><td style="padding:28px 24px;font-size:16px;line-height:1.6;">
<p style="margin:0 0 24px;font-size:18px;">${escapeHtml(summary)}</p>
<table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td bgcolor="#155e75" style="border-radius:6px;text-align:center;"><a href="${escapeHtml(link)}" style="display:inline-block;padding:14px 24px;border:1px solid #155e75;border-radius:6px;color:#ffffff;font-size:16px;font-weight:bold;text-decoration:none;">${escapeHtml(label)}</a></td></tr></table>
<p style="margin:24px 0 0;font-size:13px;color:#566575;word-break:break-all;overflow-wrap:anywhere;"><a href="${escapeHtml(link)}" style="color:#155e75;">${escapeHtml(link)}</a></p>
</td></tr>
<tr><td style="padding:20px 24px;background-color:#f8fafb;border-top:1px solid #d7e0e6;font-size:12px;line-height:1.6;color:#566575;">You received this email because email notifications are on for this kind of update. <a href="${escapeHtml(settings)}" style="color:#155e75;">Change your email settings</a>.<br>Kino Service Desk · Notifications</td></tr>
</table></td></tr></table>
</body></html>`;
  return { subject: summary.replace(/\.$/, ''), content: { text, html } };
}
