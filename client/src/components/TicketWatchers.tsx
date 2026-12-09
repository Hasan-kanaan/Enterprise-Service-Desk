import { useCallback, useState } from 'react'
import { Eye, UserPlus, X } from 'lucide-react'
import { toast } from 'sonner'
import api, { getApiErrorMessage } from '@/services/api'
import { useAppSelector } from '@/hooks/storeHooks'
import { useResource } from '@/hooks/useResource'
import { useDebouncedValue } from '@/hooks/usePagedList'
import type { TicketDetail } from '@/types/tickets'
import {
  canFollowTickets,
  getOwnLineManagers,
  type LineManager,
} from '@/services/lineManagers.service'

const LIMIT = 10
type Candidate = { id: number; displayName: string; department: string | null }

/**
 * People following the ticket. The requester and the people handling the
 * ticket add or remove them; a watcher can stop following at any time.
 */
export function TicketWatchers({
  ticket,
  canManage,
  onChanged,
}: {
  ticket: TicketDetail
  canManage: boolean
  onChanged: () => void
}) {
  const me = useAppSelector((state) => state.auth.user?.id)
  const watchers = ticket.watchers ?? []
  const [adding, setAdding] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const search = useDebouncedValue(text)
  const open = !['CLOSED', 'CANCELLED', 'DECLINED'].includes(ticket.status)
  const requester = me === ticket.requesterId
  const offerLineManagers = canManage && open && requester && watchers.length < LIMIT
  const lineManagers = useResource(
    useCallback(
      async (signal: AbortSignal) =>
        offerLineManagers ? getOwnLineManagers(signal) : null,
      [offerLineManagers],
    ),
  )
  const watching = new Set(watchers.map((w) => w.user.id))
  const quickPicks: { person: LineManager; primary: boolean }[] = lineManagers.data
    ? [
        ...(lineManagers.data.primary ? [{ person: lineManagers.data.primary, primary: true }] : []),
        ...lineManagers.data.secondary.map((person) => ({ person, primary: false })),
      ].filter(({ person }) => !watching.has(person.id) && person.status === 'ACTIVE')
    : []
  const candidates = useResource(
    useCallback(
      async (signal: AbortSignal) => {
        if (!adding || search.trim().length < 2) return []
        return (
          await api.get<Candidate[]>(`/tickets/${ticket.id}/watchers/candidates`, {
            params: { search: search.trim() },
            signal,
          })
        ).data
      },
      [adding, search, ticket.id],
    ),
  )
  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true)
    try {
      await work()
      toast.success(done)
      onChanged()
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not update watchers.'))
    } finally {
      setBusy(false)
    }
  }
  const add = (person: Pick<Candidate, 'id' | 'displayName'>) =>
    run(async () => {
      await api.post(`/tickets/${ticket.id}/watchers`, { userId: person.id })
      setText('')
      setAdding(false)
    }, `${person.displayName} now follows this ticket.`)
  const remove = (userId: number, self: boolean) =>
    run(
      () => api.delete(`/tickets/${ticket.id}/watchers/${userId}`),
      self ? 'You stopped following this ticket.' : 'Watcher removed.',
    )
  if (!canManage && !watchers.length) return null
  return (
    <section className="panel detail-body ticket-watchers" aria-labelledby="ticket-watchers-heading">
      <h2 id="ticket-watchers-heading">
        <Eye size={18} aria-hidden="true" /> Watchers
      </h2>
      <p className="small muted">
        Watchers can read this ticket and its conversation and get its updates. They cannot change it or reply.
      </p>
      {watchers.length ? (
        <ul className="watcher-list">
          {watchers.map((w) => {
            const self = w.user.id === me
            return (
              <li key={w.user.id}>
                <span>
                  <strong>{self ? 'You' : w.user.displayName}</strong>
                  {w.addedBy && w.addedBy.id !== w.user.id && (
                    <span className="small muted"> · added by {w.addedBy.id === me ? 'you' : w.addedBy.displayName}</span>
                  )}
                </span>
                {(canManage || self) && (
                  <button
                    type="button"
                    className={self ? 'button secondary' : 'icon-button'}
                    disabled={busy}
                    aria-label={self ? undefined : `Remove ${w.user.displayName}`}
                    onClick={() => void remove(w.user.id, self)}
                  >
                    {self ? 'Stop following' : <X size={16} />}
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="muted">No one else follows this ticket yet. Add your manager or a colleague so they can see its progress.</p>
      )}
      {offerLineManagers && !!quickPicks.length && (
        <div className="line-manager-quick-pick" aria-label="Your line managers">
          {quickPicks.map(({ person, primary }) => {
            const allowed = canFollowTickets(person)
            return (
              <button
                key={person.id}
                type="button"
                className="button secondary"
                disabled={busy || !allowed}
                title={allowed ? undefined : "Admins can't follow tickets"}
                onClick={() => void add(person)}
              >
                <UserPlus size={16} aria-hidden="true" />
                {primary ? 'Add my line manager' : 'Add'}: {person.displayName}
              </button>
            )
          })}
        </div>
      )}
      {canManage && open && watchers.length < LIMIT && (
        adding ? (
          <div className="watcher-add">
            <label className="field">
              Find a person
              <input
                aria-label="Find a person to add as a watcher"
                value={text}
                maxLength={100}
                autoFocus
                placeholder="Name or full email address"
                onChange={(event) => setText(event.target.value)}
              />
            </label>
            {search.trim().length >= 2 && (
              <ul className="watcher-candidates" aria-label="Matching people">
                {(candidates.data ?? []).map((person) => (
                  <li key={person.id}>
                    <button type="button" disabled={busy} onClick={() => void add(person)}>
                      <strong>{person.displayName}</strong>{person.department && <span className="small muted"> · {person.department}</span>}
                    </button>
                  </li>
                ))}
                {!candidates.loading && !candidates.data?.length && (
                  <li className="muted small">No matching people.</li>
                )}
              </ul>
            )}
            <button type="button" className="text-button" onClick={() => setAdding(false)}>
              Cancel
            </button>
          </div>
        ) : (
          <button type="button" className="button secondary" onClick={() => setAdding(true)}>
            <UserPlus size={16} aria-hidden="true" /> Add watcher
          </button>
        )
      )}
    </section>
  )
}
