/**
 * Emergency recovery when the super admin can't sign in (left the company,
 * lost both authenticator and recovery codes). Terminal only: there is no
 * API route for this.
 *
 *   pnpm superadmin:recover --email <new super admin's email>
 *
 * Shows the current and the new super admin and asks for the email again.
 * Then, in one transaction: the current super admin becomes an admin, the
 * account given becomes the super admin, its two-step sign-in is reset (set
 * up again at next sign-in), both accounts are signed out everywhere, and an
 * audit entry marked as a server recovery is written. A one-time code for that
 * setup is printed. Run again for the current super admin to replace the code.
 */
import { createInterface } from 'node:readline/promises';
import { Logger } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { recordAudit } from '../audit/audit';
import { PrismaService } from '../prisma/prisma.service';
import { serializable } from '../prisma/transactions';
import { SmtpMailProvider, type MailProvider } from './mail.provider';
import { mfaKey } from './mfa/mfa-crypto';
import { clearMfa } from './mfa/mfa-requirement';
import {
  newServerSetupCode,
  SERVER_SETUP_CODE_TTL_MS,
  storeSetupCode,
} from './mfa/mfa-setup-code';
import { swapSuperAdmin } from './ownership';
import {
  ownershipNoticeEmail,
  type OwnershipNotice,
} from './security-email.templates';

type Output = (line: string) => void;
type Person = {
  id: number;
  displayName: string;
  email: string;
  role: string;
};

/** Roles recovery may promote: neither holds team or ticket duties. */
const RECOVERABLE_ROLES = ['ADMIN', 'EMPLOYEE'];

export function parseRecoverArgs(argv: string[]) {
  if (argv.length !== 2 || argv[0] !== '--email' || !argv[1]?.includes('@'))
    throw new Error('Usage: superadmin:recover --email <address>');
  return { email: argv[1].trim() };
}

const describe = (person: Person) =>
  `${person.displayName} <${person.email}> (${person.role})`;

export async function recoverSuperAdmin({
  prisma,
  email,
  confirm,
  out,
  mail,
  superAdminScope,
}: {
  prisma: PrismaService;
  email: string;
  confirm: (question: string) => Promise<string>;
  out: Output;
  mail?: MailProvider;
  /** Tests only: look for the current super admin among these accounts. */
  superAdminScope?: number[];
}) {
  const select = {
    id: true,
    displayName: true,
    email: true,
    role: true,
    status: true,
    activatedAt: true,
  } as const;
  const target = await prisma.user.findFirst({
    where: { email: { equals: email, mode: 'insensitive' } },
    select,
  });
  if (!target) throw new Error(`No account has the email ${email}`);
  if (target.status !== 'ACTIVE' || !target.activatedAt)
    throw new Error(`${describe(target)} is not an active account`);
  const key = mfaKey();
  if (target.role === 'SUPER_ADMIN')
    return reissueSetupCode({ prisma, target, confirm, out, key, mail });
  if (!RECOVERABLE_ROLES.includes(target.role))
    throw new Error(
      `${describe(target)} is a ${target.role.toLowerCase()}. Pick an admin or employee account, or have an admin change their role to employee first.`,
    );
  const current = await prisma.user.findMany({
    where: {
      role: 'SUPER_ADMIN',
      ...(superAdminScope ? { id: { in: superAdminScope } } : {}),
    },
    select,
  });
  if (current.length > 1)
    throw new Error(
      `There are ${current.length} super admin accounts; fix this in the database first`,
    );
  const from = current[0] ?? null;

  out(`Current super admin: ${from ? describe(from) : 'none'}`);
  out(`New super admin:     ${describe(target)}`);
  out(
    `${from ? `${from.displayName} becomes an admin. ` : ''}${target.displayName}'s two-step sign-in is reset, and both accounts are signed out everywhere.`,
  );
  const typed = await confirm(
    "Type the new super admin's email again to confirm: ",
  );
  if (typed.trim().toLowerCase() !== target.email.toLowerCase()) {
    out('The emails did not match. Nothing was changed.');
    return { changed: false as const };
  }

  const setupCode = newServerSetupCode();
  await serializable(prisma, async (db) => {
    await swapSuperAdmin(db, {
      fromId: from?.id ?? null,
      toId: target.id,
      resetTargetMfa: true,
    });
    await db.user.update({
      where: { id: target.id },
      data: { lockedAt: null },
    });
    await storeSetupCode(db, key, target.id, 'RECOVERY', setupCode);
    await recordAudit(db, {
      action: 'account.ownership_recovered',
      entityType: 'User',
      entityId: target.id,
      entityLabel: target.displayName,
      actor: null,
      details: {
        source: 'server recovery',
        from: from?.displayName ?? null,
        fromId: from?.id ?? null,
        to: target.displayName,
        toId: target.id,
        previousRole: target.role,
        mfaReset: true,
      },
    });
  });
  out(`${target.displayName} is now the super admin.`);
  printSetupCode(out, setupCode);

  const send = (to: string, notice: OwnershipNotice) =>
    sendNotice(mail, out, to, notice);
  await notifyRecoveryRun(prisma, mail, out, target);
  await send(target.email, {
    kind: 'recovered-received',
    other: from?.displayName ?? null,
  });
  if (from)
    await send(from.email, {
      kind: 'recovered-removed',
      other: target.displayName,
    });
  return { changed: true as const, fromId: from?.id ?? null, toId: target.id };
}

