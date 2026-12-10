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
 * audit entry marked as a server recovery is written.
 */
import { createInterface } from 'node:readline/promises';
import { Logger } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { recordAudit } from '../audit/audit';
import { PrismaService } from '../prisma/prisma.service';
import { serializable } from '../prisma/transactions';
import { SmtpMailProvider, type MailProvider } from './mail.provider';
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
  /** Asks the question and returns what was typed. */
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
  if (target.role === 'SUPER_ADMIN')
    throw new Error(`${describe(target)} is already the super admin`);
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

  await serializable(prisma, async (db) => {
    await swapSuperAdmin(db, {
      fromId: from?.id ?? null,
      toId: target.id,
      resetTargetMfa: true,
    });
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

  const send = async (to: string, notice: OwnershipNotice) => {
    if (!mail) return;
    try {
      const { subject, text, html } = ownershipNoticeEmail(notice);
      await mail.sendNotification(to, subject, { text, html });
    } catch {
      out(`Could not email ${to}.`);
    }
  };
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
