import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { getApiErrorMessage, getApiStatus } from '@/services/api'
import { takeSubtask, takeTicket } from '@/services/operations.service'
import type { Subtask } from '@/types/operations'
import type { NamedOption } from '@/types/tickets'

export type TakeableTicket = {
  id: number
  title: string
  assignedTeamId: number | null
  assignedTeam?: NamedOption | null
}

function useTaking(onChanged: () => void) {
  const [busyId, setBusyId] = useState<number | null>(null)
  const running = useRef(false)
  const run = async (id: number, work: () => Promise<unknown>, done: string, failed: string, onTaken?: () => void) => {
    if (running.current) return
    running.current = true
    setBusyId(id)
    try {
      await work()
      toast.success(done)
      onTaken?.()
    } catch (failure) {
      toast.error(getApiErrorMessage(failure, failed))
    } finally {
      running.current = false
      setBusyId(null)
      onChanged()
    }
  }
  return { busyId, run }
}

export function useTakeTicket(myTeams: NamedOption[], onChanged: () => void, onTaken?: () => void) {
  const { busyId, run } = useTaking(onChanged)
  const [asking, setAsking] = useState<TakeableTicket | null>(null)
  const taken = (ticket: TakeableTicket) => `You have ticket #${ticket.id} now`
  const failed = 'Could not take the ticket. Please try again.'
  const answer = async (ticket: TakeableTicket, input: { teamId: number; reason?: string }) => {
    try {
      await takeTicket(ticket.id, input)
      toast.success(taken(ticket))
      onTaken?.()
    } catch (failure) {
      if (getApiStatus(failure) !== 409) throw failure
      toast.error(getApiErrorMessage(failure, failed))
    }
    onChanged()
  }
  const take = (ticket: TakeableTicket) => {
    const inMyTeam = myTeams.some((team) => team.id === ticket.assignedTeamId)
    if (inMyTeam || (ticket.assignedTeamId === null && myTeams.length === 1)) void run(ticket.id, () => takeTicket(ticket.id), taken(ticket), failed, onTaken)
    else setAsking(ticket)
  }
  return { take, busyId, asking, answer, closeQuestion: () => setAsking(null) }
}

export type TakeTicketState = ReturnType<typeof useTakeTicket>

export function useTakeSubtask(myTeams: NamedOption[], onChanged: () => void) {
  const { busyId, run } = useTaking(onChanged)
  return {
    busyId,
    canTake: (task: Subtask) =>
      task.assignedAgentId === null &&
      !task.ticketEnded &&
      (task.status === 'TODO' || task.status === 'IN_PROGRESS') &&
      myTeams.some((team) => team.id === task.assignedTeamId),
    take: (id: number) =>
      void run(
        id,
        () => takeSubtask(id),
        `You have subtask #${id} now`,
        'Could not take the subtask. Please try again.',
      ),
  }
}

export type TakeSubtaskState = ReturnType<typeof useTakeSubtask>
