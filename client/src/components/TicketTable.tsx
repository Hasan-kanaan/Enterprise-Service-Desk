import { Link } from 'react-router-dom'
import { useAppSelector } from '@/hooks/storeHooks'
import { assigneeText, helpingText } from '@/lib/ticket-assignee'
import type { NamedOption, TicketSummary } from '@/types/tickets'
import type { WorkOrigin } from '@/types/workNavigation'
import { formatDate } from '@/types/ticketPresentation'
import type { TakeTicketState } from '@/hooks/useTake'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableRowHeader } from '@/components/ui/table'
import { RatingStars } from './TicketRatingPanel'
import { SlaBadge } from './SlaBadge'
import { PriorityBadge, StaleBadge, StatusBadge } from './TicketUI'

const actionClass = 'relative z-[1] max-md:h-11 max-md:flex-1'
const dash = <span className="text-subtle-foreground">—</span>

export function TicketTable({
  tickets,
  categories,
  basePath,
  origin,
  selection,
  queue,
  teamNames = false,
  taking,
  onAssign,
}: {
  tickets: TicketSummary[]
  categories?: NamedOption[]
  basePath: string
  origin?: WorkOrigin
  selection?: { selected: ReadonlySet<number>; toggle: (id: number) => void; all: boolean; toggleAll: () => void }
  queue?: 'team' | 'unassigned'
  teamNames?: boolean
  taking?: TakeTicketState
  onAssign?: (ticket: TicketSummary) => void
}) {
  const me = useAppSelector((state) => state.auth.user?.id)
  const takeButton = (ticket: TicketSummary) =>
    taking &&
    ticket.assignedAgentId === null &&
    ticket.status === 'NEW' && (
      <Button
        variant="secondary"
        size="sm"
        className={actionClass}
        aria-label={`Take it, ticket #${ticket.id}`}
        disabled={taking.busyId !== null}
        onClick={() => taking.take(ticket)}
      >
        {taking.busyId === ticket.id ? 'Taking…' : 'Take it'}
      </Button>
    )
  return (
    <>
      {selection && (
        <label className="flex min-h-11 cursor-pointer items-center gap-3 border-b border-border px-4 text-small text-muted-foreground md:hidden">
          <Checkbox aria-label="Select all on this page" checked={selection.all} onCheckedChange={selection.toggleAll} />
          Select all on this page
        </label>
      )}
      <Table label="Tickets" className="ticket-rows max-md:block md:min-w-[860px]">
        <TableHeader className="max-md:sr-only">
          <tr>
            {selection && (
              <TableHead scope="col" className="w-11 pr-0">
                <Checkbox aria-label="Select all shown tickets" checked={selection.all} onCheckedChange={selection.toggleAll} />
              </TableHead>
            )}
            <TableHead scope="col">Ticket</TableHead>
            <TableHead scope="col">Status</TableHead>
            <TableHead scope="col">Priority</TableHead>
            <TableHead scope="col">Due</TableHead>
            {queue !== 'unassigned' && <TableHead scope="col">{queue === 'team' ? 'Agent' : 'Assigned'}</TableHead>}
            <TableHead scope="col">Updated</TableHead>
            {queue === 'unassigned' && <TableHead scope="col"><span className="sr-only">Actions</span></TableHead>}
          </tr>
        </TableHeader>
        <TableBody className="max-md:block">
          {tickets.map((ticket) => {
            const chosen = !!selection?.selected.has(ticket.id)
            const owner = assigneeText(ticket, me)
            return (
              <TableRow
                key={ticket.id}
                data-state={chosen ? 'selected' : undefined}
                className={`ticket-row-shell relative max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-2 max-md:gap-y-1.5 max-md:py-3 max-md:pr-4 max-md:[&>*]:!p-0 ${selection ? 'max-md:pl-14' : 'max-md:pl-4'}`}
              >
                {selection && (
                  <TableCell className="relative z-[1] pr-0 max-md:!absolute max-md:top-1 max-md:left-0">
                    <label className="-m-3 flex size-11 cursor-pointer items-center justify-center max-md:m-0 max-md:ml-1">
                      <Checkbox aria-label={`Select ticket #${ticket.id}`} checked={chosen} onCheckedChange={() => selection.toggle(ticket.id)} />
                    </label>
                  </TableCell>
                )}
                <TableRowHeader className="max-md:w-full">
                  <Link
                    to={`${basePath}/${ticket.id}`}
                    state={origin ? { workOrigin: origin } : undefined}
                    className="ticket-row font-medium text-foreground no-underline outline-none [overflow-wrap:anywhere] after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
                  >
                    <span className="mr-2 font-normal text-subtle-foreground tabular-nums">#{ticket.id}</span>
                    {ticket.title}
                  </Link>
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-muted-foreground">
                    {categories?.find((item) => item.id === ticket.categoryId)?.name ?? 'Category unavailable'}
                    {ticket.rating != null && <span className="ticket-row-rating"><RatingStars score={ticket.rating} size={13} /></span>}
                    {ticket.stale && <StaleBadge />}
                    {ticket.mergedInto && <Badge>Merged into #{ticket.mergedInto.id}</Badge>}
                  </span>
                </TableRowHeader>
                <TableCell><StatusBadge status={ticket.status} /></TableCell>
                <TableCell><PriorityBadge priority={ticket.priority} /></TableCell>
                <TableCell>
                  <span className="grid justify-items-start gap-1 md:min-w-[86px]">
                    <SlaBadge sla={ticket.sla} />
                    <span className="text-caption text-muted-foreground max-md:hidden">
                      {ticket.sla?.dueAt && ['ON_TRACK', 'DUE_SOON', 'OVERDUE', 'PAUSED'].includes(ticket.sla.state ?? '')
                        ? ticket.sla.state === 'PAUSED' ? 'Paused' : formatDate(ticket.sla.dueAt, true)
                        : dash}
                    </span>
                  </span>
                </TableCell>
                {queue === 'team' ? (
                  <TableCell className="md:min-w-52 max-md:order-last max-md:w-full">
                    <span className="flex items-center justify-between gap-3">
                      <span className="grid min-w-0 gap-0.5 [overflow-wrap:anywhere]">
                        {ticket.assignedAgentId
                          ? ticket.assignedAgentId === me ? 'You' : (ticket.assignedAgent?.displayName ?? 'An agent')
                          : <span className="text-muted-foreground">Nobody yet</span>}
                        {(teamNames || !!ticket.helpingTeams?.length) && (
                          <span className="text-caption text-muted-foreground">{ticket.assignedTeam?.name}{helpingText(ticket)}</span>
                        )}
                      </span>
                      {takeButton(ticket)}
                    </span>
                  </TableCell>
                ) : (
                  queue !== 'unassigned' && (
                    <TableCell className="[overflow-wrap:anywhere] md:min-w-28 max-md:text-caption max-md:text-muted-foreground">
                      {owner ?? <span className="text-subtle-foreground"><span className="max-md:hidden">—</span><span className="md:hidden">Nobody yet</span></span>}
                      {!!ticket.helpingTeams?.length && <span className="block text-caption text-muted-foreground max-md:inline">{helpingText(ticket)}</span>}
                    </TableCell>
                  )
                )}
                <TableCell className="whitespace-nowrap text-muted-foreground max-md:text-caption">
                  {formatDate(ticket.lastActivityAt ?? ticket.updatedAt)}
                </TableCell>
                {queue === 'unassigned' && (
                  <TableCell className="max-md:w-full">
                    <span className="flex justify-end gap-2 max-md:mt-1">
                      {onAssign && (
                        <Button
                          variant="secondary"
                          size="sm"
                          className={actionClass}
                          aria-label={`Assign ticket #${ticket.id}`}
                          onClick={() => onAssign(ticket)}
                        >
                          Assign
                        </Button>
                      )}
                      {takeButton(ticket)}
                    </span>
                  </TableCell>
                )}
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </>
  )
}
