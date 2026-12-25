import type { TicketEvent } from '@/types/tickets'

const priorityName = (value: string) => value.charAt(0) + value.slice(1).toLowerCase()
const finishedTicket = ['RESOLVED', 'CLOSED']
const finishedSubtask = ['COMPLETED', 'CANCELLED']

function statusWords(event: TicketEvent, it: string) {
  const { from, to } = event.status!
  if (event.subtask) {
    if (to === 'COMPLETED') return `finished ${it}`
    if (to === 'CANCELLED') return `cancelled ${it}`
    if (from && finishedSubtask.includes(from)) return `reopened ${it}`
    return to === 'IN_PROGRESS' ? `started ${it}` : `set ${it} back to To do`
  }
  if (from && finishedTicket.includes(from) && to !== 'CLOSED') return `reopened ${it}`
  switch (to) {
    case 'IN_PROGRESS':
      return from === 'WAITING_FOR_EMPLOYEE' || from === 'BLOCKED' ? `continued ${it}` : `started ${it}`
    case 'WAITING_FOR_EMPLOYEE':
      return 'asked the employee a question'
    case 'BLOCKED':
      return `marked ${it} as blocked`
    case 'RESOLVED':
      return `resolved ${it}`
    case 'CLOSED':
      return `closed ${it}`
    case 'CANCELLED':
      return `cancelled ${it}`
    case 'DECLINED':
      return `declined ${it}`
    case 'ASSIGNED':
      return `set ${it} to Assigned`
    default:
      return `set ${it} back to New`
  }
}

function assignmentWords(event: TicketEvent, it: string) {
  const { team, agent, changedBy } = event
  const taken = !!agent?.to && agent.to.id === changedBy?.id
  const receiver = agent?.to?.displayName
  if (team) {
    if (!team.to) return `took ${it} out of ${team.from?.name ?? 'its team'}, so it has no team`
    const moved = team.from ? `moved ${it} from ${team.from.name} to ${team.to.name}` : null
    if (taken) return moved ? `took ${it} and ${moved.replace(it, 'it')}` : `took ${it} for ${team.to.name}`
    if (receiver) return moved ? `${moved} and gave it to ${receiver}` : `gave ${it} to ${receiver} in ${team.to.name}`
    return moved ?? `gave ${it} to ${team.to.name}`
  }
  if (!agent) return null
  if (taken) return `took ${it}`
  if (receiver) return `gave ${it} to ${receiver}${agent.from ? ` instead of ${agent.from.displayName}` : ''}`
  return agent.from?.id === changedBy?.id ? `gave ${it} back to the team` : `took ${it} from ${agent.from?.displayName ?? 'its agent'}`
}

function createdWords(event: TicketEvent) {
  const team = event.team?.to?.name
  const agent = event.agent?.to
  if (event.subtask) {
    const own = agent && agent.id === event.changedBy?.id
    return `created the subtask “${event.subtask.title}”${team ? ` for ${team}` : ''}${agent ? (own ? ' and took it' : ` and gave it to ${agent.displayName}`) : ''}`
  }
  if (event.status?.to === 'PENDING_APPROVAL') return 'sent the request, and it waits for approval'
  return `sent the request${team ? `, and the app gave it to ${team}` : ''}`
}

export function eventText(event: TicketEvent) {
  const actor = event.changedBy?.displayName ?? 'The app'
  if (event.kind !== 'CHANGED') return `${actor} ${createdWords(event)}`
  const it = event.subtask ? `the subtask “${event.subtask.title}”` : 'it'
  const words: string[] = []
  if (event.mergedInto)
    words.push(
      event.mergedInto.to
        ? `merged it into #${event.mergedInto.to.id}`
        : `separated it from #${event.mergedInto.from!.id}`,
    )
  const status = event.status
  const approved = status?.from === 'PENDING_APPROVAL' && status.to === 'NEW'
  const reopened = !!status?.from && (event.subtask ? finishedSubtask : finishedTicket).includes(status.from) && status.to !== 'CLOSED'
  const assignment = assignmentWords(event, it)
  if (approved) {
    const team = event.team?.to?.name
    return `The approval is done${team ? `, and the app gave it to ${team}` : ''}`
  }
  if (reopened) words.push(statusWords(event, it))
  else if (assignment) words.push(assignment)
  else if (status && !event.mergedInto) words.push(statusWords(event, it))
  if (status && assignment && !reopened && !['NEW', 'ASSIGNED'].includes(status.to ?? '')) words.push(statusWords(event, 'it'))
  if (event.priority)
    words.push(
      event.priority.from
        ? `changed the priority from ${priorityName(event.priority.from)} to ${priorityName(event.priority.to!)}`
        : `set the priority to ${priorityName(event.priority.to!)}`,
    )
  return `${actor} ${words.length ? words.join(' and ') : `changed ${it}`}`
}
