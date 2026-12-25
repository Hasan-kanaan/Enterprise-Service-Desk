import { getApiErrorMessage, getApiStatus, isServerUnreachable } from '@/services/api'
import { Plus } from 'lucide-react'
import { KnowledgeSuggestionPanel } from '@/components/KnowledgeSuggestionPanel'
import { RefreshSurface } from '@/components/RefreshSurface'
import { ActionMenu, ActionMenuItem } from '@/components/ActionMenu'
import { TakeTicketDialog } from '@/components/TakeTicketDialog'
import { TicketArticle } from '@/components/TicketArticle'
import { TicketAttachments } from '@/components/Attachments'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { workOrigin, workPaths, workLabels } from '@/types/workNavigation'
import { toast } from 'sonner'
import { useAppSelector } from '@/hooks/storeHooks'
import { TicketRatingPanel } from '@/components/TicketRatingPanel'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { useResource } from '@/hooks/useResource'
import { useTakeSubtask, useTakeTicket } from '@/hooks/useTake'
import { getTicket, getTicketChanges, getTicketOptions, updateTicket } from '@/services/tickets.service'
import { getSupportHistory, getTicketOperations, createSubtask } from '@/services/operations.service'
import { declineCategoryLabels, followsAnother, formatDate, isTerminal } from '@/types/ticketPresentation'
import { TicketForm } from '@/components/TicketForm'
import { TicketAnswers } from '@/components/TicketAnswers'
import { TicketAtAGlance } from '@/components/TicketAtAGlance'
import { TicketWatchers } from '@/components/TicketWatchers'
import { TicketApprovals } from '@/components/TicketApprovals'
import { TicketLinksPanel } from '@/components/TicketLinks'
import { TicketChanges } from '@/components/TicketChanges'
import { editableValues, isFieldConflict } from '@/services/ticketEdits.service'
import { TicketEvents } from '@/components/TicketEvents'
import { CurrentNotice } from '@/components/CurrentNotice'
import { OperationDialog } from '@/components/OperationDialog'
import { ConfirmText } from '@/components/patterns/ConfirmText'
import { undoMerge } from '@/services/ticketLinks.service'
import { TicketHistory } from '@/components/TicketHistory'
import { TicketCommunication, type CommunicationKind } from '@/components/TicketCommunication'
import { CycleSubtasks } from '@/components/CycleSubtasks'
import type { SupportCycle } from '@/types/operations'
import { SubtaskForm } from '@/components/SubtaskForm'
import { SlaBadge } from '@/components/SlaBadge'
import { TicketOperationForm, type TicketAction } from '@/components/TicketOperationForm'
import { ErrorState, LoadingState, StatusBadge } from '@/components/TicketUI'
import { TicketPresenceBar } from '@/components/TicketPresenceBar'
import { useEditingSignal, useTicketLive, useTypingSignal } from '@/hooks/useTicketLive'
import { RequesterTickets } from '@/components/RequesterTickets'
import { BackLink } from '@/components/patterns/BackLink'
import { DetailCard, Disclosure } from '@/components/patterns/DetailCard'
import { Notice, type NoticeTone } from '@/components/patterns/Notice'
import { PageHeader } from '@/components/patterns/PageHeader'
import { SegmentedControl } from '@/components/patterns/SegmentedControl'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { cn } from '@/lib/utils'

const operationDone: Record<TicketAction, string> = {
  assignment: 'Assignment changed',
  status: 'Status changed',
  close: 'Ticket closed',
  reopen: 'Ticket reopened',
  decline: 'Request declined',
}
type PhoneTab = CommunicationKind | 'details'

export function OperationalTicketPage() {
  const id = Number(useParams().ticketId)
  if (!Number.isSafeInteger(id) || id <= 0) return <p>Ticket not found.</p>
  return <OperationalTicket key={id} id={id} />
}

