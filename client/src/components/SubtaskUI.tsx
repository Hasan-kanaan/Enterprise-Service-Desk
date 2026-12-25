import { Link } from 'react-router-dom'
import { formatDate } from '@/types/ticketPresentation'
import type { Subtask, SubtaskStatus } from '@/types/operations'
import type { TakeSubtaskState } from '@/hooks/useTake'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableRowHeader } from '@/components/ui/table'
import { cn } from '@/lib/utils'

const subtaskTone = { TODO: 'neutral', IN_PROGRESS: 'info', COMPLETED: 'success', CANCELLED: 'neutral' } as const

export function SubtaskStatusBadge({ status, className }: { status: SubtaskStatus; className?: string }) {
  return (
    <Badge tone={subtaskTone[status]} className={className}>
      {status === 'TODO' ? 'To do' : status.charAt(0) + status.slice(1).toLowerCase().replaceAll('_', ' ')}
    </Badge>
  )
}

const teamName = (task: Subtask) => task.assignedTeam?.name ?? (task.assignedTeamId === null ? null : 'Team unavailable')
const agentName = (task: Subtask) => task.assignedAgent?.displayName ?? (task.assignedAgentId === null ? null : 'Agent unavailable')
const dash = <span className="text-subtle-foreground">—</span>
const rowLink =
  'ticket-row font-medium text-foreground no-underline outline-none [overflow-wrap:anywhere] after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset'

export function SubtaskTable({ subtasks, frozen = false, compact = false, taking }: { subtasks: Subtask[]; frozen?: boolean; compact?: boolean; taking?: TakeSubtaskState }) {
  const takeButton = (task: Subtask, className: string) =>
    taking?.canTake(task) && (
      <Button
        variant="secondary"
        size="sm"
        className={cn('relative z-[1] w-fit max-md:h-11', className)}
        aria-label={`Take it, subtask #${task.id}`}
        disabled={taking.busyId !== null}
        onClick={() => taking.take(task.id)}
      >
        {taking.busyId === task.id ? 'Taking…' : 'Take it'}
      </Button>
    )
  return (
    <Table label="Subtask list" className={cn('ticket-rows', !compact && 'md:min-w-[620px]')}>
      <TableHeader className={cn(compact && 'sr-only')}>
        <tr>
          <TableHead scope="col">Subtask</TableHead>
          <TableHead scope="col">Status</TableHead>
          {!compact && (
            <>
              <TableHead scope="col" className="max-md:hidden">Team</TableHead>
              <TableHead scope="col" className="max-md:hidden">Agent</TableHead>
              <TableHead scope="col" className="max-md:hidden">Completed</TableHead>
            </>
          )}
        </tr>
      </TableHeader>
      <TableBody>
        {subtasks.map((task) => (
          <TableRow key={task.id} className="relative">
            <TableRowHeader>
              <Link className={rowLink} to={`/work/subtasks/${task.id}`}>
                <span className="mr-2 font-normal text-subtle-foreground tabular-nums">#{task.id}</span>
                {task.title}
              </Link>
              <span className={cn('block text-caption text-muted-foreground', !compact && 'md:hidden')}>
                {[teamName(task), agentName(task) ?? 'Nobody yet'].filter(Boolean).join(' · ')}
              </span>
              {takeButton(task, cn('mt-2', !compact && 'md:hidden'))}
            </TableRowHeader>
            <TableCell className={cn(compact && 'text-right')}>
              <span className={cn('inline-flex flex-wrap gap-1', compact && 'justify-end')}>
                <SubtaskStatusBadge status={task.status} />
                {frozen && <Badge>Frozen history</Badge>}
                {task.ticketEnded && <Badge className="subtask-ticket-ended">Ticket ended</Badge>}
              </span>
            </TableCell>
            {!compact && (
              <>
                <TableCell className="max-md:hidden">{teamName(task) ?? dash}</TableCell>
                <TableCell className="max-md:hidden">
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    {agentName(task) ?? dash}
                    {takeButton(task, '')}
                  </span>
                </TableCell>
                <TableCell className="text-muted-foreground max-md:hidden">
                  {task.status === 'COMPLETED' ? (
                    <>
                      {formatDate(task.completedAt)}
                      <span className="block text-caption">
                        {task.completedBy?.displayName ?? (task.completedById === null ? 'Not recorded' : 'Person unavailable')}
                      </span>
                    </>
                  ) : (
                    dash
                  )}
                </TableCell>
              </>
            )}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}