async function sendNotice(
  mail: MailProvider | undefined,
  out: Output,
  to: string,
  notice: OwnershipNotice,
) {
  if (!mail) return false;
  try {
    const { subject, text, html } = ownershipNoticeEmail(notice);
    await mail.sendNotification(to, subject, { text, html });
    return true;
  } catch {
    out(`Could not email ${to}.`);
    return false;
  }
}

async function notifyRecoveryRun(
  prisma: PrismaService,
  mail: MailProvider | undefined,
  out: Output,
  target: Person,
) {
  const delivered = await sendNotice(mail, out, target.email, {
    kind: 'recovery-run',
  });
  await recordAudit(prisma, {
    action: 'mfa.recovery_notice_sent',
    entityType: 'User',
    entityId: target.id,
    entityLabel: target.displayName,
    actor: null,
    details: { source: 'server recovery', delivered },
  });
}

function printSetupCode(out: Output, code: string) {
  out(
    `One-time code for setting up two-step sign-in, instead of the email code (works once, expires in ${SERVER_SETUP_CODE_TTL_MS / 60_000} minutes): ${code}`,
  );
}

async function reissueSetupCode({
  prisma,
  target,
  confirm,
  out,
  key,
  mail,
}: {
  prisma: PrismaService;
  target: Person;
  confirm: (question: string) => Promise<string>;
  out: Output;
  key: ReturnType<typeof mfaKey>;
  mail?: MailProvider;
}) {
  out(`${describe(target)} is already the super admin.`);
  out(
    `Their two-step sign-in is reset, they are signed out everywhere, and a new one-time setup code replaces any earlier one.`,
  );
  const typed = await confirm(
    "Type the super admin's email again to confirm: ",
  );
  if (typed.trim().toLowerCase() !== target.email.toLowerCase()) {
    out('The emails did not match. Nothing was changed.');
    return { changed: false as const };
  }
  const setupCode = newServerSetupCode();
  const now = new Date();
  await serializable(prisma, async (db) => {
    await db.$queryRaw`SELECT id FROM "User" WHERE id = ${target.id} FOR UPDATE`;
    const current = await db.user.findUnique({
      where: { id: target.id },
      select: { role: true },
    });
    if (current?.role !== 'SUPER_ADMIN')
      throw new Error('That account is no longer the super admin');
    await clearMfa(db, target.id);
    await db.user.update({
      where: { id: target.id },
      data: { sessionVersion: { increment: 1 }, lockedAt: null },
    });
    await db.refreshToken.updateMany({
      where: { userId: target.id, revokedAt: null },
      data: { revokedAt: now },
    });
    await db.userSession.updateMany({
      where: { userId: target.id, revokedAt: null },
      data: { revokedAt: now },
    });
    await storeSetupCode(db, key, target.id, 'RECOVERY', setupCode, now);
    await recordAudit(db, {
      action: 'mfa.server_setup_code_issued',
      entityType: 'User',
      entityId: target.id,
      entityLabel: target.displayName,
      actor: null,
      details: { source: 'server recovery', mfaReset: true },
    });
  });
  printSetupCode(out, setupCode);
  await notifyRecoveryRun(prisma, mail, out, target);
  return { changed: true as const, fromId: target.id, toId: target.id };
}

async function main() {
  Logger.overrideLogger(['error', 'warn']);
  const { email } = parseRecoverArgs(process.argv.slice(2));
  const prisma = new PrismaService();
  const terminal = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  let mail: MailProvider | undefined;
  try {
    mail = new SmtpMailProvider();
  } catch {
    console.log('Mail is not configured; nobody will be emailed.');
  }
  try {
    await recoverSuperAdmin({
      prisma,
      email,
      confirm: (question) => terminal.question(question),
      out: (line) => console.log(line),
      mail,
    });
  } finally {
    terminal.close();
    await prisma.$disconnect().catch(() => {});
  }
}

if (require.main === module)
  main().catch((error: unknown) => {
    console.error(
      error instanceof Prisma.PrismaClientKnownRequestError
        ? 'The database refused the change; nothing was changed.'
        : error instanceof Error
          ? error.message
          : String(error),
    );
    process.exitCode = 1;
  });
