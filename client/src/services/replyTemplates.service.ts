import api from './api'

export type TemplateStatus = 'IN_PROGRESS' | 'WAITING_FOR_EMPLOYEE' | 'BLOCKED'
export const templateStatuses: TemplateStatus[] = ['IN_PROGRESS', 'WAITING_FOR_EMPLOYEE', 'BLOCKED']
export type ReplyTemplate = {
  id: number
  teamId: number | null
  title: string
  body: string
  setStatus: TemplateStatus | null
  updatedAt: string
  updatedBy: { id: number; displayName: string } | null
}
export type TeamTemplates = {
  team: { id: number; name: string }
  canManage: boolean
  templates: ReplyTemplate[]
}
export type TemplateLibrary = {
  placeholders: string[]
  personal: ReplyTemplate[]
  teams: TeamTemplates[]
}
export type TemplateInput = {
  title: string
  body: string
  setStatus: TemplateStatus | null
}
export type RenderedTemplate = {
  body: string
  setStatus: TemplateStatus | null
  statusAllowed: boolean
}

export const getTemplates = async (signal?: AbortSignal) =>
  (await api.get<TemplateLibrary>('/reply-templates', { signal })).data
export const createTemplate = async (
  scope: { scope: 'personal' } | { scope: 'team'; teamId: number },
  input: TemplateInput,
) =>
  (
    await api.post<ReplyTemplate>('/reply-templates', {
      ...scope,
      title: input.title,
      body: input.body,
      ...(input.setStatus ? { setStatus: input.setStatus } : {}),
    })
  ).data
export const updateTemplate = async (id: number, input: TemplateInput) =>
  (await api.patch<ReplyTemplate>(`/reply-templates/${id}`, input)).data
export const deleteTemplate = async (id: number) => {
  await api.delete(`/reply-templates/${id}`)
}
export const renderTemplate = async (ticketId: number, id: number) =>
  (await api.post<RenderedTemplate>(`/tickets/${ticketId}/reply-templates/${id}/render`)).data
