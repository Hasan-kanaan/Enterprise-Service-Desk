import type { SlaCurrent, TicketStatus } from '@/types/tickets'
import { formatDate } from '@/types/ticketPresentation'

/**
 * What a requester sees about response targets: the expected time, with
 * "Due soon" and "paused outside working hours" labels. No countdown and
 * never the internal target names.
 */
type Expected = {
  /** "Reply" while nobody from support has answered yet. */
  responding: boolean
  dueAt: string
  late: boolean
  dueSoon: boolean
  outsideHours: boolean
}

const hidden: TicketStatus[] = [
  'RESOLVED',
  'CLOSED',
  'CANCELLED',
  'DECLINED',
  'WAITING_FOR_EMPLOYEE',
]

function expectedTime(
  sla: SlaCurrent | undefined,
  status: TicketStatus,
): Expected | null {
  if (!sla?.dueAt || !sla.state || hidden.includes(status)) return null
  if (!['ON_TRACK', 'DUE_SOON', 'OVERDUE'].includes(sla.state)) return null
  return {
    responding: sla.target === 'FIRST_RESPONSE',
    dueAt: sla.dueAt,
    late: sla.state === 'OVERDUE',
    dueSoon: sla.state === 'DUE_SOON',
    outsideHours: Boolean(sla.outsideHours),
  }
}

/** The ticket page notice. */
export function ExpectedTimeNotice({
  sla,
  status,
}: {
  sla: SlaCurrent | undefined
  status: TicketStatus
}) {
  const expected = expectedTime(sla, status)
  if (!expected) return null
  const { responding, dueAt, late, dueSoon, outsideHours } = expected
  return (
    <p className="notice expected-time" role="status">
      <span>
        {late
          ? `This is taking longer than we aimed for. ${responding ? 'Someone will reply' : 'We are still working on it'} as soon as possible.`
          : `We aim to ${responding ? 'respond' : 'resolve this'} by ${formatDate(dueAt, true)}.`}
        {outsideHours && !late && (
          <> The clock is paused outside working hours.</>
        )}
      </span>
      {dueSoon && <span className="expected-label">Due soon</span>}
    </p>
  )
}

/** One quiet line under a row in My Requests. */
export function ExpectedTimeLine({
  sla,
  status,
}: {
  sla: SlaCurrent | undefined
  status: TicketStatus
}) {
  const expected = expectedTime(sla, status)
  if (!expected) return null
  const { responding, dueAt, late, dueSoon, outsideHours } = expected
  return (
    <p className="expected-line">
      {late
        ? 'Taking longer than we aimed for'
        : `${responding ? 'Reply' : 'Resolution'} expected by ${formatDate(dueAt, true)}`}
      {dueSoon && <span className="expected-label">Due soon</span>}
      {outsideHours && !late && (
        <span className="expected-paused">Paused outside working hours</span>
      )}
    </p>
  )
}
