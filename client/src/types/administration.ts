import type { AuthUser, UserRole } from './auth'
export type AccountStatus = 'ACTIVE' | 'INACTIVE'
export type Reference = {
  id: number
  name: string
  archivedAt?: string | null
}
export type Account = AuthUser & {
  activatedAt: string | null
  phoneNumber?: string | null
  status: AccountStatus
  region?: Reference | null
  department?: Reference | null
  specialties?: { specialty: Reference }[]
  /** Active, with at least one deactivated line manager. */
  lineManagerInactive?: boolean
  /** Has a confirmed authenticator. */
  mfaEnabled?: boolean
  /** Must use two-step sign-in: role always, role ticked in settings, or this person. */
  mfaRequired?: boolean
  /** Required for this person specifically (managers, agents, employees). */
  mfaRequiredForPerson?: boolean
  /** Erased on request or automatically: shown as "Former user #id". */
  erasedAt?: string | null
  lockedAt?: string | null
}
export type Team = Reference & {
  scope: 'REGION' | 'GLOBAL'
  regionId: number | null
  region: Reference | null
  managers: {
    managerId: number
    manager: Pick<AuthUser, 'id' | 'displayName' | 'role'>
  }[]
  specialties: { specialty: Reference }[]
}
export type Catalog = 'regions' | 'departments' | 'specialties'
export const manageableRoles = (role: UserRole): UserRole[] =>
  role === 'SUPER_ADMIN'
    ? ['ADMIN', 'MANAGER', 'AGENT', 'EMPLOYEE']
    : role === 'ADMIN'
      ? ['MANAGER', 'AGENT', 'EMPLOYEE']
      : []
export const creatableRoles = (role: UserRole): UserRole[] =>
  role === 'SUPER_ADMIN'
    ? ['ADMIN', 'MANAGER', 'AGENT', 'EMPLOYEE']
    : role === 'ADMIN'
      ? ['MANAGER', 'AGENT', 'EMPLOYEE']
      : []
/** Roles as people read them: "Super admin", never "SUPER_ADMIN". */
export const roleLabels: Record<UserRole, string> = {
  SUPER_ADMIN: 'Super admin',
  ADMIN: 'Admin',
  MANAGER: 'Manager',
  AGENT: 'Agent',
  EMPLOYEE: 'Employee',
}
export const roleLabel = (role: string) => roleLabels[role as UserRole] ?? role
