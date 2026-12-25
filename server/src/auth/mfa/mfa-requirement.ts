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

export function mfaRequiredFor(
  user: { role: UserRole; mfaRequired: boolean },
  settings: MfaRoleSettings,
) {
  if (MFA_ALWAYS_REQUIRED.includes(user.role)) return true;
  const key = MFA_ROLE_SETTING[user.role as keyof typeof MFA_ROLE_SETTING];
  return user.mfaRequired || (!!key && settings[key]);
}

export function mfaRequiredWhere(
  settings: MfaRoleSettings,
): Prisma.UserWhereInput {
  const roles = [
    ...MFA_ALWAYS_REQUIRED,
    ...MFA_OPTIONAL_ROLES.filter(
      (role) =>
        settings[MFA_ROLE_SETTING[role as keyof typeof MFA_ROLE_SETTING]],
    ),
  ];
  return { OR: [{ role: { in: roles } }, { mfaRequired: true }] };
}

export const WITHOUT_AUTHENTICATOR: Prisma.UserWhereInput = {
  NOT: { mfa: { confirmedAt: { not: null } } },
};

export const twoStepMissingWhere = (
  settings: MfaRoleSettings,
): Prisma.UserWhereInput => ({
  AND: [
    { status: 'ACTIVE' },
    mfaRequiredWhere(settings),
    WITHOUT_AUTHENTICATOR,
  ],
});

export const twoStepLockedWhere = (now: Date): Prisma.UserWhereInput => ({
  status: 'ACTIVE',
  mfa: { lockedUntil: { gt: now } },
});

type Reader = Pick<Prisma.TransactionClient, 'systemSettings'>;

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

export type MfaDecision = {
  required: boolean;
  enabled: boolean;
  setupOnly: boolean;
};

export async function mfaDecision(
  db: Pick<Prisma.TransactionClient, 'user' | 'systemSettings'>,
  userId: number,
): Promise<MfaDecision> {
  const user = await db.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      role: true,
      mfaRequired: true,
      mfa: { select: { confirmedAt: true } },
    },
  });
  const required = mfaRequiredFor(user, await mfaRoleSettings(db));
  const enabled = !!user.mfa?.confirmedAt;
  return { required, enabled, setupOnly: required && !enabled };
}

export type MfaRequirementScope = { userId: number } | { roles: UserRole[] };

function scopeWhere(scope: MfaRequirementScope): Prisma.UserWhereInput {
  const optional = { role: { in: [...MFA_OPTIONAL_ROLES] } };
  const changeable = { erasedAt: null, systemAccount: null };
  return 'userId' in scope
    ? { AND: [{ id: scope.userId }, optional, changeable] }
    : {
        ...changeable,
        role: {
          in: MFA_OPTIONAL_ROLES.filter((role) => scope.roles.includes(role)),
        },
      };
}

const OPEN_SESSION: Prisma.UserWhereInput = {
  sessions: { some: { revokedAt: null } },
};

export function peopleToSignOut(
  db: Pick<Prisma.TransactionClient, 'user'>,
  scope: MfaRequirementScope,
) {
  return db.user.count({
    where: { AND: [scopeWhere(scope), WITHOUT_AUTHENTICATOR, OPEN_SESSION] },
  });
}

export async function applyMfaRequirement(
  db: Prisma.TransactionClient,
  scope: MfaRequirementScope,
  now = new Date(),
) {
  const settings = await mfaRoleSettings(db);
  const signOut = await db.user.findMany({
    where: {
      AND: [
        scopeWhere(scope),
        mfaRequiredWhere(settings),
        WITHOUT_AUTHENTICATOR,
        OPEN_SESSION,
      ],
    },
    select: { id: true },
  });
  const ids = signOut.map((user) => user.id);
  if (ids.length) {
    await db.refreshToken.updateMany({
      where: { userId: { in: ids }, revokedAt: null },
      data: { revokedAt: now },
    });
    await db.userSession.updateMany({
      where: { userId: { in: ids }, revokedAt: null },
      data: { revokedAt: now },
    });
  }
  const waiting = await db.user.findMany({
    where: {
      AND: [
        scopeWhere(scope),
        { sessions: { some: { revokedAt: null, mfaSetupRequired: true } } },
      ],
    },
    select: { id: true, role: true, mfaRequired: true },
  });
  const released = waiting
    .filter((user) => !mfaRequiredFor(user, settings))
    .map((user) => user.id);
  if (released.length)
    await db.userSession.updateMany({
      where: {
        userId: { in: released },
        revokedAt: null,
        mfaSetupRequired: true,
      },
      data: { mfaSetupRequired: false },
    });
  return { signedOut: ids.length, released: released.length };
}

/** Removes someone's authenticator, recovery codes and sign-in challenges. */
export async function clearMfa(db: Prisma.TransactionClient, userId: number) {
  await db.mfaRecoveryCode.deleteMany({ where: { userId } });
  await db.mfaLoginChallenge.deleteMany({ where: { userId } });
  await db.mfaSetupCode.deleteMany({ where: { userId } });
  await db.userMfa.deleteMany({ where: { userId } });
}
