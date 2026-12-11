export type WorkOrigin = 'intake' | 'mine' | 'team' | 'history' | 'all' | 'admin'
const origins: readonly WorkOrigin[] = ['intake', 'mine', 'team', 'history', 'all', 'admin']
export function workOrigin(state: unknown): WorkOrigin | null {
  if (!state || typeof state !== 'object' || !('workOrigin' in state)) return null
  return origins.find((origin) => origin === state.workOrigin) ?? null
}
export const workPaths = {
  intake: '/work/intake',
  mine: '/work/tickets',
  team: '/work/team',
  history: '/work-history',
  all: '/work/all',
  admin: '/admin/tickets',
}
export const workLabels = {
  intake: 'Intake',
  mine: 'My Work',
  team: 'Led-team tickets',
  history: 'Work History',
  all: 'All tickets',
  admin: 'All tickets',
}
