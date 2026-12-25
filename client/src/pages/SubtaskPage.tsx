import { RefreshSurface } from '@/components/RefreshSurface'
import { SubtaskStatusBadge } from '@/components/SubtaskUI'
import { Button } from '@/components/ui/button'
import { Avatar } from '@/components/Avatar'
import { BackLink } from '@/components/patterns/BackLink'
import { DetailCard, Fact, Facts } from '@/components/patterns/DetailCard'
import { Notice } from '@/components/patterns/Notice'
import { PageHeader } from '@/components/patterns/PageHeader'
import { useCallback, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { useResource } from '@/hooks/useResource'
import { useTakeSubtask } from '@/hooks/useTake'
import {
  getSubtaskOperations,
  updateSubtask,
} from '@/services/operations.service'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { SubtaskForm } from '@/components/SubtaskForm'
import { formatDate } from '@/types/ticketPresentation'
export function SubtaskPage() {
  const id = Number(useParams().subtaskId)
  if (!Number.isSafeInteger(id) || id <= 0) return <p>Subtask not found.</p>
  return <SubtaskContent key={id} id={id} />
}
function SubtaskContent({ id }: { id: number }) {
  const resource = useResource(
    useCallback(
      (signal: AbortSignal) => getSubtaskOperations(id, signal),
      [id],
    ),
  )
  const [editing, setEditing] = useState(false)
  const reload = () => {
    setEditing(false)
    resource.reload()
  }
  const taking = useTakeSubtask([], reload)
  if (resource.loading && !resource.data) return <LoadingState variant="detail" label="Loading subtask..." />
  if (resource.error || !resource.data)
    return (
      <ErrorState
        title="Subtask unavailable"
        resourceName="subtask"
        error={resource.error}
        onRetry={reload}
      />
    )
  const {
    subtask: task,
    permissions,
    teams,
    historical,
    frozen,
  } = resource.data
  const unfinished = task.status === 'TODO' || task.status === 'IN_PROGRESS'
  return (
    <RefreshSurface busy={!!(resource.loading && resource.data)}>
      <div className="grid gap-6">
      <div className="grid gap-4">
        <BackLink to="/work/subtasks">Back to subtasks</BackLink>
        <PageHeader
          title={task.title}
          description={
            <span className="flex flex-wrap items-center gap-2">
              <SubtaskStatusBadge status={task.status} className="subtask-status" />
              Subtask #{id} · Ticket #{task.ticketId}
            </span>
          }
          actions={
            <>
              {resource.data.parentVisible && (
                <Button asChild variant="secondary">
                  <Link to={`/work/tickets/${task.ticketId}`}>Open ticket #{task.ticketId}</Link>
                </Button>
              )}
              {permissions.edit && (
                <Button variant={permissions.take ? 'secondary' : 'default'} onClick={() => setEditing(true)}>Update subtask</Button>
              )}
              {permissions.take && (
                <Button disabled={taking.busyId !== null} onClick={() => taking.take(id)}>
                  {taking.busyId === id ? 'Taking…' : 'Take it'}
                </Button>
              )}
            </>
          }
        />
        {frozen && (
          <Notice>
            {historical
              ? 'Historical work. This subtask is read-only.'
              : 'The ticket is no longer active. This subtask is read-only.'}
          </Notice>
        )}
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="grid min-w-0 gap-5">
          <DetailCard title="What to do" titleId="subtask-task">
            {task.description.trim() ? (
              <p className="description m-0 text-body whitespace-pre-wrap [overflow-wrap:anywhere]">{task.description}</p>
            ) : (
              <p className="m-0 text-small text-muted-foreground">No description.</p>
            )}
          </DetailCard>
          {!!task.reopenings?.length && (
            <DetailCard title="Reopened" titleId="subtask-reopenings" count={task.reopenings.length}>
              <ol className="m-0 grid list-none gap-4 p-0">
                {task.reopenings.map((entry) => (
                  <li key={entry.id} className="flex min-w-0 items-start gap-3">
                    <Avatar displayName={entry.reopenedBy?.displayName} size={28} />
                    <span className="grid min-w-0 gap-1 text-small [overflow-wrap:anywhere]">
                      <span>
                        <strong className="font-medium">{entry.reopenedBy?.displayName ?? 'Former user'}</strong>
                        <span className="text-caption text-muted-foreground"> · {formatDate(entry.createdAt, true)}</span>
                      </span>
                      <span className="whitespace-pre-wrap">{entry.reason ?? 'Reason removed'}</span>
                      {entry.completedAt && (
                        <span className="text-caption text-muted-foreground">
                          Completed before by {entry.completedBy?.displayName ?? 'Former user'}, {formatDate(entry.completedAt, true)}
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ol>
            </DetailCard>
          )}
        </div>
        <DetailCard title="At a glance" titleId="subtask-glance" tight>
          <Facts>
            <Fact label="Team">{task.assignedTeam?.name}</Fact>
            <Fact label="Agent">
              {task.assignedAgent?.displayName ?? (permissions.edit && unfinished ? 'Nobody yet' : null)}
            </Fact>
            <Fact label="Completed">
              {task.completedAt && (
                <span className="grid">
                  {formatDate(task.completedAt, true)}
                  <span className="text-caption text-muted-foreground">{task.completedBy?.displayName ?? 'Not recorded'}</span>
                </span>
              )}
            </Fact>
          </Facts>
        </DetailCard>
      </div>
      {editing && (
        <SubtaskForm
          ticketId={task.ticketId}
          initial={task}
          teams={teams}
          save={(input) => updateSubtask(id, input)}
          onClose={() => setEditing(false)}
          onReload={reload}
          onDone={() => {
            toast.success('Subtask updated')
            reload()
          }}
        />
      )}
      </div>
    </RefreshSurface>
  )
}
