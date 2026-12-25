import { useState } from 'react'
import { ChevronDown, ListFilter, ScrollText } from 'lucide-react'
import { Modal } from '@/components/Modal'
import { Avatar } from '@/components/Avatar'
import { DateRangeFilter } from '@/components/patterns/DateRangeFilter'
import { EmptyState } from '@/components/patterns/EmptyState'
import { SearchInput } from '@/components/patterns/SearchInput'
import { TableCard, TableCardToolbar } from '@/components/patterns/TableCard'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { NativeSelect } from '@/components/ui/native-select'
import { PageHeader } from '@/components/patterns/PageHeader'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { cn } from '@/lib/utils'
import { useAppSelector } from '@/hooks/storeHooks'
import { useListFilters } from '@/hooks/useListFilters'
import { useDebouncedValue } from '@/hooks/usePagedList'
import { useNumberedList } from '@/hooks/useNumberedList'
import { Pagination } from '@/components/patterns/Pagination'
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
const hiddenDetails = new Set(['memberId', 'managerId', 'teamLeadId', 'specialtyId', 'userId'])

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
  const list = useNumberedList<AuditEvent>('/audit-events', {
    person: debouncedPerson.trim() || undefined,
    action: action || undefined,
    entityType: entityType || undefined,
    entityId: entityId || undefined,
    actorId: actorId || undefined,
    from: from || undefined,
    to: to || undefined,
    scope: scope || undefined,
  }, 50)
  const active = [action, entityType, scope, from || to].filter(Boolean).length
  const phone = useMediaQuery('(max-width: 639px)')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const selects = (
    <>
      <NativeSelect wrapperClassName="w-[180px] max-sm:w-full" aria-label="Filter by action" value={action} onChange={(event) => filters.set('action', event.target.value)}>
        <option value="">All actions</option>
        {actionGroups
          .filter((group) => superAdmin || !group.security)
          .map((group) => (
            <option key={group.value} value={group.value}>
              {group.label}
            </option>
          ))}
      </NativeSelect>
      <NativeSelect
        wrapperClassName="w-[180px] max-sm:w-full"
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
      </NativeSelect>
      {superAdmin && (
        <NativeSelect wrapperClassName="w-[170px] max-sm:w-full" aria-label="Filter by kind" value={scope} onChange={(event) => filters.set('scope', event.target.value)}>
          <option value="">Every kind</option>
          <option value="BUSINESS">Business</option>
          <option value="SECURITY">Security</option>
          <option value="TECHNICAL">Technical settings</option>
        </NativeSelect>
      )}
      <DateRangeFilter
        label="Filter by date"
        from={from}
        to={to}
        onFrom={(value) => filters.set('from', value)}
        onTo={(value) => filters.set('to', value)}
        onClear={() => filters.replace(['from', 'to'], {})}
      />
    </>
  )
  const filtered = !!(person || action || entityType || entityId || actorId || from || to || scope)
  return (
    <div className="ticket-workspace grid gap-6">
      <PageHeader
        title="Audit log"
        description="Who changed what, and when. Entries can’t be edited or deleted."
      />
      <TableCard>
        <TableCardToolbar>
          <SearchInput
            wrapperClassName="min-w-0 flex-1 sm:w-[240px] sm:flex-none"
            aria-label="Filter by person"
            value={person}
            maxLength={100}
            placeholder="Person"
            onChange={(event) => filters.set('person', event.target.value)}
          />
          {phone ? (
            <Button type="button" variant="secondary" className={cn('min-h-10', active > 0 && 'border-primary')} onClick={() => setFiltersOpen(true)}>
              <ListFilter />
              Filters
              {active > 0 && <Badge tone="info">{active}</Badge>}
            </Button>
          ) : (
            selects
          )}
          {filtered && (
            <Button type="button" variant="ghost" onClick={() => filters.replace(['person', 'action', 'record', 'recordId', 'actor', 'from', 'to', 'scope'], {})}>
              Clear
            </Button>
          )}
        </TableCardToolbar>
        {(entityId || actorId) && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface-2 px-6 max-sm:px-4 py-2.5 text-small">
            <span>
              {actorId && `Showing everything by ${list.items.find((event) => String(event.actorId) === actorId)?.actorName ?? 'one person'}. `}
              {entityId && 'Showing the history of one record.'}
            </span>
            <Button type="button" variant="link" onClick={() => filters.replace(entityId ? ['actor', 'record', 'recordId'] : ['actor'], {})}>
              Show everything
            </Button>
          </div>
        )}
        {list.loading ? (
          <LoadingState label="Loading audit log..." />
        ) : list.error && !list.items.length ? (
          <ErrorState error={list.error} onRetry={list.reload} resourceName="audit log" />
        ) : list.items.length ? (
          groupByDay(list.items).map(([day, events]) => (
            <section key={day} aria-label={day}>
              <h2 className="m-0 border-b border-border bg-surface-2 px-6 max-sm:px-4 py-2 text-caption font-semibold text-muted-foreground">{day}</h2>
              <ol className="audit-list m-0 list-none p-0">
                {events.map((event) => (
                  <AuditRow
                    key={event.id}
                    event={event}
                    onActor={(id) => filters.replace(['actor', 'person'], { actor: String(id) })}
                    onRecord={(type, id) => filters.replace(['record', 'recordId'], { record: type, recordId: id })}
                  />
                ))}
              </ol>
            </section>
          ))
        ) : (
          <EmptyState
            icon={ScrollText}
            title={filtered ? 'Nothing matches these filters' : 'Nothing has been recorded yet'}
            description={filtered ? 'Try removing a filter.' : 'Changes people make will appear here.'}
            action={
              filtered && (
                <Button type="button" variant="secondary" onClick={() => filters.replace(['person', 'action', 'record', 'recordId', 'actor', 'from', 'to', 'scope'], {})}>
                  Clear filters
                </Button>
              )
            }
          />
        )}
        <Pagination page={list.page} pageSize={list.pageSize} total={list.total} busy={list.refreshing} onPageChange={list.setPage} label="Audit log pages" />
      </TableCard>
      {phone && filtersOpen && (
        <Modal title="Filters" onClose={() => setFiltersOpen(false)}>
          <div className="grid gap-3 [&_[data-slot=date-range-trigger]]:w-full [&_[data-slot=date-range-trigger]]:justify-between">{selects}</div>
          <div className="form-footer">
            <Button type="button" onClick={() => setFiltersOpen(false)}>Show results</Button>
          </div>
        </Modal>
      )}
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
  const sentence = describeAuditEvent(event)
  const actor = event.actorName && sentence.startsWith(`${event.actorName} `) ? event.actorName : null
  return (
    <li className="audit-row border-b border-border" data-audit-id={event.id}>
      <details className="group">
        <summary className="audit-row-head flex min-h-12 cursor-pointer list-none items-center gap-3 px-6 max-sm:px-4 py-2 text-small outline-none group-open:bg-surface-2 hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&::-webkit-details-marker]:hidden">
          <Avatar displayName={event.actorName} size={26} />
          <span className="audit-sentence min-w-0 flex-1 text-muted-foreground [overflow-wrap:anywhere]">
            {actor ? (
              <>
                <strong className="font-semibold text-foreground">{actor}</strong>
                {sentence.slice(actor.length)}
              </>
            ) : (
              <span className="text-foreground">{sentence}</span>
            )}
            <span className="block text-caption sm:hidden">
              {event.scope !== 'BUSINESS' && `${scopeLabels[event.scope]} · `}
              {new Date(event.createdAt).toLocaleTimeString(undefined, { timeStyle: 'short' })}
            </span>
          </span>
          {event.scope !== 'BUSINESS' && <Badge className="max-sm:hidden">{scopeLabels[event.scope]}</Badge>}
          <time className="shrink-0 text-caption text-muted-foreground max-sm:hidden" dateTime={event.createdAt} title={formatDate(event.createdAt, true)}>
            {new Date(event.createdAt).toLocaleTimeString(undefined, { timeStyle: 'short' })}
          </time>
          <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
        </summary>
        <div className="grid gap-2.5 bg-surface-2 px-6 max-sm:px-4 pt-1 pb-4 text-small sm:pl-[62px]">
          {changes.length > 0 && (
            <ul className="audit-changes m-0 grid list-none gap-1 p-0">
              {changes.map(([field, change]) => (
                <li key={field} className="grid gap-x-4 sm:grid-cols-[120px_minmax(0,1fr)]">
                  <span className="text-muted-foreground">{fieldLabel(field)}</span>
                  <span className="[overflow-wrap:anywhere]">
                    <del className="text-muted-foreground">{formatAuditValue(change.from, field)}</del>{' '}
                    <span aria-hidden="true">→</span>
                    <span className="sr-only">changed to</span>{' '}
                    <ins className="font-medium no-underline">{formatAuditValue(change.to, field)}</ins>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {details.length > 0 && (
            <p className="m-0 text-muted-foreground [overflow-wrap:anywhere]">
              {details.map(([key, value]) => `${fieldLabel(key)}: ${formatAuditValue(value, key)}`).join(' · ')}
            </p>
          )}
          <p className="audit-meta m-0 flex flex-wrap gap-x-4 gap-y-1 text-caption text-muted-foreground">
            {event.actorRole && <span>{roleLabels[event.actorRole]}</span>}
            {event.ipAddress && <span>IP {event.ipAddress}</span>}
            {event.sessionId && <span title={event.sessionId}>Session {event.sessionId.slice(0, 8)}</span>}
            {event.requestId && <span title="Find this request in the server logs">Request {event.requestId.slice(0, 8)}</span>}
          </p>
          <p className="m-0 flex flex-wrap gap-x-5 gap-y-1">
            {event.actorId !== null && (
              <Button variant="link" type="button" onClick={() => onActor(event.actorId!)}>
                Everything by {event.actorName}
              </Button>
            )}
            {event.entityId && (
              <Button variant="link" type="button" onClick={() => onRecord(event.entityType, event.entityId!)}>
                History of this record
              </Button>
            )}
          </p>
        </div>
      </details>
    </li>
  )
}

function groupByDay(events: AuditEvent[]) {
  const days = new Map<string, AuditEvent[]>()
  for (const event of events) {
    const day = new Date(event.createdAt).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' })
    days.set(day, [...(days.get(day) ?? []), event])
  }
  return [...days]
}
