import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Check, Route } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { AdminDialog } from '@/components/AdminDialog'
import { ConfirmText } from '@/components/patterns/ConfirmText'
import { EmptyState } from '@/components/patterns/EmptyState'
import { Notice } from '@/components/patterns/Notice'
import { RadioCards } from '@/components/patterns/RadioCards'
import { TableCard, TableCardHeader } from '@/components/patterns/TableCard'
import { Switch } from '@/components/ui/switch'
import { SettingsFooter } from '@/components/settings/SettingsUI'
import { Badge } from '@/components/ui/badge'
import { PageHeader } from '@/components/patterns/PageHeader'
import { toast } from 'sonner'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { RefreshSurface } from '@/components/RefreshSurface'
import { useResource } from '@/hooks/useResource'
import {
  getTicketRoutingConfiguration,
  updateCategorySpecialties,
  updateTicketRoutingConfiguration,
} from '@/services/ticket-routing.service'
import { getApiErrorMessage } from '@/services/api'
import type {
  TicketRoutingConfiguration,
  TicketRoutingStrategy,
} from '@/types/ticketRouting'

const strategies: { value: TicketRoutingStrategy; label: string; description: string }[] = [
  {
    value: 'EQUAL_ROUND_ROBIN',
    label: 'By turn',
    description: 'Every team that fits gets an equal turn, across categories.',
  },
  {
    value: 'LEAST_ACTIVE_TICKETS',
    label: 'Fewest open tickets',
    description: 'The team that fits and has the fewest open tickets. Ties take turns.',
  },
]

type RoutingCategory = TicketRoutingConfiguration['categories'][number]
type RoutingDraft = {
  base: TicketRoutingConfiguration
  enabled: boolean
  strategy: TicketRoutingStrategy
  mappings: Record<number, number[]>
}

function createDraft(base: TicketRoutingConfiguration): RoutingDraft {
  return {
    base,
    enabled: base.enabled,
    strategy: base.strategy,
    mappings: Object.fromEntries(
      base.categories.map((category) => [
        category.id,
        category.specialties
          .filter((specialty) => !specialty.archivedAt)
          .map((specialty) => specialty.id),
      ]),
    ),
  }
}

