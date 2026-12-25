import { toast } from 'sonner'
import { useCallback, useId, useState } from 'react'
import { Plus, X } from 'lucide-react'
import api from '@/services/api'
import { Button } from '@/components/ui/button'
import { useResource } from '@/hooks/useResource'
import type { Account, Reference } from '@/types/administration'
import { AdminDialog } from './AdminDialog'
import { ConfirmText } from './patterns/ConfirmText'
import { TableCard, TableCardHeader } from './patterns/TableCard'
import { ErrorState, LoadingState } from './TicketUI'

export function SpecialtyLinks({
  kind,
  id,
  name,
  canAdd,
  unavailableReason,
  existing,
  choices,
  onReload,
}: {
  kind: 'agents' | 'teams'
  id: number
  name?: string
  canAdd: boolean
  unavailableReason?: string
  existing: Reference[]
  choices: Reference[]
  onReload: () => void
}) {
  const [action, setAction] = useState<{ remove: Reference } | { add: true } | null>(null)
  const [selected, setSelected] = useState('')
  const explanationId = useId()
  const available = choices.filter((item) => !item.archivedAt && !existing.some((link) => link.id === item.id))
  const reason = !canAdd
    ? unavailableReason ?? 'Reactivate this team before adding specialties.'
    : !available.length ? 'Every active specialty is already added.' : ''
  const team = kind === 'teams'
  const reload = () => {
    setAction(null)
    setSelected('')
    onReload()
  }
  return (
    <TableCard className="specialty-links" role="region" aria-label={team ? 'Team specialties' : 'Specialties'}>
      <TableCardHeader
        title={team ? 'Team specialties' : 'Specialties'}
        description={team ? 'What the team covers. This doesn’t change anyone’s own specialties.' : 'These give no rights on tickets.'}
      />
      <div className="grid gap-3 px-6 max-sm:px-4 py-4">
        <div className="flex flex-wrap items-center gap-2">
          <ul className="m-0 flex list-none flex-wrap gap-2 p-0 empty:hidden">
            {existing.map((item) => (
              <li key={item.id} className="inline-flex h-8 items-center rounded-full border border-border bg-surface-2 pl-3 text-small">
                {item.name}
                {item.archivedAt && <span className="ml-1.5 text-caption text-muted-foreground">Archived</span>}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-touch"
                  className="-my-1.5"
                  aria-label={`Remove specialty ${item.name}`}
                  onClick={() => setAction({ remove: item })}
                >
                  <X aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
          {!existing.length && <span className="text-small text-muted-foreground">No specialties yet.</span>}
          <button
            type="button"
            disabled={!!reason}
            aria-describedby={reason ? explanationId : undefined}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-dashed border-input bg-transparent px-3 text-label text-primary outline-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
            onClick={() => {
              setSelected('')
              setAction({ add: true })
            }}
          >
            <Plus aria-hidden="true" className="size-3.5" />
            Add specialty
          </button>
        </div>
        {reason && <p className="m-0 text-caption text-muted-foreground" id={explanationId}>{reason}</p>}
      </div>
      {action && 'remove' in action && (
        <AdminDialog
          size="confirm"
          title={`Remove ${action.remove.name}${team ? ' from this team' : ''}?`}
          submitLabel="Remove specialty"
          busyLabel="Removing…"
          destructive
          onClose={() => setAction(null)}
          onReload={reload}
          onDone={() => {
            toast.success('Specialty removed')
            reload()
          }}
          submit={() => api.delete(`/organization/${kind}/${id}/specialties/${action.remove.id}`)}
        >
          <ConfirmText>Tickets and members don’t change.</ConfirmText>
        </AdminDialog>
      )}
      {action && 'add' in action && (
        <AdminDialog
          title="Add a specialty"
          description={name}
          submitLabel="Add specialty"
          busyLabel="Adding…"
          valid={!!selected}
          missing="Choose a specialty."
          onClose={() => setAction(null)}
          onReload={reload}
          onDone={() => {
            toast.success('Specialty added')
            reload()
          }}
          submit={() => api.post(`/organization/${kind}/${id}/specialties/${selected}`)}
        >
          <label className="field">
            Specialty
            <select aria-label="Specialty" value={selected} onChange={(event) => setSelected(event.target.value)}>
              <option value="">Choose a specialty</option>
              {available.map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
          </label>
        </AdminDialog>
      )}
    </TableCard>
  )
}

export function AgentSpecialties({
  account,
}: {
  account: Account
}) {
  const { id } = account
  const unavailableReason = account.role !== 'AGENT'
    ? 'Only active agents can get new specialties.'
    : account.status !== 'ACTIVE'
      ? 'Activate this account before adding specialties.'
      : !account.activatedAt ? 'They must activate their account before you add specialties.' : ''
  const resource = useResource(
    useCallback(
      async (signal: AbortSignal) => {
        const [existing, choices] = await Promise.all([
          api.get<Reference[]>(`/organization/agents/${id}/specialties`, {
            signal,
          }),
          api.get<Reference[]>('/organization/specialties', { signal }),
        ])
        return { existing: existing.data, choices: choices.data }
      },
      [id],
    ),
  )
  if (resource.loading && !resource.data) return <LoadingState label="Loading specialties..." />
  if (resource.error || !resource.data)
    return <ErrorState error={resource.error} onRetry={resource.reload} />
  return (
    <SpecialtyLinks
      kind="agents"
      id={id}
      name={account.displayName}
      canAdd={!unavailableReason}
      unavailableReason={unavailableReason}
      {...resource.data}
      onReload={resource.reload}
    />
  )
}
