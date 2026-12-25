export type WorkOrigin = 'mine' | 'team' | 'unassigned' | 'history' | 'all' | 'admin'
const origins: readonly WorkOrigin[] = ['mine', 'team', 'unassigned', 'history', 'all', 'admin']
export function workOrigin(state: unknown): WorkOrigin | null {
  if (!state || typeof state !== 'object' || !('workOrigin' in state)) return null
  return origins.find((origin) => origin === state.workOrigin) ?? null
}
export const workPaths = {
  mine: '/work/tickets',
  team: '/work/team',
  unassigned: '/work/unassigned',
  history: '/work-history',
  all: '/work/all',
  admin: '/admin/tickets',
}
export const workLabels = {
  mine: 'My work',
  team: 'My team',
  unassigned: 'Unassigned',
  history: 'Work History',
  all: 'All tickets',
  admin: 'All tickets',
}