function OperationalTicket({ id }: { id: number }) {
  const user = useAppSelector((state) => state.auth.user)!
  const navigate = useNavigate()
  const location = useLocation()
  const phone = useMediaQuery('(max-width: 639px)')
  const [phoneTab, setPhoneTab] = useState<PhoneTab>('messages')
  const [notesAllowed, setNotesAllowed] = useState(false)
  const admin = user.role === 'ADMIN' || user.role === 'SUPER_ADMIN'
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
  const changes = useResource(
    useCallback((signal: AbortSignal) => getTicketChanges(id, signal), [id]),
    0,
    live.liveKey,
  )
  const loaded = resource.data
  const fromUnassigned =
    !origin && loaded?.ticket.status === 'NEW' && loaded.ticket.assignedTeamId === null && loaded.operations.permissions.assign
  useEffect(() => {
    if (fromUnassigned) navigate({ pathname: location.pathname, hash: location.hash }, { replace: true, state: { workOrigin: 'unassigned' } })
  }, [fromUnassigned, navigate, location.pathname, location.hash])
  const signalEditing = useEditingSignal(id)
  const [editing, setEditing] = useState(false)
  const [action, setAction] = useState<TicketAction | null>(null)
  const [creating, setCreating] = useState(false)
  const [separating, setSeparating] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const reload = () => {
    setEditing(false)
    setAction(null)
    setCreating(false)
    setSeparating(false)
    setError(undefined)
    resource.reload()
    changes.reload()
  }
  const myTeams = resource.data?.operations.myTeams ?? []
  const taking = useTakeTicket(myTeams, reload, () => {
    if (origin === 'unassigned') navigate(location.pathname, { replace: true, state: { workOrigin: 'mine' } })
  })
  const takingSubtask = useTakeSubtask(myTeams, reload)
  const [kept, setKept] = useState(resource.data)
  if (resource.data && resource.data !== kept) setKept(resource.data)
  const data = resource.data ?? (editing && ![403, 404].includes(getApiStatus(resource.error) ?? 0) ? kept : undefined)
  const latest = useMemo(() => data && editableValues(data.ticket), [data])
  const back = (
    <BackLink to={origin ? workPaths[origin] : '/dashboard'}>{origin ? `Back to ${workLabels[origin]}` : 'Back to Dashboard'}</BackLink>
  )
  if (resource.loading && !data) return <LoadingState variant="detail" label="Loading ticket workspace..." />
  if (!data || !latest)
    return (
      <div className="grid gap-6">
        {back}
        <ErrorState title="Ticket unavailable" error={resource.error} onRetry={reload} />
      </div>
    )
  const { ticket, operations, history, options } = data
  const p = operations.permissions
  const merged = followsAnother(ticket)
  const mergedTickets = ticket.mergedTickets ?? []
  const working = ticket.staffAccess !== 'VIEWING'
  const terminal = isTerminal(ticket.status)
  const current = history.cycles.find((cycle) => cycle.isCurrent)
  const cycle = ticket.currentCycle
  const waitingButton = busy || resource.loading || taking.busyId !== null
  const support = working && (user.role === 'AGENT' || user.role === 'MANAGER')
  const names = (ids: number[], items: { id: number; name: string }[]) =>
    ids.map((value) => items.find((item) => item.id === value)?.name ?? 'Name unavailable').join(', ')
  const statuses = p.statuses.filter((status) => status !== 'CLOSED')
  const canAssignFirst = p.assign && ticket.assignedAgentId === null
  const requesterName = ticket.requester?.displayName
  const watchers = ticket.watchers?.length ?? 0
  const audience = `${requesterName ?? 'The requester'}${watchers ? ` and ${watchers} follower${watchers === 1 ? '' : 's'}` : ''}`

  const messages: string[] = []
  let tone: NoticeTone = 'neutral'
  if (ticket.requesterStatus === 'INACTIVE' && !ticket.anonymizedAt) {
    messages.push('The requester’s account is inactive, so they can’t reply.')
    tone = 'warning'
  }
  if (ticket.anonymizedAt)
    messages.push(
      `Anonymized under the retention policy on ${formatDate(ticket.anonymizedAt)}. The conversation, notes, files and names were removed. Category, dates, response times and team stay for reporting.`,
    )
  if (!working)
    messages.push(admin ? 'Administrators can read tickets but not change them.' : 'This request waits for approval. You can read it, but not change it yet.')
  else if (terminal)
    messages.push(
      ticket.status === 'DECLINED'
        ? 'This ticket is read-only. It was declined and can’t be reopened.'
        : p.reopen
          ? 'This ticket is read-only. Reopen it to work on it again.'
          : 'This ticket is read-only.',
    )

  const target = { id, title: ticket.title, assignedTeamId: ticket.assignedTeamId, assignedTeam: ticket.ownership.team }
  const wide = 'max-sm:min-h-11 max-sm:flex-1'
  const primary = p.take ? (
    <Button className={wide} disabled={waitingButton} onClick={() => taking.take(target)}>
      {taking.busyId === id ? 'Taking…' : 'Take it'}
    </Button>
  ) : statuses.length > 0 ? (
    <Button className={wide} disabled={waitingButton} onClick={() => setAction('status')}>Change status</Button>
  ) : p.close ? (
    <Button className={wide} disabled={waitingButton} onClick={() => setAction('close')}>Close ticket</Button>
  ) : canAssignFirst ? (
    <Button className={wide} disabled={waitingButton} onClick={() => setAction('assignment')}>Assign</Button>
  ) : null
  const assignSecond = p.take && canAssignFirst
  const hasSecondary = p.decline || p.reopen || assignSecond
  const secondary = (
    <>
      {p.decline && <Button variant="destructive" disabled={waitingButton} onClick={() => setAction('decline')}>Decline</Button>}
      {p.reopen && <Button variant="secondary" disabled={waitingButton} onClick={() => setAction('reopen')}>Reopen ticket</Button>}
      {assignSecond && <Button variant="secondary" disabled={waitingButton} onClick={() => setAction('assignment')}>Assign</Button>}
    </>
  )
  const details = phone && phoneTab !== 'details'
  const talking = phone && phoneTab === 'details'

  return (
    <RefreshSurface busy={!!(resource.loading && resource.data)}>
      <div className="ticket-detail grid gap-6 max-sm:gap-4">
        <div className="grid gap-4">
          {back}
          <PageHeader
            title={ticket.title}
            description={
              <span className="flex flex-wrap items-center gap-2">
                <StatusBadge status={ticket.status} />
                {!terminal && <SlaBadge sla={ticket.sla?.current} />}
                <span>
                  #{id} · {requesterName ? `${requesterName} · ` : ''}Opened {formatDate(ticket.createdAt, true)}
                </span>
              </span>
            }
            actions={
              (primary || hasSecondary) && (
                <div className="primary-ticket-actions flex flex-wrap items-center gap-2 max-sm:w-full">
                  {phone && primary ? (
                    <>
                      {primary}
                      {hasSecondary && (
                        <ActionMenu label="More ticket actions" heading={`#${id} · ${ticket.title}`}>
                          {p.reopen && <ActionMenuItem disabled={waitingButton} onClick={() => setAction('reopen')}>Reopen ticket</ActionMenuItem>}
                          {assignSecond && <ActionMenuItem disabled={waitingButton} onClick={() => setAction('assignment')}>Assign</ActionMenuItem>}
                          {p.decline && <ActionMenuItem destructive disabled={waitingButton} onClick={() => setAction('decline')}>Decline</ActionMenuItem>}
                        </ActionMenu>
                      )}
                    </>
                  ) : (
                    <>
                      {secondary}
                      {primary}
                    </>
                  )}
                </div>
              )
            }
          />
          <TicketPresenceBar viewers={live.viewers} />
          {merged && ticket.mergedInto && (
            <Notice
              tone="info"
              role="status"
              className="merged-notice"
              action={
                p.unmerge && (
                  <Button variant="secondary" size="sm" className="max-sm:min-h-11" disabled={waitingButton} onClick={() => setSeparating(true)}>
                    Not a duplicate
                  </Button>
                )
              }
            >
              Merged into{' '}
              <Link className="font-medium text-primary" to={`${admin ? '/admin' : '/work'}/tickets/${ticket.mergedInto.id}`}>
                #{ticket.mergedInto.id} {ticket.mergedInto.title}
              </Link>
              . Work on that ticket. {requesterName ?? 'The requester'} still writes and reads here.
            </Notice>
          )}
          {!merged && <CurrentNotice ticket={ticket} viewer="support" />}
          {messages.length > 0 && (
            <Notice
              tone={tone}
              role={tone === 'warning' ? 'alert' : undefined}
              className={cn('ticket-notice', !working && 'read-only-banner')}
            >
              {messages.map((text) => <p key={text} className="m-0 not-first:mt-1">{text}</p>)}
            </Notice>
          )}
        </div>
        {phone && (
          <SegmentedControl<PhoneTab>
            label="Show"
            className="!flex w-full"
            value={phoneTab === 'internal-notes' && !notesAllowed ? 'messages' : phoneTab}
            options={[
              ['messages', 'Conversation'] as const,
              ...(notesAllowed ? [['internal-notes', 'Notes'] as const] : []),
              ['details', 'Details'] as const,
            ]}
            onChange={setPhoneTab}
          />
        )}
        <div className="grid items-start gap-6 max-sm:gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="grid min-w-0 gap-5 max-sm:gap-4">
            {(ticket.status === 'RESOLVED' || ticket.status === 'CLOSED') && !details && (
              <DetailCard
                title={ticket.status === 'RESOLVED' ? 'Resolved' : 'Closed'}
                titleId="ticket-result"
                className="ticket-result"
              >
                <div className="grid gap-1">
                  {cycle?.resolutionSummary && (
                    <p className="m-0 text-body whitespace-pre-wrap [overflow-wrap:anywhere]">{cycle.resolutionSummary}</p>
                  )}
                  {cycle?.endedAt && (
                    <p className="m-0 text-caption text-muted-foreground">
                      {cycle.outcome === 'RESOLVED' ? 'Resolved' : 'Ended'}
                      {cycle.endedBy ? ` by ${cycle.endedBy.displayName}` : ''}, {formatDate(cycle.endedAt, true)}
                    </p>
                  )}
                </div>
                <TicketRatingPanel ticketId={id} refreshKey={resource.revision} liveKey={live.liveKey} />
              </DetailCard>
            )}
            {ticket.status === 'DECLINED' && cycle && !details && (
              <DetailCard title="Declined" titleId="ticket-result" className="ticket-result">
                <div className="grid gap-1">
                  <p className="m-0 text-body whitespace-pre-wrap [overflow-wrap:anywhere]">{cycle.declineReason ?? '—'}</p>
                  <p className="m-0 text-caption text-muted-foreground">
                    {cycle.declineCategory ? `${declineCategoryLabels[cycle.declineCategory]} · ` : ''}
                    {cycle.endedBy ? `${cycle.endedBy.displayName}, ` : ''}{formatDate(cycle.endedAt, true)}
                  </p>
                </div>
              </DetailCard>
            )}
            <div className="min-w-0" hidden={details}>
              {editing ? (
                <div className="grid gap-3">
                  {!resource.data && (
                    <Notice tone="warning" role="status">{isServerUnreachable(resource.error) ? 'Can’t reach the server right now.' : 'The latest version could not be loaded.'} Your text is still here.</Notice>
                  )}
                  {!!error && <ErrorState error={error} onRetry={getApiStatus(error) === 409 ? reload : undefined} />}
                  <TicketForm
                    existingReferences={ticket}
                    existingForm={ticket.form}
                    initial={latest}
                    latest={latest}
                    changes={changes.data?.items}
                    viewers={live.viewers}
                    onEditingField={signalEditing}
                    options={options}
                    submitLabel="Save changes"
                    locked={!p.edit || getApiStatus(error) === 409}
                    onCancel={() => {
                      setEditing(false)
                      setError(undefined)
                    }}
                    onSaveChanges={async (edit) => {
                      setBusy(true)
                      setError(undefined)
                      try {
                        await updateTicket(id, edit)
                        toast.success('Ticket updated')
                        reload()
                      } catch (failure) {
                        if (isFieldConflict(failure)) {
                          toast.warning(getApiErrorMessage(failure, ''))
                          void changes.refresh()
                          await resource.refresh()
                          return
                        }
                        setError(failure)
                        toast.error(getApiErrorMessage(failure, 'Could not save the ticket. Please try again.'))
                      } finally {
                        setBusy(false)
                      }
                    }}
                  />
                </div>
              ) : (
                <DetailCard
                  title="Request"
                  titleId="ticket-request"
                  actions={
                    p.edit && (
                      <Button
                        variant="link"
                        onClick={() => {
                          setError(undefined)
                          setEditing(true)
                        }}
                      >
                        Edit details
                      </Button>
                    )
                  }
                >
                  <p className="description m-0 text-body whitespace-pre-wrap [overflow-wrap:anywhere]">{ticket.description}</p>
                  <TicketAnswers ticket={ticket} />
                  <TicketAttachments ticketId={id} refreshKey={resource.revision} liveKey={live.liveKey} />
                </DetailCard>
              )}
            </div>
            {support && !details && <KnowledgeSuggestionPanel ticketId={id} canGenerate={!terminal && !merged} />}
            <div className="min-w-0" hidden={talking}>
              <TicketCommunication
                refreshKey={resource.revision}
                liveKey={live.liveKey}
                onTyping={working ? signalTyping : undefined}
                colleaguesTyping={live.viewers.filter((viewer) => viewer.typing).map((viewer) => viewer.displayName)}
                ticketId={id}
                requesterId={ticket.requesterId}
                audience={audience}
                readOnlyText={terminal ? `This ticket is ${ticket.status.toLowerCase()}, so nobody can reply.` : undefined}
                cycles={history.cycles}
                onChanged={reload}
                hideTabs={phone}
                tab={phone ? (phoneTab === 'internal-notes' ? 'internal-notes' : 'messages') : undefined}
                onNotesAccess={setNotesAllowed}
                requesterName={requesterName}
                mergedTickets={mergedTickets.filter((item) => !isTerminal(item.status))}
              />
            </div>
            {!details && history.subtasksAccess !== 'NONE' && (
              <Card role="region" aria-labelledby="ticket-subtasks" className="min-w-0 overflow-hidden">
                <div className="flex min-h-14 flex-wrap items-center justify-between gap-2 px-6 py-3 max-sm:px-4">
                  <h2 id="ticket-subtasks" className="m-0 text-h2">Subtasks</h2>
                  {p.createSubtask && (
                    <Button variant="secondary" size="sm" disabled={busy} onClick={() => setCreating(true)}>
                      <Plus aria-hidden="true" />Create subtask
                    </Button>
                  )}
                </div>
                {current && (current.subtasks?.length || current.subtasksHasMore) ? (
                  <div className="border-t border-border"><CycleSubtasks ticketId={id} cycle={current} taking={p.assign ? takingSubtask : undefined} /></div>
                ) : (
                  <p className="m-0 px-6 pb-5 text-small text-muted-foreground max-sm:px-4">No subtasks.</p>
                )}
              </Card>
            )}
            {!details && (
              <Card className="min-w-0 divide-y divide-border overflow-hidden">
                <Disclosure title="Work history" titleId="ticket-history">
                  <TicketHistory
                    history={history}
                    renderWork={(item) =>
                      !!((item as SupportCycle).subtasks?.length || (item as SupportCycle).subtasksHasMore) && (
                        <div className="overflow-hidden rounded-lg border border-border">
                          <CycleSubtasks ticketId={id} cycle={item as SupportCycle} />
                        </div>
                      )
                    }
                  />
                </Disclosure>
                <TicketEvents ticketId={id} refreshKey={resource.revision} liveKey={live.liveKey} />
                {changes.data && <TicketChanges ticketId={id} changes={changes.data} />}
              </Card>
            )}
          </div>
          <aside id="ticket-information" className="detail-aside grid min-w-0 gap-5 max-sm:order-first max-sm:gap-4" aria-label="Ticket details" hidden={details}>
            <TicketAtAGlance
              ticket={ticket}
              category={
                ticket.category?.name ?? options.categories.find((item) => item.id === ticket.categoryId)?.name ?? 'Name unavailable'
              }
              regions={ticket.allRegions ? 'All regions' : names(ticket.affectedRegionIds, ticket.affectedRegions ?? options.regions)}
              departments={
                ticket.allDepartments ? 'All departments' : names(ticket.affectedDepartmentIds, ticket.affectedDepartments ?? options.departments)
              }
              tags={names(ticket.tagIds ?? [], ticket.tags ?? options.tags)}
              canSetPriority={p.setPriority && !terminal}
              onChanged={reload}
              ownerActions={
                p.assign && (
                  <Button
                    variant="link"
                    className="max-sm:-my-3 max-sm:min-h-11"
                    aria-label="Change team or agent"
                    disabled={waitingButton}
                    onClick={() => setAction('assignment')}
                  >
                    Change
                  </Button>
                )
              }
            />
            <TicketApprovals approvals={ticket.approvals} />
            {!admin && <TicketArticle ticketId={id} title={ticket.title} refreshKey={resource.revision} liveKey={live.liveKey} />}
            <Card className="min-w-0 divide-y divide-border overflow-hidden">
              <TicketWatchers
                ticket={ticket}
                canManage={support || ticket.requesterId === user.id}
                onChanged={reload}
              />
              {mergedTickets.length > 0 && (
                <Disclosure title="Merged tickets" label="Merged tickets" count={mergedTickets.length} open className="merged-tickets" tight>
                  <ul className="m-0 grid list-none gap-3 p-0">
                    {mergedTickets.map((item) => (
                      <li key={item.id} className="grid min-w-0 justify-items-start gap-1 text-small [overflow-wrap:anywhere]">
                        <Link className="font-medium text-primary no-underline hover:underline" to={`${admin ? '/admin' : '/work'}/tickets/${item.id}`}>
                          #{item.id} {item.title}
                        </Link>
                        <span className="flex flex-wrap items-center gap-2 text-caption text-muted-foreground">
                          {item.requester.displayName} <StatusBadge status={item.status} />
                        </span>
                      </li>
                    ))}
                  </ul>
                </Disclosure>
              )}
              <TicketLinksPanel ticketId={id} canMerge={p.assign} liveKey={live.liveKey} onChanged={reload} />
              <RequesterTickets
                ticketId={id}
                requesterId={ticket.requesterId}
                basePath={admin ? '/admin/tickets' : '/work/tickets'}
                origin={admin ? 'admin' : 'all'}
                allPath={admin ? '/admin/tickets' : '/work/all'}
              />
            </Card>
          </aside>
        </div>
        {action && (
          <TicketOperationForm
            action={action}
            ticket={ticket}
            statuses={statuses}
            onClose={() => setAction(null)}
            onReload={reload}
            onDone={() => {
              toast.success(operationDone[action])
              reload()
            }}
          />
        )}
        <TakeTicketDialog taking={taking} myTeams={myTeams} />
        {separating && ticket.mergedInto && (
          <OperationDialog
            size="confirm"
            title="Not a duplicate?"
            submitLabel="Separate them"
            busyLabel="Separating…"
            onClose={() => setSeparating(false)}
            onReload={reload}
            onDone={() => {
              toast.success(`Ticket #${id} is on its own again`)
              reload()
            }}
            submit={() => undoMerge(id)}
          >
            <ConfirmText>
              Ticket #{id} goes back to its team and is worked on separately from #{ticket.mergedInto.id}. {requesterName ?? 'The requester'} is told.
            </ConfirmText>
          </OperationDialog>
        )}
        {creating && (
          <SubtaskForm
            ticketId={ticket.id}
            teams={operations.subtaskTeams}
            save={(input) => createSubtask(id, input)}
            onClose={() => setCreating(false)}
            onReload={reload}
            onDone={() => {
              toast.success('Subtask created')
              reload()
            }}
          />
        )}
      </div>
    </RefreshSurface>
  )
}
