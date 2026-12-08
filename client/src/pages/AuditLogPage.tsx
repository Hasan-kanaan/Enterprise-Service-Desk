import { Search } from 'lucide-react'
import '@/monitoring.css'
import { ListContinuation } from '@/components/ListContinuation'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { useAppSelector } from '@/hooks/storeHooks'
import { useListFilters } from '@/hooks/useListFilters'
import { useDebouncedValue, usePagedList } from '@/hooks/usePagedList'
import {
  actionGroups,
  describeAuditEvent,
  entityTypes,
  fieldLabel,
  formatAuditValue,
  type AuditEvent,
} from '@/services/audit.service'
import { formatDate } from '@/types/ticketPresentation'

const scopeLabels = { BUSINESS: 'Business', SECURITY: 'Security', TECHNICAL: 'Technical' }
const roleLabels: Record<string, string> = {
  SUPER_ADMIN: 'Super admin',
  ADMIN: 'Admin',
  MANAGER: 'Manager',
  AGENT: 'Agent',
  EMPLOYEE: 'Employee',
}
/** Detail keys that only repeat an ID already shown by name. */
const hiddenDetails = new Set(['memberId', 'managerId', 'teamLeadId', 'specialtyId', 'userId'])

/**
 * Who changed what, when. ADMIN sees business history; SUPER_ADMIN also sees
 * security events (sign-ins, password resets, sessions) and technical
 * setting changes. Nobody can edit or delete entries.
 */
export function AuditLogPage() {
  const superAdmin = useAppSelector((state) => state.auth.user?.role) === 'SUPER_ADMIN'
  const filters = useListFilters()
  const person = filters.get('person')
  const debouncedPerson = useDebouncedValue(person)
  const action = filters.get('action')
  const entityType = filters.get('record')
  const entityId = filters.get('recordId')
  const actorId = filters.get('actor')
  const from = filters.get('from')
  const to = filters.get('to')
  const scope = superAdmin ? filters.get('scope') : ''
  const list = usePagedList<AuditEvent>('/audit-events', {
    limit: 50,
    person: debouncedPerson.trim() || undefined,
    action: action || undefined,
    entityType: entityType || undefined,
    entityId: entityId || undefined,
    actorId: actorId || undefined,
    from: from || undefined,
    to: to || undefined,
    scope: scope || undefined,
  })
  const filtered = !!(person || action || entityType || entityId || actorId || from || to || scope)
  return (
    <div className="ticket-workspace">
      <header className="page-heading">
        <div>
          <h1>Audit log</h1>
          <p className="muted">
            Who changed what, and when: accounts, teams, settings, routing, categories, announcements and published
            articles{superAdmin ? ', plus sign-ins and session revocations' : ''}. Entries can never be edited or
            deleted. Ticket changes stay in each ticket's own history.
          </p>
        </div>
      </header>
      <section className="panel">
        <div className="list-filters audit-filters">
          <label className="search-field">
            <Search size={18} />
            <input
              aria-label="Filter by person"
              value={person}
              maxLength={100}
              placeholder="Person: who did it, or whose account"
              onChange={(event) => filters.set('person', event.target.value)}
            />
          </label>
          <select aria-label="Filter by action" value={action} onChange={(event) => filters.set('action', event.target.value)}>
            <option value="">All actions</option>
            {actionGroups
              .filter((group) => superAdmin || !group.security)
              .map((group) => (
                <option key={group.value} value={group.value}>
                  {group.label}
                </option>
              ))}
          </select>
          <select
            aria-label="Filter by record type"
            value={entityType}
            onChange={(event) => filters.replace(['record', 'recordId'], { record: event.target.value })}
          >
            <option value="">All records</option>
            {entityTypes
              .filter((type) => superAdmin || type.value !== 'Session')
              .map((type) => (
                <option key={type.value} value={type.value}>
                  {type.label}
                </option>
              ))}
          </select>
          {superAdmin && (
            <select aria-label="Filter by kind" value={scope} onChange={(event) => filters.set('scope', event.target.value)}>
              <option value="">Every kind</option>
              <option value="BUSINESS">Business</option>
              <option value="SECURITY">Security</option>
              <option value="TECHNICAL">Technical settings</option>
            </select>
          )}
          <label className="audit-date">
            From
            <input type="date" aria-label="From date" value={from} max={to || undefined} onChange={(event) => filters.set('from', event.target.value)} />
          </label>
          <label className="audit-date">
            To
            <input type="date" aria-label="To date" value={to} min={from || undefined} onChange={(event) => filters.set('to', event.target.value)} />
          </label>
          {filtered && (
            <button
              type="button"
              className="button secondary"
              onClick={() => filters.replace(['person', 'action', 'record', 'recordId', 'actor', 'from', 'to', 'scope'], {})}
            >
              Clear
            </button>
          )}
        </div>
        {(entityId || actorId) && (
          <p className="small muted audit-pinned">
            {actorId ? 'Showing one person’s actions. ' : ''}
            {entityId ? 'Showing one record’s history. ' : ''}
            <button type="button" className="text-button" onClick={() => filters.replace(['actor', 'recordId'], {})}>
              Show everything
            </button>
          </p>
        )}
        {list.loading ? (
          <LoadingState label="Loading audit log..." />
        ) : list.error && !list.items.length ? (
          <ErrorState error={list.error} onRetry={list.retry} resourceName="audit log" />
        ) : list.items.length ? (
          <ol className="audit-list">
            {list.items.map((event) => (
              <AuditRow
                key={event.id}
                event={event}
                onActor={(id) => filters.replace(['actor', 'person'], { actor: String(id) })}
                onRecord={(type, id) => filters.replace(['record', 'recordId'], { record: type, recordId: id })}
              />
            ))}
          </ol>
        ) : (
          <p className="quiet-note">{filtered ? 'Nothing matches these filters.' : 'Nothing has been recorded yet.'}</p>
        )}
        <ListContinuation resource={list} />
      </section>
    </div>
  )
}

