import { useCallback, useState, type ReactNode } from 'react'
import { UserRound, X } from 'lucide-react'
import api from '@/services/api'
import { useResource } from '@/hooks/useResource'
import { useDebouncedValue } from '@/hooks/usePagedList'
import { AdminDialog } from './AdminDialog'
import { Avatar } from './Avatar'
import { Modal } from './Modal'
import { ErrorState, LoadingState } from './TicketUI'
import { SearchInput } from './patterns/SearchInput'
import { Button } from './ui/button'
import {
  getLineManagers,
  MAX_ADDITIONAL_LINE_MANAGERS,
  replaceLineManagers,
  type LineManager,
  type LineManagers,
} from '@/services/lineManagers.service'
import { roleLabel, type Account } from '@/types/administration'

function PersonLine({ person }: { person: LineManager }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <Avatar displayName={person.displayName} size={28} />
      <span className="grid min-w-0">
        <strong className="truncate text-small font-medium">{person.displayName}</strong>
        <span className="truncate text-caption text-muted-foreground">
          {person.jobTitle ?? roleLabel(person.role)}
          {person.status === 'INACTIVE' && ' · Inactive'}
        </span>
      </span>
    </span>
  )
}

function PersonSlot({ person, children }: { person: LineManager; children?: ReactNode }) {
  return (
    <li className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface-2 py-2 pr-1 pl-3">
      <PersonLine person={person} />
      {children && <span className="flex shrink-0 items-center gap-1">{children}</span>}
    </li>
  )
}

function EmptySlot({ children }: { children: ReactNode }) {
  return (
    <p className="m-0 flex items-center gap-2.5 rounded-lg border border-dashed border-input px-3 py-3 text-small text-muted-foreground">
      <UserRound className="size-4 shrink-0 text-subtle-foreground" aria-hidden="true" />
      {children}
    </p>
  )
}

function Slots({ title, count, children }: { title: string; count?: string; children: ReactNode }) {
  return (
    <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0">
      <legend className="mb-2 flex w-full items-baseline justify-between gap-2 p-0 text-label">
        {title}
        {count && <span className="text-caption font-normal text-muted-foreground">{count}</span>}
      </legend>
      {children}
    </fieldset>
  )
}

const subtitle = (account: Account) => `${account.displayName} · ${account.jobTitle ?? roleLabel(account.role)}`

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
  const title = 'Line managers'
  if (!current.data)
    return (
      <Modal title={title} description={subtitle(account)} onClose={onClose} presentation="drawer">
        {current.error ? (
          <ErrorState error={current.error} resourceName="line managers" onRetry={current.reload} />
        ) : (
          <LoadingState variant="form" label="Loading line managers..." />
        )}
      </Modal>
    )
  if (!editable)
    return (
      <Modal title={title} description={subtitle(account)} onClose={onClose} presentation="drawer">
        <div className="grid gap-5">
          <ReadOnlyLineManagers managers={current.data} />
          <p className="m-0 text-caption text-muted-foreground">
            {account.role === 'SUPER_ADMIN'
              ? 'The super admin’s line managers can’t be changed.'
              : 'Only the super admin changes the line managers of administrator accounts.'}
          </p>
        </div>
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
    return <EmptySlot>No line manager set.</EmptySlot>
  return (
    <div className="grid gap-5">
      <Slots title="Primary line manager">
        {managers.primary ? (
          <ul className="m-0 grid list-none gap-2 p-0">
            <PersonSlot person={managers.primary} />
          </ul>
        ) : (
          <EmptySlot>Not set</EmptySlot>
        )}
      </Slots>
      {!!managers.secondary.length && (
        <Slots title="Additional line managers">
          <ul className="m-0 grid list-none gap-2 p-0">
            {managers.secondary.map((p) => (
              <PersonSlot key={p.id} person={p} />
            ))}
          </ul>
        </Slots>
      )}
    </div>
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
            params: { search: search.trim(), status: 'ACTIVE', pageSize: 8 },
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
      description={subtitle(account)}
      submitLabel="Save"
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
      <p className="m-0 text-small text-muted-foreground">
        Who they report to in the company. Separate from support teams; gives no access to their tickets.
      </p>
      <Slots title="Primary line manager">
        {primary ? (
          <ul className="m-0 grid list-none gap-2 p-0">
            <PersonSlot person={primary}>
              <Button type="button" variant="ghost" size="icon-touch" aria-label={`Remove ${primary.displayName} as primary line manager`} onClick={() => setPrimary(null)}>
                <X />
              </Button>
            </PersonSlot>
          </ul>
        ) : (
          <EmptySlot>Not set — approvals go to the department head</EmptySlot>
        )}
      </Slots>
      <Slots title="Additional line managers" count={`${additional.length} of ${MAX_ADDITIONAL_LINE_MANAGERS}`}>
        {additional.length ? (
          <ul className="m-0 grid list-none gap-2 p-0">
            {additional.map((person) => (
              <PersonSlot key={person.id} person={person}>
                {person.status === 'ACTIVE' && (
                  <Button type="button" variant="link" size="sm" onClick={() => makePrimary(person)}>
                    Make primary
                  </Button>
                )}
                <Button type="button" variant="ghost" size="icon-touch" aria-label={`Remove ${person.displayName}`} onClick={() => setAdditional(additional.filter((p) => p.id !== person.id))}>
                  <X />
                </Button>
              </PersonSlot>
            ))}
          </ul>
        ) : (
          <EmptySlot>None</EmptySlot>
        )}
      </Slots>
      <div className="grid gap-2">
        <label className="text-label" htmlFor="line-manager-search">Add a line manager</label>
        <SearchInput
          id="line-manager-search"
          aria-label="Find a line manager"
          value={text}
          maxLength={120}
          placeholder="Search active people by name or email"
          onChange={(event) => setText(event.target.value)}
        />
        {search.trim().length >= 2 && (
          <ul className="m-0 grid list-none gap-1 p-0" aria-label="Matching people">
            {(results.data ?? [])
              .filter((person) => !chosen.has(person.id))
              .map((person) => (
                <li key={person.id} className="line-manager-candidate flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md px-2 py-1.5 hover:bg-surface-2">
                  <PersonLine person={person} />
                  <span className="flex items-center gap-1">
                    <Button type="button" variant="link" size="sm" onClick={() => makePrimary(person)}>
                      Set as primary
                    </Button>
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      disabled={full}
                      title={full ? `At most ${MAX_ADDITIONAL_LINE_MANAGERS} additional line managers` : undefined}
                      onClick={() => {
                        setAdditional([...additional, person])
                        setText('')
                      }}
                    >
                      Add as additional
                    </Button>
                  </span>
                </li>
              ))}
            {!results.loading && !(results.data ?? []).some((p) => !chosen.has(p.id)) && (
              <li className="px-2 py-1.5 text-small text-muted-foreground">No matching active people.</li>
            )}
          </ul>
        )}
      </div>
    </AdminDialog>
  )
}
