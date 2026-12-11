import { getApiErrorMessage } from '@/services/api'
import { AiSuggestions } from '@/components/AiSuggestions'
import { KnowledgeSuggestionPanel } from '@/components/KnowledgeSuggestionPanel'
import { RefreshSurface } from '@/components/RefreshSurface'
import { ActionMenu } from '@/components/ActionMenu'
import { TicketAttachments } from '@/components/Attachments'
import { useCallback, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { workOrigin, workPaths, workLabels } from '@/types/workNavigation'
import { toast } from 'sonner'
import { useAppSelector } from '@/hooks/storeHooks'
import { TicketRatingPanel } from '@/components/TicketRatingPanel'
import { useResource } from '@/hooks/useResource'
import {
  getTicket,
  getTicketOptions,
  updateTicket,
} from '@/services/tickets.service'
import {
  getSupportHistory,
  getTicketOperations,
  createSubtask,
} from '@/services/operations.service'
import { getApiStatus } from '@/services/api'
import { cycleLabel, formatDate, isTerminal } from '@/types/ticketPresentation'
import { TicketForm } from '@/components/TicketForm'
import { TicketAnswers } from '@/components/TicketAnswers'
import { TicketSlaPanel } from '@/components/TicketSlaPanel'
import { TicketWatchers } from '@/components/TicketWatchers'
import { TicketApprovals } from '@/components/TicketApprovals'
import { TicketLinksPanel } from '@/components/TicketLinks'
import { TicketHistory } from '@/components/TicketHistory'
import { TicketCommunication } from '@/components/TicketCommunication'
import { CycleSubtasks } from '@/components/CycleSubtasks'
import type { SupportCycle } from '@/types/operations'
import { SubtaskForm } from '@/components/SubtaskForm'
import {
  TicketOperationForm,
  type TicketAction,
} from '@/components/TicketOperationForm'
import { ErrorState, LoadingState, StatusBadge } from '@/components/TicketUI'
import { TicketPresenceBar } from '@/components/TicketPresenceBar'
import { useTicketLive, useTypingSignal } from '@/hooks/useTicketLive'
import { RequesterTickets } from '@/components/RequesterTickets'
export function OperationalTicketPage() {
  const id = Number(useParams().ticketId)
  if (!Number.isSafeInteger(id) || id <= 0) return <p>Ticket not found.</p>
  return <OperationalTicket key={id} id={id} />
}
function OperationalTicket({ id }: { id: number }) {
  const user = useAppSelector((state) => state.auth.user)!
  const navigate = useNavigate()
  const location = useLocation()
  const admin = user.role === 'ADMIN' || user.role === 'SUPER_ADMIN'
  // Admins arrive from their own all-tickets list; staff default to their work.
  const origin = workOrigin(location.state) ?? (admin ? 'admin' : null)
  const live = useTicketLive(id)
  const signalTyping = useTypingSignal(id)
  const resource = useResource(
    useCallback(
      async (signal: AbortSignal) => {
        const [ticket, operations, history, options] = await Promise.all([
          getTicket(id, signal),
          getTicketOperations(id, signal),
          getSupportHistory(id, signal),
          getTicketOptions(signal),
        ])
        return { ticket, operations, history, options }
      },
      [id],
    ),
    0,
    live.liveKey,
  )
  const [editing, setEditing] = useState(false)
  /** The ticket version the open edit form started from. */
  const [editVersion, setEditVersion] = useState<string>()
  const [action, setAction] = useState<TicketAction | null>(null)
  const [creating, setCreating] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const reload = () => {
    setEditing(false)
    setAction(null)
    setCreating(false)
    setError(undefined)
    resource.reload()
  }
  if (resource.loading && !resource.data)
    return <LoadingState variant="detail" label="Loading ticket workspace..." />
  if (resource.error || !resource.data)
    return (
      <div className="ticket-workspace">
        <Link className="back-link" to={origin ? workPaths[origin] : '/dashboard'}>
          {origin ? `Back to ${workLabels[origin]}` : 'Back to support workspace'}
        </Link>
        <ErrorState title="Ticket unavailable" error={resource.error} onRetry={reload} />
      </div>
    )
  const { ticket, operations, history, options } = resource.data
  const p = operations.permissions
  const working = ticket.staffAccess !== 'VIEWING'
  const current = history.cycles.find((cycle) => cycle.isCurrent)
  const knowledgeAssignee =
    (user.role === 'AGENT' && ticket.assignedAgentId === user.id) ||
    (user.role === 'MANAGER' && ticket.assignedManagerId === user.id)
  const names = (ids: number[], items: { id: number; name: string }[]) =>
    ids
      .map(
        (id) =>
          items.find((item) => item.id === id)?.name ?? 'Name unavailable',
      )
      .join(', ') || 'None selected'
  return (
    <RefreshSurface busy={!!(resource.loading && resource.data)}><div className="ticket-workspace ticket-detail">
      <Link className="back-link" to={origin ? workPaths[origin] : '/dashboard'}>
        {origin ? `Back to ${workLabels[origin]}` : 'Back to support workspace'}
      </Link>
      <header className="page-heading">
        <div>
          <p className="eyebrow">{origin ? workLabels[origin] : 'Support workspace'} / Ticket #{id}</p>
          <h1>{ticket.title}</h1>
          {ticket.requesterStatus === 'INACTIVE' && (
            <p className="notice warning" role="alert">
              Requester account is inactive.
            </p>
          )}
          <div className="button-row">
            <StatusBadge status={ticket.status} />
            <span className="muted">
              {ticket.currentCycle
                ? cycleLabel(ticket.currentCycle)
                : 'History unavailable'}{' '}
              / Opened {formatDate(ticket.createdAt)}
            </span>
          </div>
        </div>
      </header>
      <TicketPresenceBar viewers={live.viewers} />
      {ticket.anonymizedAt && (
        <p className="notice" role="note">
          Anonymized under the retention policy on {formatDate(ticket.anonymizedAt)}: the conversation, notes,
          attachments and names were removed. Category, dates, response times and the team stay for reporting.
        </p>
      )}
      {!working && (
        <p className="notice read-only-banner" role="note">
          {admin
            ? 'Administrators can read tickets but not change them.'
            : 'You can view this ticket. Only the people working on it can change it.'}
        </p>
      )}
      {p.take && (
        <div className="notice warning responsibility-banner">
          <p>Shared intake. Take responsibility before editing, routing, or creating subtasks.</p>
          <button className="button primary" disabled={busy || resource.loading} onClick={() => setAction('take')}>Take responsibility</button>
        </div>
      )}
      {isTerminal(ticket.status) && (
        <p className="notice">
          This ticket is read-only.{' '}
          {ticket.status === 'DECLINED'
            ? 'It was declined and cannot be reopened.'
            : p.reopen
              ? 'Reopen it to start another work cycle.'
              : 'Operational changes are unavailable.'}
        </p>
      )}
      {!p.take && (p.statuses.length > 0 || p.reopen || p.decline) && <div className="button-row primary-ticket-actions">
        {p.statuses.length > 0 && <button className="button primary" disabled={busy || resource.loading} onClick={() => setAction('status')}>Change status</button>}
        {p.reopen && <button className="button secondary" disabled={busy || resource.loading} onClick={() => setAction('reopen')}>Reopen ticket</button>}
        {p.decline && <button className="button danger-outline" disabled={busy || resource.loading} onClick={() => setAction('decline')}>Decline</button>}
      </div>}
      <nav className="detail-jumps" aria-label="Request sections">
        <a href="#ticket-conversation">Conversation</a>
        <a href="#ticket-information">Details &amp; actions</a>
      </nav>
      <div className="ticket-detail-grid">
        <div className="detail-main">
          <section className="panel">
            <div className="list-heading">
              <h2>Ticket details</h2>
              {p.edit && !editing && (
                <button
                  className="text-button"
                  onClick={() => {
                    setEditVersion(ticket.updatedAt)
                    setEditing(true)
                  }}
                >
                  Edit details
                </button>
              )}
            </div>
            {!!error && (
              <ErrorState
                error={error}
                onRetry={getApiStatus(error) === 409 ? reload : undefined}
              />
            )}
            {editing ? (
              <TicketForm
                existingReferences={ticket}
                existingForm={ticket.form}
                initial={{
                  title: ticket.title,
                  description: ticket.description,
                  priority: ticket.priority,
                  categoryId: ticket.categoryId,
                  tagIds: ticket.tagIds,
                  allRegions: ticket.allRegions,
                  allDepartments: ticket.allDepartments,
                  affectedRegionIds: ticket.affectedRegionIds,
                  affectedDepartmentIds: ticket.affectedDepartmentIds,
                }}
                options={options}
                submitLabel="Save changes"
                locked={getApiStatus(error) === 409}
                onCancel={() => setEditing(false)}
                onSave={async (input) => {
                  setBusy(true)
                  setError(undefined)
                  try {
                    await updateTicket(id, { ...input, expectedUpdatedAt: editVersion })
                    toast.success('Ticket updated')
                    reload()
                  } catch (failure) {
                    setError(failure)
      toast.error(getApiErrorMessage(failure, 'Could not save the ticket. Please try again.'))
                  } finally {
                    setBusy(false)
                  }
                }}
              />
            ) : (
              <div className="detail-body">
                <p className="description">{ticket.description}</p>
                <TicketAnswers ticket={ticket} />
              </div>
            )}
          </section>
          {knowledgeAssignee && (
            <KnowledgeSuggestionPanel
              ticketId={id}
              canGenerate={!isTerminal(ticket.status)}
            />
          )}
          <section className="panel">
            <div className="list-heading">
              <h2>Current-cycle subtasks</h2>
              {p.createSubtask && (
                <button
                  className="text-button"
                  disabled={busy}
                  onClick={() => setCreating(true)}
                >
                  Create subtask
                </button>
              )}
            </div>
            {history.subtasksAccess === 'NONE' ? (
              <p className="detail-body muted">
                Subtasks are not available with your current relationship to
                this ticket.
              </p>
            ) : current &&
              (current.subtasks?.length || current.subtasksHasMore) ? (
              <CycleSubtasks ticketId={id} cycle={current} />
            ) : (
              <p className="detail-body muted">
                No authorized subtasks in this cycle.
              </p>
            )}
          </section>
          {(ticket.status === 'RESOLVED' || ticket.status === 'CLOSED') && (
            <TicketRatingPanel ticketId={id} refreshKey={resource.revision} liveKey={live.liveKey} />
          )}
          {(ticket.status === 'RESOLVED' || ticket.status === 'CLOSED') &&
            knowledgeAssignee && (
              <section className="panel detail-body help-from-ticket">
                <p>
                  Solved something others will run into? Turn this ticket into
                  a draft help article. The title and resolution are filled in
                  for you to edit before review.
                </p>
                <Link
                  className="button secondary"
                  to={`/help/new?fromTicket=${id}`}
                >
                  Create draft article
                </Link>
              </section>
            )}
          <TicketCommunication
            refreshKey={resource.revision}
            liveKey={live.liveKey}
            onTyping={working ? signalTyping : undefined}
            colleaguesTyping={live.viewers
              .filter((viewer) => viewer.typing)
              .map((viewer) => viewer.displayName)}
            ticketId={id}
            requesterId={ticket.requesterId}
            cycles={history.cycles}
            onChanged={reload}
          />
          <TicketAttachments ticketId={id} refreshKey={resource.revision} liveKey={live.liveKey} />
          <section className="panel">
            <div className="list-heading">
              <h2>Work history</h2>
            </div>
            <TicketHistory
              history={history}
              renderWork={(cycle) => (
                <CycleSubtasks ticketId={id} cycle={cycle as SupportCycle} />
              )}
            />
          </section>
        </div>
        <aside id="ticket-information" className="detail-aside" aria-label="Ticket details">
          <TicketApprovals approvals={ticket.approvals} />
          <TicketSlaPanel
            key={ticket.updatedAt}
            ticket={ticket}
            canSetPriority={p.setPriority && !isTerminal(ticket.status)}
            onChanged={reload}
          />
          <TicketWatchers
            ticket={ticket}
            canManage={
              ticket.assignedManagerId === user.id ||
              ticket.assignedAgentId === user.id ||
              p.setPriority
            }
            onChanged={reload}
          />
          <TicketLinksPanel ticketId={id} liveKey={live.liveKey} onChanged={reload} />
          <RequesterTickets
            ticketId={id}
            requesterId={ticket.requesterId}
            basePath={admin ? '/admin/tickets' : '/work/tickets'}
            origin={admin ? 'admin' : 'all'}
            allPath={admin ? '/admin/tickets' : '/work/all'}
          />
          <section className="panel detail-body">
            <h2>Request information</h2>
            <dl className="metadata-grid">
              <div>
                <dt>Category</dt>
                <dd>
                  {ticket.category?.name ??
                    options.categories.find(
                      (item) => item.id === ticket.categoryId,
                    )?.name ??
                    'Name unavailable'}
                </dd>
              </div>
              <div>
                <dt>Affected regions</dt>
                <dd>
                  {ticket.allRegions
                    ? 'All regions'
                    : names(
                        ticket.affectedRegionIds,
                        ticket.affectedRegions ?? options.regions,
                      )}
                </dd>
              </div>
              <div>
                <dt>Affected departments</dt>
                <dd>
                  {ticket.allDepartments
                    ? 'All departments'
                    : names(
                        ticket.affectedDepartmentIds,
                        ticket.affectedDepartments ?? options.departments,
                      )}
                </dd>
              </div>
              <div>
                <dt>Tags</dt>
                <dd>{names(ticket.tagIds, ticket.tags ?? options.tags)}</dd>
              </div>
            </dl>
          </section>
          {user.role === 'MANAGER' && working && !isTerminal(ticket.status) && (
            <AiSuggestions
              key={ticket.updatedAt}
              ticket={ticket}
              permissions={p}
              canGenerate={ticket.assignedManagerId === user.id}
              enabled={false}
              onChanged={reload}
            />
          )}
          <section className="panel detail-body">
            <h2>Current responsibility</h2>
            <dl className="owner-list">
              <div>
                <dt>Responsible manager</dt>
                <dd>
                  {ticket.ownership.manager?.displayName ??
                    'Unassigned'}
                </dd>
              </div>
              <div>
                <dt>Primary team</dt>
                <dd>{ticket.ownership.team?.name ?? 'Unassigned'}</dd>
              </div>
              <div>
                <dt>Primary agent</dt>
                <dd>
                  {ticket.ownership.agent?.displayName ??
                    'Unassigned'}
                </dd>
              </div>
            </dl>
            {(p.assignAgent || p.transfer) && (
              <div className="ticket-actions">
                <ActionMenu label="Manage responsibility">
                  {' '}
                  {p.assignAgent && (
                    <button
                      className="button secondary"
                      disabled={busy}
                      onClick={() => setAction('assignment')}
                    >
                      Change assignment
                    </button>
                  )}
                  {p.transfer && (
                    <button
                      className="button secondary"
                      disabled={busy}
                      onClick={() => setAction('transfer')}
                    >
                      Transfer responsibility
                    </button>
                  )}
                </ActionMenu>
              </div>
            )}
          </section>
        </aside>
      </div>
      {action && (
        <TicketOperationForm
          action={action}
          ticket={ticket}
          operations={operations}
          userId={user.id}
          onClose={() => setAction(null)}
          onReload={reload}
          onDone={(left) => {
            toast.success('Ticket updated')
            if (action === 'take' && !left) navigate(location.pathname, { replace: true, state: { workOrigin: 'mine' } })
            if (left) navigate('/work/tickets', { replace: true })
            else reload()
          }}
        />
      )}
      {creating && (
        <SubtaskForm
          ticketId={ticket.id}
          teams={operations.subtaskTeams}
          canAssignTeam={p.assignTeam}
          canAssignAgent
          initialTeam={p.assignTeam ? null : ticket.assignedTeamId}
          save={(input) => createSubtask(id, input)}
          onClose={() => setCreating(false)}
          onReload={reload}
          onDone={() => {
            toast.success('Subtask created')
            reload()
          }}
        />
      )}
    </div></RefreshSurface>
  )
}
