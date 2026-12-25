import { useCallback, useState } from 'react'
import { UserPlus, X } from 'lucide-react'
import { toast } from 'sonner'
import api, { getApiErrorMessage } from '@/services/api'
import { useAppSelector } from '@/hooks/storeHooks'
import { useResource } from '@/hooks/useResource'
import type { TicketDetail } from '@/types/tickets'
import { canFollowTickets, getOwnLineManagers, type LineManager } from '@/services/lineManagers.service'
import { Avatar } from './Avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { useConfirm } from '@/components/ConfirmDialog'
import { Disclosure } from './patterns/DetailCard'
import { PersonSearch, type FoundPerson } from './patterns/PersonSearch'

const LIMIT = 10
type Person = { id: number; displayName: string; jobTitle: string | null; department: string | null }
type Candidate = Person & { lineManager: boolean }

export function TicketWatchers({
  ticket,
  canManage,
  onChanged,
  open: startOpen = false,
}: {
  ticket: TicketDetail
  canManage: boolean
  onChanged: () => void
  open?: boolean
}) {
  const me = useAppSelector((state) => state.auth.user?.id)
  const staff = useAppSelector((state) => state.auth.user?.role !== 'EMPLOYEE')
  const watchers = ticket.watchers ?? []
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [confirm, confirmDialog] = useConfirm()
  const open = !['CLOSED', 'CANCELLED', 'DECLINED'].includes(ticket.status)
  const requester = me === ticket.requesterId
  const canAdd = canManage && open && watchers.length < LIMIT
  const offerOwn = canAdd && requester
  const lineManagers = useResource(
    useCallback(async (signal: AbortSignal) => (offerOwn ? getOwnLineManagers(signal) : null), [offerOwn]),
  )
  const offerTheirs = canAdd && !requester
  const requesterManagers = useResource(
    useCallback(
      async (signal: AbortSignal) =>
        offerTheirs ? (await api.get<Person[]>(`/tickets/${ticket.id}/watchers/line-managers`, { signal })).data : [],
      [offerTheirs, ticket.id],
    ),
    0,
    watchers.length + 1,
  )
  const watching = new Set(watchers.map((entry) => entry.user.id))
  const own: { person: LineManager; primary: boolean }[] = lineManagers.data
    ? [
        ...(lineManagers.data.primary ? [{ person: lineManagers.data.primary, primary: true }] : []),
        ...lineManagers.data.secondary.map((person) => ({ person, primary: false })),
      ].filter(({ person }) => !watching.has(person.id) && person.status === 'ACTIVE')
    : []
  const theirs = (requesterManagers.data ?? []).filter((person) => !watching.has(person.id))
  const find = useCallback(
    async (search: string, signal: AbortSignal): Promise<FoundPerson[]> => {
      const people = (await api.get<Candidate[]>(`/tickets/${ticket.id}/watchers/candidates`, { params: { search }, signal })).data
      return people.map((person) => ({
        id: person.id,
        displayName: person.displayName,
        detail: [
          person.jobTitle,
          person.department,
          person.lineManager && (requester ? 'Your line manager' : 'Requester’s line manager'),
        ].filter(Boolean).join(' · ') || null,
      }))
    },
    [ticket.id, requester],
  )
  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try {
      await work()
      toast.success(done)
      onChanged()
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not update the followers.'))
      requesterManagers.reload()
    } finally {
      setBusy(false)
    }
  }
  const add = (person: Pick<Person, 'id' | 'displayName'>) =>
    run(async () => {
      await api.post(`/tickets/${ticket.id}/watchers`, { userId: person.id })
      setAdding(false)
    }, `${person.displayName} now follows this ticket.`)
  const addFromSearch = async (person: FoundPerson) => {
    if (
      requester &&
      !(await confirm({
        title: `Add ${person.displayName}?`,
        body: `${person.displayName}${person.detail ? ` (${person.detail})` : ''} will be able to read this whole ticket.`,
        confirmLabel: 'Add follower',
      }))
    )
      return
    await add(person)
  }
  const remove = async (userId: number, self: boolean, person: string) => {
    if (
      !(await confirm({
        title: self ? 'Stop following this ticket?' : `Remove ${person}?`,
        body: self
          ? staff
            ? 'You will no longer get its updates.'
            : 'You will no longer be able to open it or get its updates.'
          : `${person} will no longer follow this ticket or get its updates.`,
        confirmLabel: self ? 'Stop following' : 'Remove follower',
        destructive: true,
      }))
    )
      return
    await run(
      () => api.delete(`/tickets/${ticket.id}/watchers/${userId}`),
      self ? 'You stopped following this ticket.' : 'Follower removed.',
    )
  }
  if (!canManage && !watchers.length) return null
  return (
    <Disclosure title="Followers" titleId="ticket-watchers-heading" count={watchers.length} open={startOpen} className="ticket-watchers" tight>
      {confirmDialog}
      <p className="m-0 text-caption text-muted-foreground">They can read the ticket and get its updates. They can’t change it or reply.</p>
      {!!watchers.length && (
        <ul className="watcher-list m-0 grid list-none gap-1 p-0">
          {watchers.map((entry) => {
            const self = entry.user.id === me
            return (
              <li key={entry.user.id} className="flex min-h-11 min-w-0 items-center gap-2.5">
                <Avatar displayName={entry.user.displayName} size={26} />
                <span className="grid min-w-0 flex-1 text-small [overflow-wrap:anywhere]">
                  <strong className="font-medium">{self ? 'You' : entry.user.displayName}</strong>
                  {entry.addedBy && entry.addedBy.id !== entry.user.id && (
                    <span className="text-caption text-muted-foreground">
                      Added by {entry.addedBy.id === me ? 'you' : entry.addedBy.displayName}
                    </span>
                  )}
                </span>
                {(canManage || self) &&
                  (self ? (
                    <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => void remove(entry.user.id, true, entry.user.displayName)}>
                      Stop following
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-touch"
                      className="-mr-2.5"
                      disabled={busy}
                      aria-label={`Remove ${entry.user.displayName}`}
                      onClick={() => void remove(entry.user.id, false, entry.user.displayName)}
                    >
                      <X aria-hidden="true" />
                    </Button>
                  ))}
              </li>
            )
          })}
        </ul>
      )}
      {offerOwn && own.length > 0 && (
        <div className="line-manager-quick-pick grid gap-2" role="group" aria-label="Your line managers">
          {own.map(({ person, primary }) => {
            const allowed = canFollowTickets(person)
            return (
              <QuickAdd
                key={person.id}
                person={person}
                note={`${primary ? 'Your line manager' : 'Additional line manager'}${allowed ? '' : '. Admins can’t follow tickets'}`}
                disabled={busy || !allowed}
                onAdd={() => void add(person)}
              />
            )
          })}
        </div>
      )}
      {theirs.length > 0 && (
        <div className="line-manager-quick-pick grid gap-2" role="group" aria-label="The requester’s line managers">
          {theirs.map((person) => (
            <QuickAdd key={person.id} person={person} note="Requester’s line manager" disabled={busy} onAdd={() => void add(person)} />
          ))}
        </div>
      )}
      {canAdd &&
        (adding ? (
          <div className="watcher-add grid gap-2">
            {!requester && (
              <p className="m-0 text-caption text-muted-foreground">
                You can add the requester’s line managers, agents and managers. Only the requester can add other colleagues. They are
                told who you add.
              </p>
            )}
            <PersonSearch
              autoFocus
              label="Find a person to add as a follower"
              placeholder="Name or full email"
              emptyText={requester ? undefined : 'No matching people you can add.'}
              find={find}
              onPick={(person) => void addFromSearch(person)}
            />
            <Button variant="ghost" size="sm" type="button" className="justify-self-start" onClick={() => setAdding(false)}>
              Cancel
            </Button>
          </div>
        ) : (
          <Button variant="secondary" size="sm" type="button" className="justify-self-start" onClick={() => setAdding(true)}>
            <UserPlus aria-hidden="true" /> Add follower
          </Button>
        ))}
    </Disclosure>
  )
}

function QuickAdd({ person, note, disabled, onAdd }: { person: { displayName: string }; note: string; disabled: boolean; onAdd: () => void }) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={`Add line manager: ${person.displayName}`}
      onClick={onAdd}
      className="flex min-h-11 w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-lg border border-dashed border-input bg-transparent px-3 py-1.5 text-left text-foreground outline-none hover:border-primary focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
    >
      <Avatar displayName={person.displayName} size={26} />
      <span className="grid min-w-0 flex-1 text-small [overflow-wrap:anywhere]">
        <span className="font-medium">{person.displayName}</span>
        <span className="text-caption text-muted-foreground">{note}</span>
      </span>
      <Badge tone="info">Add</Badge>
    </button>
  )
}

export function FollowersCard(props: Parameters<typeof TicketWatchers>[0]) {
  if (!props.canManage && !props.ticket.watchers?.length) return null
  return (
    <Card className="min-w-0 overflow-hidden">
      <TicketWatchers {...props} open />
    </Card>
  )
}
