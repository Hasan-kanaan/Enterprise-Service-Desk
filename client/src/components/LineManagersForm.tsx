import { useCallback, useState } from 'react'
import { X } from 'lucide-react'
import api from '@/services/api'
import { useResource } from '@/hooks/useResource'
import { useDebouncedValue } from '@/hooks/usePagedList'
import { AdminDialog } from './AdminDialog'
import { Modal } from './Modal'
import { ErrorState, LoadingState } from './TicketUI'
import {
  getLineManagers,
  MAX_ADDITIONAL_LINE_MANAGERS,
  replaceLineManagers,
  type LineManager,
  type LineManagers,
} from '@/services/lineManagers.service'
import type { Account } from '@/types/administration'

const roleLabel = (role: string) =>
  role.replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, (l) => l.toUpperCase())

function PersonLine({ person }: { person: LineManager }) {
  return (
    <span>
      <strong>{person.displayName}</strong>
      <span className="small muted">
        {' '}· {person.jobTitle ?? roleLabel(person.role)}
        {person.status === 'INACTIVE' && ' · Inactive'}
      </span>
    </span>
  )
}

/**
 * Who a person reports to in the company: one primary line manager and up to
 * five additional ones. Separate from support teams and grants no ticket
 * access. Admins see an admin account's line managers read-only.
 */
export function LineManagersForm({
  account,
  editable,
  onClose,
  onDone,
  onReload,
}: {
  account: Account
  editable: boolean
  onClose: () => void
  onDone: () => void
  onReload: () => void
}) {
  const current = useResource(
    useCallback((signal: AbortSignal) => getLineManagers(account.id, signal), [account.id]),
  )
  const title = `Line managers of ${account.displayName}`
  if (!current.data)
    return (
      <Modal title={title} onClose={onClose} presentation="drawer">
        {current.error ? (
          <ErrorState error={current.error} resourceName="line managers" onRetry={current.reload} />
        ) : (
          <LoadingState variant="form" label="Loading line managers..." />
        )}
      </Modal>
    )
  if (!editable)
    return (
      <Modal title={title} onClose={onClose} presentation="drawer">
        <ReadOnlyLineManagers managers={current.data} />
        <p className="quiet-note mt-2">
          Only the super admin changes the line managers of administrator accounts.
        </p>
      </Modal>
    )
  return (
    <LineManagersEditor
      account={account}
      initial={current.data}
      title={title}
      onClose={onClose}
      onDone={onDone}
      onReload={onReload}
    />
  )
}

export function ReadOnlyLineManagers({ managers }: { managers: LineManagers }) {
  if (!managers.primary && !managers.secondary.length)
    return <p className="muted">No line manager set.</p>
  return (
    <dl className="metadata-grid">
      <div>
        <dt>Primary line manager</dt>
        <dd>{managers.primary ? <PersonLine person={managers.primary} /> : 'Not set'}</dd>
      </div>
      {!!managers.secondary.length && (
        <div>
          <dt>Additional line managers</dt>
          <dd>
            <ul className="watcher-list">
              {managers.secondary.map((p) => (
                <li key={p.id}><PersonLine person={p} /></li>
              ))}
            </ul>
          </dd>
        </div>
      )}
    </dl>
  )
}