export function TicketRoutingPage() {
  const resource = useResource(getTicketRoutingConfiguration)
  const [storedDraft, setStoredDraft] = useState<RoutingDraft>()
  const [savingSettings, setSavingSettings] = useState(false)
  const [savingCategory, setSavingCategory] = useState<number | null>(null)
  const [settingsError, setSettingsError] = useState('')
  const [confirmingEnable, setConfirmingEnable] = useState(false)
  const [mappingErrors, setMappingErrors] = useState<Record<number, string>>({})

  if (resource.loading && !resource.data)
    return <LoadingState variant="page" label="Loading ticket routing..." />
  if (resource.error || !resource.data)
    return (
      <ErrorState
        title="Ticket routing"
        error={resource.error}
        onRetry={resource.reload}
        resourceName="routing configuration"
      />
    )

  const data = resource.data
  const draft = storedDraft?.base === data ? storedDraft : createDraft(data)
  const updateDraft = (change: (current: RoutingDraft) => RoutingDraft) => {
    setStoredDraft((current) =>
      change(current?.base === data ? current : createDraft(data)),
    )
  }
  const settingsChanged =
    draft.enabled !== data.enabled || draft.strategy !== data.strategy
  const activeSpecialties = data.specialties.filter(
    (specialty) => !specialty.archivedAt,
  )

  const saveSettings = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (savingSettings || !settingsChanged) return
    if (draft.enabled && !data.enabled) setConfirmingEnable(true)
    else void persistSettings()
  }
  const persistSettings = async () => {
    setSavingSettings(true)
    setSettingsError('')
    try {
      await updateTicketRoutingConfiguration({
        enabled: draft.enabled,
        strategy: draft.strategy,
      })
      toast.success('Routing settings saved')
      resource.reload()
    } catch (error) {
      const message = getApiErrorMessage(
        error,
        'Routing settings could not be saved. Check your connection and try again.',
      )
      setSettingsError(message)
      toast.error(message)
    } finally {
      setSavingSettings(false)
    }
  }

  const toggleSpecialty = (categoryId: number, specialtyId: number) => {
    updateDraft((current) => {
      const selected = new Set(current.mappings[categoryId] ?? [])
      if (selected.has(specialtyId)) selected.delete(specialtyId)
      else selected.add(specialtyId)
      return {
        ...current,
        mappings: {
          ...current.mappings,
          [categoryId]: [...selected].sort((a, b) => a - b),
        },
      }
    })
  }

  const saveMappings = async (categoryId: number) => {
    if (savingCategory !== null) return
    setSavingCategory(categoryId)
    setMappingErrors((current) => ({ ...current, [categoryId]: '' }))
    try {
      await updateCategorySpecialties(
        categoryId,
        draft.mappings[categoryId] ?? [],
      )
      toast.success('Specialty mappings saved')
      resource.reload()
    } catch (error) {
      const message = getApiErrorMessage(
        error,
        'Specialty mappings could not be saved. Reload and try again.',
      )
      setMappingErrors((current) => ({ ...current, [categoryId]: message }))
      toast.error(message)
    } finally {
      setSavingCategory(null)
    }
  }

  const categories = [...data.categories].sort((a, b) => Number(!!a.archivedAt) - Number(!!b.archivedAt))
  const resetMapping = (category: RoutingCategory) =>
    updateDraft((current) => ({
      ...current,
      mappings: { ...current.mappings, [category.id]: activeIds(category) },
    }))

  return (
    <RefreshSurface busy={!!(resource.loading && resource.data)}>
      <div className="ticket-workspace ticket-routing-page grid gap-6">
        <PageHeader title="Ticket routing" description="How new tickets reach a team." />

        <form onSubmit={saveSettings}>
          <TableCard className="ticket-routing-settings">
            <TableCardHeader
              title="Automatic routing"
              actions={
                <Switch
                  aria-label="Automatic routing"
                  checked={draft.enabled}
                  disabled={savingSettings}
                  onCheckedChange={(enabled) => updateDraft((current) => ({ ...current, enabled }))}
                />
              }
            />
            <div className="grid gap-4 px-6 max-sm:px-4 py-5">
              <p className="m-0 text-small text-muted-foreground">
                {draft.enabled
                  ? 'New tickets go to a team that fits. If none fits, they go to the Unassigned list. The agent is never chosen for you.'
                  : 'New tickets wait in the Unassigned list until someone gives them a team.'}
              </p>
              {draft.enabled && (
                <RadioCards
                  legend="How the team is picked"
                  className="sm:grid-cols-2"
                  value={draft.strategy}
                  options={strategies}
                  disabled={savingSettings}
                  onChange={(strategy) => updateDraft((current) => ({ ...current, strategy }))}
                />
              )}
              {settingsError && <Notice tone="danger" role="alert">{settingsError}</Notice>}
            </div>
            {(draft.enabled || settingsChanged) && (
              <SettingsFooter>
                <Button type="submit" disabled={savingSettings || !settingsChanged}>
                  {savingSettings ? 'Saving…' : 'Save routing'}
                </Button>
              </SettingsFooter>
            )}
          </TableCard>
        </form>

        {categories.length ? (
          <TableCard className="ticket-routing-mappings">
            <TableCardHeader
              title="Which specialty handles each category"
              description="A team fits when it has one of these specialties. Teams of the ticket’s region come first."
            />
            {categories.map((category) => (
              <RoutingCategoryRow
                key={category.id}
                category={category}
                specialties={activeSpecialties}
                selected={draft.mappings[category.id] ?? []}
                saving={savingCategory === category.id}
                disabled={savingCategory !== null}
                error={mappingErrors[category.id]}
                onToggle={(specialtyId) => toggleSpecialty(category.id, specialtyId)}
                onUndo={() => resetMapping(category)}
                onSave={() => void saveMappings(category.id)}
              />
            ))}
          </TableCard>
        ) : (
          <TableCard>
            <EmptyState
              icon={Route}
              title="No ticket categories yet"
              description="Create one before you set up routing."
              action={
                <Button asChild variant="secondary">
                  <Link to="/admin/ticket-configuration">Ticket configuration</Link>
                </Button>
              }
            />
          </TableCard>
        )}
      </div>
      {confirmingEnable && (
        <AdminDialog
          size="confirm"
          title="Turn on automatic routing?"
          submitLabel="Turn on"
          onClose={() => setConfirmingEnable(false)}
          onDone={() => {
            setConfirmingEnable(false)
            toast.success('Routing settings saved')
            resource.reload()
          }}
          submit={() =>
            updateTicketRoutingConfiguration({
              enabled: draft.enabled,
              strategy: draft.strategy,
            })
          }
        >
          <ConfirmText>New tickets go to a team by themselves. Existing tickets don’t change.</ConfirmText>
        </AdminDialog>
      )}
    </RefreshSurface>
  )
}

