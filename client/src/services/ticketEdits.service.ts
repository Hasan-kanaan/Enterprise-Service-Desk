import axios from 'axios'
import type { TicketDetail, TicketInput } from '@/types/tickets'

export const editableValues = (ticket: TicketDetail): TicketInput => ({
  title: ticket.title,
  description: ticket.description,
  categoryId: ticket.categoryId,
  tagIds: ticket.tagIds ?? [],
  allRegions: ticket.allRegions,
  allDepartments: ticket.allDepartments,
  affectedRegionIds: ticket.affectedRegionIds,
  affectedDepartmentIds: ticket.affectedDepartmentIds,
  formVersionId: ticket.form?.formVersionId ?? null,
  formAnswers: ticket.form?.answers ?? {},
})

export const isFieldConflict = (error: unknown) =>
  axios.isAxiosError<{ code?: string }>(error) && error.response?.data?.code === 'TICKET_FIELDS_CHANGED'
