import type { Prisma, UserRole } from '../../../generated/prisma/client';
import {
  mfaRequiredFor,
  mfaRequiredWhere,
  type MfaRoleSettings,
} from './mfa-requirement';

const ROLES: UserRole[] = [
  'SUPER_ADMIN',
  'ADMIN',
  'MANAGER',
  'AGENT',
  'EMPLOYEE',
];

function matches(
  where: Prisma.UserWhereInput,
  user: { role: UserRole; mfaRequired: boolean },
): boolean {
  if (where.OR) return where.OR.some((part) => matches(part, user));
  if (where.role && typeof where.role === 'object' && 'in' in where.role)
    return (where.role.in as UserRole[]).includes(user.role);
  if (where.mfaRequired !== undefined)
    return user.mfaRequired === where.mfaRequired;
  throw new Error(`Unexpected filter ${JSON.stringify(where)}`);
}

describe('two-step requirement rule', () => {
  const flags = [false, true];
  const settings: MfaRoleSettings[] = flags.flatMap((managers) =>
    flags.flatMap((agents) =>
      flags.map((employees) => ({
        mfaRequiredManagers: managers,
        mfaRequiredAgents: agents,
        mfaRequiredEmployees: employees,
      })),
    ),
  );

  it('the database filter agrees with the rule for every role, person flag and setting', () => {
    for (const setting of settings)
      for (const role of ROLES)
        for (const mfaRequired of flags) {
          const user = { role, mfaRequired };
          expect([
            role,
            mfaRequired,
            setting,
            matches(mfaRequiredWhere(setting), user),
          ]).toEqual([
            role,
            mfaRequired,
            setting,
            mfaRequiredFor(user, setting),
          ]);
        }
  });

  it('counts the person flag even when the role is not required', () => {
    const none = settings[0];
    expect(mfaRequiredFor({ role: 'EMPLOYEE', mfaRequired: true }, none)).toBe(
      true,
    );
    expect(mfaRequiredFor({ role: 'EMPLOYEE', mfaRequired: false }, none)).toBe(
      false,
    );
    expect(mfaRequiredFor({ role: 'ADMIN', mfaRequired: false }, none)).toBe(
      true,
    );
  });
});