function activeIds(category: RoutingCategory) {
  return category.specialties
    .filter((specialty) => !specialty.archivedAt)
    .map((specialty) => specialty.id)
    .sort((a, b) => a - b)
}

function RoutingCategoryRow({
  category,
  specialties,
  selected,
  saving,
  disabled,
  error,
  onToggle,
  onUndo,
  onSave,
}: {
  category: RoutingCategory
  specialties: RoutingCategory['specialties']
  selected: number[]
  saving: boolean
  disabled: boolean
  error?: string
  onToggle: (specialtyId: number) => void
  onUndo: () => void
  onSave: () => void
}) {
  const archivedLinks = category.specialties.filter((specialty) => specialty.archivedAt).map((specialty) => specialty.name)
  const changed = selected.slice().sort((a, b) => a - b).join() !== activeIds(category).join()
  return (
    <article className="ticket-routing-category grid items-start gap-x-6 gap-y-2 border-b border-border px-6 max-sm:px-4 py-3.5 last:border-b-0 sm:grid-cols-[180px_minmax(0,1fr)]">
      <h3 className="m-0 flex min-h-8 items-center gap-2 text-body font-medium [overflow-wrap:anywhere]">
        {category.name}
        {category.archivedAt && <Badge>Archived</Badge>}
      </h3>
      <div className="grid gap-2">
        {category.archivedAt ? (
          <p className="m-0 flex min-h-8 items-center text-small text-muted-foreground">
            {category.specialties.length
              ? `Kept for later: ${category.specialties.map((specialty) => specialty.name).join(', ')}`
              : 'Nothing kept for later.'}
          </p>
        ) : specialties.length ? (
          <fieldset
            className="ticket-routing-specialties m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0"
            disabled={disabled}
            aria-label={`${category.name} specialties`}
          >
            {specialties.map((specialty) => (
              <label
                key={specialty.id}
                className="group inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-input bg-surface-2 px-3 text-label text-foreground transition-colors has-checked:border-primary has-checked:bg-primary-soft has-focus-visible:ring-2 has-focus-visible:ring-ring has-disabled:cursor-wait"
              >
                <input type="checkbox" className="sr-only" checked={selected.includes(specialty.id)} onChange={() => onToggle(specialty.id)} />
                <Check aria-hidden="true" className="hidden size-3.5 text-primary group-has-checked:block" />
                {specialty.name}
              </label>
            ))}
          </fieldset>
        ) : (
          <p className="m-0 flex min-h-8 items-center text-small text-muted-foreground">There are no active specialties.</p>
        )}
        {!category.archivedAt && !selected.length && (
          <p className="ticket-routing-unmapped m-0 text-small text-warning">Nothing picked. These tickets go to the Unassigned list.</p>
        )}
        {!category.archivedAt && !!archivedLinks.length && (
          <p className="ticket-routing-retained m-0 text-caption text-muted-foreground">
            Also linked to {archivedLinks.join(', ')}, which {archivedLinks.length === 1 ? 'is archived and doesn’t' : 'are archived and don’t'} count.
          </p>
        )}
        {error && <p className="m-0 text-small text-danger" role="alert">{error}</p>}
        {changed && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-auto text-caption text-muted-foreground" role="status">Not saved</span>
            <Button variant="secondary" size="sm" type="button" disabled={disabled} onClick={onUndo}>Undo</Button>
            <Button size="sm" type="button" disabled={disabled} onClick={onSave}>{saving ? 'Saving…' : 'Save'}</Button>
          </div>
        )}
      </div>
    </article>
  )
}
