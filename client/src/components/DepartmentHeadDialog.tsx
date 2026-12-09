import { useCallback, useState } from 'react'
import { X } from 'lucide-react'
import api from '@/services/api'
import { useResource } from '@/hooks/useResource'
import { useDebouncedValue } from '@/hooks/usePagedList'
import { AdminDialog } from './AdminDialog'

type Person = { id: number; displayName: string; jobTitle?: string | null }
export type DepartmentWithHead = {
  id: number
  name: string
  head?: Person | null
}

/**
 * The department head approves requests from people in the department who
 * have no eligible line manager. Optional: with no head, such requests skip
 * approval and their history says why.
 */
export function DepartmentHeadDialog({
  department,
  onClose,
  onDone,
  onReload,
}: {
  department: DepartmentWithHead
  onClose: () => void
  onDone: () => void
  onReload: () => void
}) {
  const [head, setHead] = useState<Person | null>(department.head ?? null)
  const [text, setText] = useState('')
  const search = useDebouncedValue(text)
  const results = useResource(
    useCallback(
      async (signal: AbortSignal) => {
        if (search.trim().length < 2) return []
        return (
          await api.get<{ items: Person[] }>('/users', {
            params: { search: search.trim(), status: 'ACTIVE', limit: 8 },
            signal,
          })
        ).data.items
      },
      [search],
    ),
  )
  const changed = (head?.id ?? null) !== (department.head?.id ?? null)
  return (
    <AdminDialog
      title={`Head of ${department.name}`}
      valid={changed}
      submit={() =>
        api.put(`/organization/departments/${department.id}/head`, {
          userId: head?.id ?? null,
        })
      }
      onClose={onClose}
      onDone={onDone}
      onReload={onReload}
    >
      <p className="quiet-note">
        Approves requests from people in {department.name} who have no line
        manager able to approve. Gives no other access.
      </p>
      {head ? (
        <ul className="watcher-list">
          <li>
            <span>
              <strong>{head.displayName}</strong>
              {head.jobTitle && <span className="small muted"> · {head.jobTitle}</span>}
            </span>
            <button
              type="button"
              className="icon-button"
              aria-label={`Remove ${head.displayName} as department head`}
              onClick={() => setHead(null)}
            >
              <X size={16} />
            </button>
          </li>
        </ul>
      ) : (
        <p className="muted">No department head.</p>
      )}
      <label className="field">
        Find an active person
        <input
          aria-label="Find a department head"
          value={text}
          maxLength={120}
          placeholder="Name or email"
          onChange={(event) => setText(event.target.value)}
        />
      </label>
      {search.trim().length >= 2 && (
        <ul className="watcher-candidates" aria-label="Matching people">
          {(results.data ?? [])
            .filter((person) => person.id !== head?.id)
            .map((person) => (
              <li key={person.id} className="line-manager-candidate">
                <span>
                  <strong>{person.displayName}</strong>
                  {person.jobTitle && <span className="small muted"> · {person.jobTitle}</span>}
                </span>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    setHead(person)
                    setText('')
                  }}
                >
                  Make head
                </button>
              </li>
            ))}
          {!results.loading && !(results.data ?? []).length && (
            <li className="muted small">No matching active people.</li>
          )}
        </ul>
      )}
    </AdminDialog>
  )
}
