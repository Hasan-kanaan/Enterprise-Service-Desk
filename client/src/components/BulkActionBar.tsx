import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { useResource } from '@/hooks/useResource'
import { getApiErrorMessage } from '@/services/api'
import { applyBulk, getBulkTeams, type BulkAction, type BulkOutcome } from '@/services/bulk.service'
import { statusLabels } from '@/types/ticketPresentation'
import { ticketPriorities, type TicketPriority, type TicketStatus, type TicketSummary } from '@/types/tickets'
import { PeopleLookup } from './PeopleLookup'

/** Statuses offered for several tickets at once. */
const bulkStatuses: TicketStatus[] = ['IN_PROGRESS', 'WAITING_FOR_EMPLOYEE', 'BLOCKED', 'RESOLVED', 'CLOSED']
const priorityLabel = (priority: string) => priority.charAt(0) + priority.slice(1).toLowerCase()

/**
 * Change status, priority or assignment of the selected tickets. Every ticket
 * is checked on its own; the ones that couldn't change are listed with why.
 */
export function BulkActionBar({
  selected,
  canLead,
  onClear,
  onApplied,
}: {
  selected: TicketSummary[]
  /** Team lead or manager: may change priority and reassign. */
  canLead: boolean
  onClear: () => void
  onApplied: (outcome: BulkOutcome) => void
}) {
  const [mode, setMode] = useState<'' | 'status' | 'priority' | 'reassign'>('')
  const [status, setStatus] = useState<TicketStatus>('IN_PROGRESS')
  const [summary, setSummary] = useState('')
  const [priority, setPriority] = useState<TicketPriority>('HIGH')
  const [teamId, setTeamId] = useState<number | null>(null)
  const [agentId, setAgentId] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<BulkOutcome | null>(null)
  const teams = useResource(
    useCallback((signal: AbortSignal) => (canLead ? getBulkTeams(signal) : Promise.resolve(null)), [canLead]),
  )
  const teamChoices = teams.data?.teams ?? []
  const team = teamId ?? (teamChoices.length === 1 ? teamChoices[0].id : null)
  const count = selected.length
  const tooMany = count > 50
  const ready =
    !tooMany &&
    (mode === 'status'
      ? status !== 'RESOLVED' || summary.trim().length > 0
      : mode === 'priority'
        ? true
        : mode === 'reassign'
          ? team !== null
          : false)
  const apply = async () => {
    if (!ready || busy) return
    const action: BulkAction =
      mode === 'status'
        ? { action: 'status', status, ...(status === 'RESOLVED' ? { resolutionSummary: summary.trim() } : {}) }
        : mode === 'priority'
          ? { action: 'priority', priority }
          : {
              action: 'reassign',
              ...(teams.data?.canChangeTeam && team !== null ? { teamId: team } : {}),
              agentId,
            }
    setBusy(true)
    try {
      const result = await applyBulk(selected, action)
      setOutcome(result)
      if (result.succeeded)
        toast.success(`Updated ${result.succeeded} ticket${result.succeeded === 1 ? '' : 's'}`)
      if (!result.failed) setMode('')
      onApplied(result)
    } catch (failure) {
      toast.error(getApiErrorMessage(failure, 'Could not update the tickets.'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="bulk-bar" aria-label="Bulk actions">
      <div className="bulk-bar-row">
        <strong>{count} selected</strong>
        <select aria-label="Bulk action" value={mode} disabled={busy} onChange={(event) => setMode(event.target.value as typeof mode)}>
          <option value="">Choose an action…</option>
          <option value="status">Change status</option>
          {canLead && <option value="priority">Change priority</option>}
          {canLead && <option value="reassign">Reassign</option>}
        </select>
        {mode === 'status' && (
          <select aria-label="New status" value={status} disabled={busy} onChange={(event) => setStatus(event.target.value as TicketStatus)}>
            {bulkStatuses.map((item) => (
              <option key={item} value={item}>
                {statusLabels[item]}
              </option>
            ))}
          </select>
        )}
        {mode === 'priority' && (
          <select aria-label="New priority" value={priority} disabled={busy} onChange={(event) => setPriority(event.target.value as TicketPriority)}>
            {ticketPriorities.map((item) => (
              <option key={item} value={item}>
                {priorityLabel(item)}
              </option>
            ))}
          </select>
        )}
        {mode === 'reassign' && teamChoices.length > 1 && (
          <select
            aria-label="Team"
            value={team ?? ''}
            disabled={busy}
            onChange={(event) => {
              setTeamId(Number(event.target.value) || null)
              setAgentId(null)
            }}
          >
            <option value="">Choose a team…</option>
            {teamChoices.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        )}
        <button className="button primary" disabled={!ready || busy} onClick={() => void apply()}>
          {busy ? 'Applying…' : `Apply to ${count}`}
        </button>
        <button className="text-button" disabled={busy} onClick={onClear}>
          Clear selection
        </button>
      </div>
      {tooMany && <p className="muted small">Select at most 50 tickets at a time.</p>}
      {mode === 'status' && status === 'RESOLVED' && (
        <label className="field">
          <span>Resolution summary (added to every ticket)</span>
          <textarea
            aria-label="Bulk resolution summary"
            rows={2}
            maxLength={4000}
            value={summary}
            onChange={(event) => setSummary(event.target.value)}
          />
        </label>
      )}
      {mode === 'reassign' && team !== null && (
        <PeopleLookup
          key={team}
          url={`/tickets/bulk/people?teamId=${team}`}
          label="Agent"
          value={agentId}
          onChange={setAgentId}
        />
      )}
      {mode === 'reassign' && !teams.loading && !teamChoices.length && (
        <p className="muted small">There are no teams you can reassign to.</p>
      )}
      {outcome && outcome.failed > 0 && (
        <div className="notice warning" role="alert">
          <p>
            {outcome.failed} ticket{outcome.failed === 1 ? ' was' : 's were'} not changed and stay selected:
          </p>
          <ul>
            {outcome.results
              .filter((result) => !result.ok)
              .map((result) => (
                <li key={result.id}>
                  #{result.id}: {result.message}
                </li>
              ))}
          </ul>
        </div>
      )}
    </section>
  )
}