function LineManagersEditor({
  account,
  initial,
  title,
  onClose,
  onDone,
  onReload,
}: {
  account: Account
  initial: LineManagers
  title: string
  onClose: () => void
  onDone: () => void
  onReload: () => void
}) {
  const [primary, setPrimary] = useState<LineManager | null>(initial.primary)
  const [additional, setAdditional] = useState<LineManager[]>(initial.secondary)
  const [text, setText] = useState('')
  const search = useDebouncedValue(text)
  const chosen = new Set([account.id, primary?.id, ...additional.map((p) => p.id)])
  const results = useResource(
    useCallback(
      async (signal: AbortSignal) => {
        if (search.trim().length < 2) return []
        return (
          await api.get<{ items: LineManager[] }>('/users', {
            params: { search: search.trim(), status: 'ACTIVE', limit: 8 },
            signal,
          })
        ).data.items
      },
      [search],
    ),
  )
  const full = additional.length >= MAX_ADDITIONAL_LINE_MANAGERS
  const ids = (list: LineManager[]) => list.map((p) => p.id).sort().join(',')
  const changed =
    (primary?.id ?? null) !== (initial.primary?.id ?? null) ||
    ids(additional) !== ids(initial.secondary)
  const makePrimary = (person: LineManager) => {
    const rest = additional.filter((p) => p.id !== person.id)
    // The previous primary stays on as an additional line manager when there's
    // room, unless they've been deactivated (a changed link must be active).
    const keep =
      primary?.status === 'ACTIVE' && rest.length < MAX_ADDITIONAL_LINE_MANAGERS
    setAdditional(keep && primary ? [...rest, primary] : rest)
    setPrimary(person)
    setText('')
  }
  return (
    <AdminDialog
      presentation="drawer"
      title={title}
      onClose={onClose}
      onDone={onDone}
      onReload={onReload}
      valid={changed}
      submit={() =>
        replaceLineManagers(account.id, {
          primaryId: primary?.id ?? null,
          secondaryIds: additional.map((p) => p.id),
        })
      }
    >
      <p className="quiet-note">
        Who {account.displayName} reports to in the company. This is separate from support
        teams and gives no access to their tickets.
      </p>
      <fieldset className="people-picker">
        <legend>Primary line manager</legend>
        {primary ? (
          <ul className="watcher-list">
            <li>
              <PersonLine person={primary} />
              <button type="button" className="icon-button" aria-label={`Remove ${primary.displayName} as primary line manager`} onClick={() => setPrimary(null)}>
                <X size={16} />
              </button>
            </li>
          </ul>
        ) : (
          <p className="muted">No primary line manager.</p>
        )}
      </fieldset>
      <fieldset className="people-picker">
        <legend>Additional line managers ({additional.length} of {MAX_ADDITIONAL_LINE_MANAGERS})</legend>
        {additional.length ? (
          <ul className="watcher-list">
            {additional.map((person) => (
              <li key={person.id}>
                <PersonLine person={person} />
                <span className="button-row">
                  {person.status === 'ACTIVE' && (
                    <button type="button" className="text-button" onClick={() => makePrimary(person)}>
                      Make primary
                    </button>
                  )}
                  <button type="button" className="icon-button" aria-label={`Remove ${person.displayName}`} onClick={() => setAdditional(additional.filter((p) => p.id !== person.id))}>
                    <X size={16} />
                  </button>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">None.</p>
        )}
      </fieldset>
      <label className="field">
        Find an active person
        <input
          aria-label="Find a line manager"
          value={text}
          maxLength={120}
          placeholder="Name or email"
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      {search.trim().length >= 2 && (
        <ul className="watcher-candidates" aria-label="Matching people">
          {(results.data ?? [])
            .filter((person) => !chosen.has(person.id))
            .map((person) => (
              <li key={person.id} className="line-manager-candidate">
                <PersonLine person={person} />
                <span className="button-row">
                  <button type="button" className="text-button" onClick={() => makePrimary(person)}>
                    Set as primary
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    disabled={full}
                    title={full ? `At most ${MAX_ADDITIONAL_LINE_MANAGERS} additional line managers` : undefined}
                    onClick={() => {
                      setAdditional([...additional, person])
                      setText('')
                    }}
                  >
                    Add as additional
                  </button>
                </span>
              </li>
            ))}
          {!results.loading && !(results.data ?? []).some((p) => !chosen.has(p.id)) && (
            <li className="muted small">No matching active people.</li>
          )}
        </ul>
      )}
    </AdminDialog>
  )
}
