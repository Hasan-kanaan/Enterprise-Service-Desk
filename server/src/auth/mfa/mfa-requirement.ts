import { Prisma, type UserRole } from '../../../generated/prisma/client';

/** Roles that always need two-step sign-in. */
export const MFA_ALWAYS_REQUIRED: readonly UserRole[] = [
  'SUPER_ADMIN',
  'ADMIN',
];
/** Roles an admin may require it for, per person or for the whole role. */
export const MFA_OPTIONAL_ROLES: readonly UserRole[] = [
  'MANAGER',
  'AGENT',
  'EMPLOYEE',
];

export type MfaRoleSettings = {
  mfaRequiredManagers: boolean;
  mfaRequiredAgents: boolean;
  mfaRequiredEmployees: boolean;
};

export const MFA_ROLE_SETTING = {
  MANAGER: 'mfaRequiredManagers',
  AGENT: 'mfaRequiredAgents',
  EMPLOYEE: 'mfaRequiredEmployees',
} as const satisfies Partial<Record<UserRole, keyof MfaRoleSettings>>;

const NO_ROLE_REQUIREMENT: MfaRoleSettings = {
  mfaRequiredManagers: false,
  mfaRequiredAgents: false,
  mfaRequiredEmployees: false,
};

/** Always for admins; otherwise when the role is ticked or the person is. */
export function mfaRequiredFor(
  user: { role: UserRole; mfaRequired?: boolean },
  settings: MfaRoleSettings = NO_ROLE_REQUIREMENT,
) {
  if (MFA_ALWAYS_REQUIRED.includes(user.role)) return true;
  const key = MFA_ROLE_SETTING[user.role as keyof typeof MFA_ROLE_SETTING];
  return !!user.mfaRequired || (!!key && settings[key]);
}

type Reader = Pick<Prisma.TransactionClient, 'systemSettings'>;

/** Read from the database, not the 30-second cache: it decides access. */
export async function mfaRoleSettings(db: Reader): Promise<MfaRoleSettings> {
  const row = await db.systemSettings.findUnique({
    where: { id: 1 },
    select: {
      mfaRequiredManagers: true,
      mfaRequiredAgents: true,
      mfaRequiredEmployees: true,
    },
  });
  return row ?? NO_ROLE_REQUIREMENT;
}

/**
 * Brings open sessions in line with a changed requirement: people now
 * required without an authenticator may only set one up (at once, not at
 * their next sign-in); people no longer required are let back in. Never
 * touches admins, whose sessions are decided at sign-in.
 */
export async function syncMfaSetupSessions(
  db: Pick<Prisma.TransactionClient, '$executeRaw'>,
  scope: { userId: number } | { roles: UserRole[] },
) {
  const roles = MFA_OPTIONAL_ROLES.filter((role) =>
    'roles' in scope ? scope.roles.includes(role) : true,
  );
  if (!roles.length) return 0;
  const userFilter =
    'userId' in scope ? Prisma.sql`AND u.id = ${scope.userId}` : Prisma.empty;
  return db.$executeRaw`
    UPDATE "UserSession" s
    SET "mfaSetupRequired" = need.required
    FROM (
      SELECT u.id,
        (u."mfaRequired"
          OR (u.role = 'MANAGER' AND COALESCE(st."mfaRequiredManagers", false))
          OR (u.role = 'AGENT' AND COALESCE(st."mfaRequiredAgents", false))
          OR (u.role = 'EMPLOYEE' AND COALESCE(st."mfaRequiredEmployees", false)))
        AND NOT EXISTS (
          SELECT 1 FROM "UserMfa" m
          WHERE m."userId" = u.id AND m."confirmedAt" IS NOT NULL
        ) AS required
      FROM "User" u
      LEFT JOIN "SystemSettings" st ON st.id = 1
      WHERE u.role::text IN (${Prisma.join(roles)}) ${userFilter}
    ) need
    WHERE s."userId" = need.id
      AND s."revokedAt" IS NULL
      AND s."mfaSetupRequired" IS DISTINCT FROM need.required`;
}

/** Removes someone's authenticator, recovery codes and sign-in challenges. */
export async function clearMfa(db: Prisma.TransactionClient, userId: number) {
  await db.mfaRecoveryCode.deleteMany({ where: { userId } });
  await db.mfaLoginChallenge.deleteMany({ where: { userId } });
  await db.userMfa.deleteMany({ where: { userId } });
}
