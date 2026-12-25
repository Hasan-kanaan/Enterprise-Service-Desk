import api from './api'

export const announcementLevels = ['INFO', 'WARNING', 'OUTAGE'] as const
export type AnnouncementLevel = (typeof announcementLevels)[number]
export const levelLabels: Record<AnnouncementLevel, string> = {
  INFO: 'Information',
  WARNING: 'Warning',
  OUTAGE: 'Outage',
}
export type ActiveAnnouncement = {
  id: number
  message: string
  level: AnnouncementLevel
  startsAt: string
  endsAt: string | null
  updatedAt: string
}
export type Announcement = ActiveAnnouncement & {
  createdAt: string
  waiting?: boolean
  state: 'ACTIVE' | 'SCHEDULED' | 'ENDED'
  createdBy: { id: number; displayName: string } | null
  updatedBy: { id: number; displayName: string } | null
}
export type AnnouncementInput = {
  message: string
  level: AnnouncementLevel
  startsAt?: string
  endsAt: string | null
}

/** Fired after an admin change so the banner refreshes at once. */
export const ANNOUNCEMENTS_CHANGED = 'announcements-changed'
const changed = <T,>(value: T) => {
  window.dispatchEvent(new Event(ANNOUNCEMENTS_CHANGED))
  return value
}

export const getActiveAnnouncements = async (signal?: AbortSignal) =>
  (await api.get<{ announcements: ActiveAnnouncement[] }>('/announcements/active', { signal })).data
    .announcements
export const getAnnouncements = async (signal?: AbortSignal) =>
  (await api.get<{ announcements: Announcement[] }>('/announcements', { signal })).data.announcements
export const createAnnouncement = async (input: AnnouncementInput) =>
  changed((await api.post<Announcement>('/announcements', input)).data)
export const updateAnnouncement = async (
  id: number,
  input: AnnouncementInput & { expectedUpdatedAt: string },
) => changed((await api.patch<Announcement>(`/announcements/${id}`, input)).data)
export const deleteAnnouncement = async (id: number) =>
  changed((await api.delete<{ message: string }>(`/announcements/${id}`)).data)
export const endAnnouncement = async (id: number, expectedUpdatedAt: string) =>
  changed((await api.post<Announcement>(`/announcements/${id}/end`, { expectedUpdatedAt })).data)
