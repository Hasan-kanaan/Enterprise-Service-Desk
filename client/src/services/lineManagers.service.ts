import api from './api'
import type { UserRole } from '@/types/auth'

/** At most this many additional (secondary) line managers per person. */
export const MAX_ADDITIONAL_LINE_MANAGERS = 5

export type LineManager = {
  id: number
  displayName: string
  email: string
  role: UserRole
  status: 'ACTIVE' | 'INACTIVE'
  jobTitle: string | null
}
export type LineManagers = {
  primary: LineManager | null
  secondary: LineManager[]
}

/** Admin roles get no ticket access, so they can't follow tickets. */
export const canFollowTickets = (person: Pick<LineManager, 'role' | 'status'>) =>
  person.status === 'ACTIVE' && person.role !== 'ADMIN' && person.role !== 'SUPER_ADMIN'

/** Administrators also learn how many active people have this person as their line manager. */
export const getLineManagers = async (userId: number, signal?: AbortSignal) =>
  (await api.get<LineManagers & { reports: number }>(`/users/${userId}/line-managers`, { signal })).data

export const getOwnLineManagers = async (signal?: AbortSignal) =>
  (await api.get<LineManagers>('/users/profile/line-managers', { signal })).data

export const replaceLineManagers = async (
  userId: number,
  input: { primaryId: number | null; secondaryIds: number[] },
) => (await api.put<LineManagers>(`/users/${userId}/line-managers`, input)).data
