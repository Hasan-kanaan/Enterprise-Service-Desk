import type { MailContent } from '../auth/mail.provider';
import { escapeHtml } from '../auth/security-email.templates';

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}

/** The short status email after a successful backup. Never the file itself. */
export function backupSucceededEmail(input: {
  finishedAt: Date;
  sizeBytes: number;
  objectName: string;
  appUrl: string;
}): { subject: string; content: MailContent } {
  const link = `${input.appUrl}/admin/system-health`;
  const lines = [
    `Finished: ${input.finishedAt.toISOString().replace('T', ' ').slice(0, 16)} UTC`,
    `Size: ${formatBytes(input.sizeBytes)} (encrypted)`,
    `Stored as: ${input.objectName}`,
  ];
  const text = [
    'Kino Service Desk',
    'The database backup finished successfully.',
    lines.join('\n'),
    `System health:\n${link}`,
    'You receive this email because you are the super admin. Backup status emails are always sent.',
  ].join('\n\n');
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Database backup succeeded</title></head>
<body style="margin:0;padding:24px;background-color:#f1f5f7;color:#17212b;font-family:Arial,Helvetica,sans-serif;">
<div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #d7e0e6;border-radius:12px;padding:24px;">
<p style="margin:0 0 16px;color:#155e75;font-size:18px;font-weight:bold;">Kino Service Desk</p>
<p style="margin:0 0 16px;font-size:16px;">The database backup finished successfully.</p>
<ul style="margin:0 0 16px;padding-left:20px;font-size:14px;line-height:1.6;">${lines.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>
<p style="margin:0 0 16px;"><a href="${escapeHtml(link)}" style="color:#155e75;">Open System health</a></p>
<p style="margin:0;font-size:12px;color:#566575;">You receive this email because you are the super admin. Backup status emails are always sent.</p>
</div></body></html>`;
  return { subject: 'Database backup succeeded', content: { text, html } };
}