function AuditRow({
  event,
  onActor,
  onRecord,
}: {
  event: AuditEvent
  onActor: (id: number) => void
  onRecord: (type: string, id: string) => void
}) {
  const changes = Object.entries(event.changes ?? {})
  const details = Object.entries(event.details ?? {}).filter(([key]) => !hiddenDetails.has(key))
  return (
    <li className="audit-row" data-audit-id={event.id}>
      <div className="audit-row-head">
        <p className="audit-sentence">{describeAuditEvent(event)}</p>
        <time className="small muted" dateTime={event.createdAt}>
          {formatDate(event.createdAt, true)}
        </time>
      </div>
      {changes.length > 0 && (
        <ul className="audit-changes">
          {changes.map(([field, change]) => (
            <li key={field}>
              <span className="muted">{fieldLabel(field)}:</span> <del>{formatAuditValue(change.from)}</del>{' '}
              <span aria-hidden="true">→</span>
              <span className="sr-only">changed to</span> <ins>{formatAuditValue(change.to)}</ins>
            </li>
          ))}
        </ul>
      )}
      {details.length > 0 && (
        <p className="small muted">
          {details.map(([key, value]) => `${fieldLabel(key)}: ${formatAuditValue(value)}`).join(' · ')}
        </p>
      )}
      <p className="small muted audit-meta">
        {event.scope !== 'BUSINESS' && <span className={`audit-scope audit-scope-${event.scope.toLowerCase()}`}>{scopeLabels[event.scope]}</span>}
        {event.actorId !== null && (
          <button type="button" className="text-button" onClick={() => onActor(event.actorId!)}>
            {event.actorName}
            {event.actorRole ? ` (${roleLabels[event.actorRole]})` : ''}
          </button>
        )}
        {event.entityId && (
          <button type="button" className="text-button" onClick={() => onRecord(event.entityType, event.entityId!)}>
            History of this record
          </button>
        )}
        {event.ipAddress && <span>IP {event.ipAddress}</span>}
        {event.sessionId && <span title={event.sessionId}>Session {event.sessionId.slice(0, 8)}</span>}
        {event.requestId && <span title="Find this request in the server logs">Request {event.requestId.slice(0, 8)}</span>}
      </p>
    </li>
  )
}
