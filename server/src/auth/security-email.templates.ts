type SecurityEmailContent = {
  heading: string;
  introduction: string;
  guidance: string;
  reason: string;
  action?: { label: string; link: string; expiry: string };
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

function securityEmail(content: SecurityEmailContent) {
  const { heading, introduction, guidance, reason, action } = content;
  if (action) {
    let url: URL;
    try {
      url = new URL(action.link);
    } catch {
      throw new Error('Invalid account email URL');
    }
    if (
      !['https:', 'http:'].includes(url.protocol) ||
      url.username ||
      url.password
    )
      throw new Error('Invalid account email URL');
  }
  const text = [
    'Kino Service Desk',
    heading,
    introduction,
    ...(action ? [action.expiry, `${action.label}:\n${action.link}`] : []),
    guidance,
    reason,
  ].join('\n\n');
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(heading)}</title></head>
<body style="margin:0;padding:0;background-color:#f1f5f7;color:#17212b;font-family:Arial,Helvetica,sans-serif;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f1f5f7;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;background-color:#ffffff;border:1px solid #d7e0e6;border-radius:12px;">
<tr><td style="padding:24px;border-bottom:1px solid #d7e0e6;color:#155e75;font-size:18px;font-weight:bold;">Kino Service Desk</td></tr>
<tr><td style="padding:28px 24px;font-size:16px;line-height:1.6;">
<h1 style="margin:0 0 16px;font-size:26px;line-height:1.25;color:#17212b;">${escapeHtml(heading)}</h1>
<p style="margin:0 0 20px;">${escapeHtml(introduction)}</p>
${
  action
    ? `<p style="margin:0 0 20px;color:#566575;">${escapeHtml(action.expiry)}</p>
<table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td bgcolor="#155e75" style="border-radius:6px;text-align:center;"><a href="${escapeHtml(action.link)}" style="display:inline-block;padding:14px 24px;border:1px solid #155e75;border-radius:6px;color:#ffffff;font-size:16px;font-weight:bold;text-decoration:none;">${escapeHtml(action.label)}</a></td></tr></table>
<p style="margin:24px 0 8px;font-size:13px;color:#566575;">If the button does not work, copy and paste this link into your browser:</p>
<p style="margin:0 0 24px;font-size:13px;word-break:break-all;overflow-wrap:anywhere;"><a href="${escapeHtml(action.link)}" style="color:#155e75;text-decoration:underline;word-break:break-all;">${escapeHtml(action.link)}</a></p>`
    : ''
}
<p style="margin:0;padding-top:20px;border-top:1px solid #d7e0e6;">${escapeHtml(guidance)}</p>
</td></tr>
<tr><td style="padding:20px 24px;background-color:#f8fafb;border-top:1px solid #d7e0e6;font-size:12px;line-height:1.6;color:#566575;">${escapeHtml(reason)}<br>Kino Service Desk · Account security</td></tr>
</table></td></tr></table>
</body></html>`;
  return { text, html };
}

export function accountActivationEmail(link: string) {
  return securityEmail({
    heading: 'Activate your account',
    introduction:
      'A Kino Service Desk account has been created for this email address. Verify your address and choose your own password to get started.',
    action: {
      label: 'Activate account',
      link,
      expiry: 'This single-use activation link expires in 24 hours.',
    },
    guidance:
      'If you did not expect this account, ignore this email or contact company IT/security.',
    reason:
      'You received this email because a Kino Service Desk account was created for this address.',
  });
}

export function passwordResetEmail(link: string) {
  return securityEmail({
    heading: 'Reset your password',
    introduction:
      'A password reset was requested for your Kino Service Desk account. Use the link below to choose a new password.',
    action: {
      label: 'Reset password',
      link,
      expiry: 'This single-use reset link expires in 30 minutes.',
    },
    guidance:
      'If you did not request this reset, you may ignore this email. Your password has not been changed by this request.',
    reason:
      'You received this email because a password reset was requested for your Kino Service Desk account.',
  });
}

export function passwordChangedEmail() {
  return securityEmail({
    heading: 'Your password was changed',
    introduction:
      'Your Kino Service Desk password was changed. If you made this change, no further action is required.',
    guidance:
      'If you did not make this change, contact company IT/security immediately.',
    reason:
      'You received this security notice because the password for your Kino Service Desk account was changed.',
  });
}

export function accountLockedEmail() {
  return securityEmail({
    heading: 'Your account is locked',
    introduction:
      'Someone typed too many wrong passwords for your Kino Service Desk account, so it is locked. Nobody got in with those attempts. Browsers where you are signed in, or signed in before, keep working.',
    guidance:
      'To unlock it, open the sign-in page, choose "Forgot password?" and set a new password. An administrator can also unlock it. If this was not you, tell company IT/security.',
    reason:
      'You received this security notice because your Kino Service Desk account was locked.',
  });
}

export function signInWarningEmail() {
  return securityEmail({
    heading: 'Someone may be trying to sign in to your account',
    introduction:
      'There were several failed attempts to sign in to your Kino Service Desk account. Nobody got in with those attempts, and further attempts are slowed down. If this was you, no action is required.',
    guidance:
      'If this was not you, make sure your password is long and not used anywhere else, turn on two-step sign-in in your account settings, and tell company IT/security.',
    reason:
      'You received this security notice because of repeated failed sign-ins on your Kino Service Desk account. It is sent at most once a day.',
  });
}

export function mfaSetupCodeEmail(code: string, minutes: number) {
  return {
    subject: 'Your two-step sign-in setup code',
    ...securityEmail({
      heading: 'Confirm two-step sign-in setup',
      introduction: `Enter this code with the code from your authenticator app to finish setting up two-step sign-in: ${code}. It expires in ${minutes} minutes and works once.`,
      guidance:
        'If you did not start setting up two-step sign-in, do not share this code. Change your password and contact your administrator.',
      reason:
        'You received this email because someone signed in to your Kino Service Desk account and started setting up two-step sign-in.',
    }),
  };
}

export type MfaNotice =
  | { kind: 'enabled' }
  | { kind: 'replaced' }
  | { kind: 'disabled' }
  | { kind: 'recovery-codes' }
  | { kind: 'recovery-code-used'; left: number }
  | { kind: 'locked'; minutes: number }
  | { kind: 'reset'; by: string; reason: string }
  | { kind: 'required'; by: string }
  | { kind: 'not-required'; by: string };

const MFA_NOTICES: Record<
  MfaNotice['kind'],
  (notice: never) => { subject: string; heading: string; introduction: string }
> = {
  enabled: () => ({
    subject: 'Two-step sign-in turned on',
    heading: 'Two-step sign-in is on',
    introduction:
      'Two-step sign-in was turned on for your Kino Service Desk account. Signing in now needs your password and a code from your authenticator app. Keep your recovery codes somewhere safe.',
  }),
  replaced: () => ({
    subject: 'Authenticator app replaced',
    heading: 'Your authenticator app was replaced',
    introduction:
      'A new authenticator app was set up for two-step sign-in on your Kino Service Desk account. Codes from the previous app no longer work.',
  }),
  disabled: () => ({
    subject: 'Two-step sign-in turned off',
    heading: 'Two-step sign-in is off',
    introduction:
      'Two-step sign-in was turned off for your Kino Service Desk account. Signing in now needs only your password.',
  }),
  'recovery-codes': () => ({
    subject: 'New recovery codes created',
    heading: 'New recovery codes were created',
    introduction:
      'New two-step sign-in recovery codes were created for your Kino Service Desk account. The previous codes no longer work.',
  }),
  'recovery-code-used': (notice: { left: number }) => ({
    subject: 'A recovery code was used',
    heading: 'A recovery code was used to sign in',
    introduction: `A recovery code was used to sign in to your Kino Service Desk account. ${
      notice.left === 1
        ? '1 recovery code is left.'
        : `${notice.left} recovery codes are left.`
    } If you no longer have your authenticator app, set up a new one from your profile.`,
  }),
  locked: (notice: { minutes: number }) => ({
    subject: 'Two-step sign-in locked',
    heading: 'Two-step sign-in is locked',
    introduction: `Too many wrong two-step sign-in codes were entered for your Kino Service Desk account, so codes are refused for ${notice.minutes} minutes. Someone may know your password: if it was not you, change your password.`,
  }),
  required: (notice: { by: string }) => ({
    subject: 'Two-step sign-in is now required',
    heading: 'Two-step sign-in is now required for your account',
    introduction: `${notice.by} made two-step sign-in required for your Kino Service Desk account. If you have not set it up yet, you will be asked to set up an authenticator app before you can continue.`,
  }),
  'not-required': (notice: { by: string }) => ({
    subject: 'Two-step sign-in is no longer required',
    heading: 'Two-step sign-in is no longer required',
    introduction: `${notice.by} stopped requiring two-step sign-in for your Kino Service Desk account. If you set it up, it stays on until you turn it off from your profile.`,
  }),
  reset: (notice: { by: string; reason: string }) => ({
    subject: 'Two-step sign-in was reset',
    heading: 'Your two-step sign-in was reset',
    introduction: `${notice.by} reset two-step sign-in for your Kino Service Desk account and signed you out everywhere. Reason given: "${notice.reason}". The next time you sign in, set up an authenticator app again if your role requires it.`,
  }),
};

export function mfaNoticeEmail(notice: MfaNotice) {
  const { subject, heading, introduction } = MFA_NOTICES[notice.kind](
    notice as never,
  );
  return {
    subject,
    ...securityEmail({
      heading,
      introduction,
      guidance:
        notice.kind === 'enabled'
          ? "If this wasn't you, contact your administrator."
          : 'If you did not expect this, contact company IT/security immediately.',
      reason:
        'You received this security notice because two-step sign-in changed on your Kino Service Desk account.',
    }),
  };
}

export type OwnershipNotice =
  | { kind: 'received'; other: string }
  | { kind: 'handed-over'; other: string }
  | { kind: 'recovered-received'; other: string | null }
  | { kind: 'recovered-removed'; other: string }
  | { kind: 'recovery-run' };

const OWNERSHIP_NOTICES = {
  received: (n: { other: string }) => ({
    subject: 'You are now the super admin',
    heading: 'You are now the super admin',
    introduction: `${n.other} transferred ownership of Kino Service Desk to you. You are now its super admin and were signed out everywhere; sign in again to continue. ${n.other} is now an admin.`,
  }),
  'handed-over': (n: { other: string }) => ({
    subject: 'You transferred ownership',
    heading: 'You transferred ownership of the service desk',
    introduction: `You transferred ownership of Kino Service Desk to ${n.other}, who is now the super admin. Your account is now an admin, and your other sessions were signed out.`,
  }),
  'recovered-received': (n: { other: string | null }) => ({
    subject: 'You are now the super admin',
    heading: 'You were made the super admin',
    introduction: `Ownership of Kino Service Desk was recovered from the server and given to your account${n.other ? `, replacing ${n.other}` : ''}. You were signed out everywhere and your two-step sign-in was reset: sign in again and set up an authenticator app.`,
  }),
  'recovery-run': () => ({
    subject: 'The recovery command was run',
    heading: 'The recovery command was run on the server',
    introduction:
      "The recovery command was run on the server for your Kino Service Desk account. Your two-step sign-in was reset and you were signed out everywhere. A one-time setup code was printed on the server. If this wasn't you, check who has server access.",
  }),
  'recovered-removed': (n: { other: string }) => ({
    subject: 'You are no longer the super admin',
    heading: 'Ownership was recovered from the server',
    introduction: `Ownership of Kino Service Desk was given to ${n.other} from the server. Your account is now an admin and was signed out everywhere.`,
  }),
};

export function ownershipNoticeEmail(notice: OwnershipNotice) {
  const { subject, heading, introduction } = OWNERSHIP_NOTICES[notice.kind](
    notice as never,
  );
  return {
    subject,
    ...securityEmail({
      heading,
      introduction,
      guidance:
        'If you did not expect this, contact company IT/security immediately.',
      reason:
        'You received this security notice because the super admin of Kino Service Desk changed.',
    }),
  };
}
