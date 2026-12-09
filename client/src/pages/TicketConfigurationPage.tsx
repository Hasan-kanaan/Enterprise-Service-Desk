import { toast } from 'sonner'
import { RefreshSurface } from '@/components/RefreshSurface'
import { useState } from 'react'
import api from '@/services/api'
import { useResource } from '@/hooks/useResource'
import { AdminDialog } from '@/components/AdminDialog'
import { ActionMenu } from '@/components/ActionMenu'
import { ErrorState, LoadingState, EmptyState } from '@/components/TicketUI'
import type { Reference } from '@/types/administration'
import { Archive, ArchiveRestore, ListChecks, Pencil, Stamp } from 'lucide-react'
import { approvalRuleLabels, type ApprovalRule } from '@/services/approvals.service'
import {
  CategoryFormEditor,
  type CategoryWithForm,
} from '@/components/CategoryFormEditor'
type Catalog = 'categories' | 'tags'
type Action = {
  catalog: Catalog
  kind: 'create' | 'rename' | 'archive' | 'reactivate'
  record?: Reference
}
const load = async (signal: AbortSignal) => {
  const [categories, tags] = await Promise.all([
    api.get<CategoryWithForm[]>('/ticket-configuration/categories', { signal }),
    api.get<Reference[]>('/ticket-configuration/tags', { signal }),
  ])
  return { categories: categories.data, tags: tags.data }
}
export function TicketConfigurationPage() {
  const resource = useResource(load)
  const [action, setAction] = useState<Action | null>(null)
  const [formFor, setFormFor] = useState<CategoryWithForm | null>(null)
  const [approvalFor, setApprovalFor] = useState<CategoryWithForm | null>(null)
  const reload = () => {
    setAction(null)
    setFormFor(null)
    setApprovalFor(null)
    resource.reload()
  }
  if (resource.loading && !resource.data)
    return <LoadingState variant="page" label="Loading ticket configuration..." />
  if (resource.error || !resource.data)
    return <ErrorState error={resource.error} onRetry={reload} />
  return (
    <RefreshSurface busy={!!(resource.loading && resource.data)}><div className="ticket-workspace">
      <header className="page-heading">
        <div>
          <h1>Ticket configuration</h1>
          <p className="muted">
            Categories and tags describe support issues. Each category can have
            a hint and a request form. Archived names remain reserved.
          </p>
        </div>
      </header>
      {(['categories', 'tags'] as const).map((catalog) => (
        <section className="panel" key={catalog}>
          <div className="list-heading">
            <h2>{catalog === 'categories' ? 'Categories' : 'Tags'}</h2>
            <button
              className="button secondary"
              onClick={() => setAction({ catalog, kind: 'create' })}
            >
              Create {catalog === 'categories' ? 'category' : 'tag'}
            </button>
          </div>
          {resource.data![catalog].length ? (
            resource.data![catalog].map((record) => (
              <article className="admin-row catalog-row" key={record.id}>
                <span>
                  {record.name}
                  {catalog === 'categories' && (
                    <span className="small muted catalog-form-summary">
                      {formSummary(record as CategoryWithForm)}
                    </span>
                  )}
                </span>
                <span>{record.archivedAt ? 'Archived' : 'Active'}</span>
                <div className="admin-row-actions">
                  {catalog === 'categories' && (
                    <button
                      type="button"
                      className="button secondary admin-row-icon-action"
                      aria-label={`Edit request form for ${record.name}`}
                      title={`Request form for ${record.name}`}
                      onClick={() => setFormFor(record as CategoryWithForm)}
                    >
                      <ListChecks size={16} aria-hidden="true" />
                    </button>
                  )}
                  <button
                    type="button"
                    className="button secondary admin-row-icon-action"
                    aria-label={`Edit ${record.name}`}
                    title={`Edit ${record.name}`}
                    onClick={() =>
                      setAction({ catalog, record, kind: 'rename' })
                    }
                  >
                    <Pencil size={16} aria-hidden="true" />
                  </button>
                  <ActionMenu label={`More options for ${catalog === 'categories' ? 'category' : 'tag'} ${record.name}`}>
                  {catalog === 'categories' && (
                    <button
                      className="button secondary"
                      title={`Approval for ${record.name}`}
                      onClick={() => setApprovalFor(record as CategoryWithForm)}
                    >
                      <Stamp size={16} aria-hidden="true" />
                      Approval
                    </button>
                  )}
                  <button
                    className="button secondary"
                    title={`Edit ${record.name}`}
                    onClick={() =>
                      setAction({ catalog, record, kind: 'rename' })
                    }
                  >
                    <Pencil size={16} aria-hidden="true" />
                    Rename
                  </button>
                  <button
                    className="button secondary"
                    title={`${record.archivedAt ? 'Reactivate' : 'Archive'} ${record.name}`}
                    onClick={() =>
                      setAction({
                        catalog,
                        record,
                        kind: record.archivedAt ? 'reactivate' : 'archive',
                      })
                    }
                  >
                    {record.archivedAt ? (
                      <ArchiveRestore size={16} aria-hidden="true" />
                    ) : (
                      <Archive size={16} aria-hidden="true" />
                    )}
                    {record.archivedAt ? 'Reactivate' : 'Archive'}
                  </button>
                  </ActionMenu>
                </div>
              </article>
            ))
          ) : (
            <EmptyState title={`No ${catalog} yet`}>
              <p>Create a {catalog === 'categories' ? 'category' : 'tag'} for your service desk.</p>
            </EmptyState>
          )}
        </section>
      ))}
      {approvalFor && (
        <ApprovalDialog
          key={approvalFor.id}
          category={approvalFor}
          onClose={() => setApprovalFor(null)}
          onReload={reload}
        />
      )}
      {formFor && (
        <CategoryFormEditor
          key={formFor.id}
          category={formFor}
          onClose={() => setFormFor(null)}
          onReload={reload}
        />
      )}
      {action && (
        <ConfigurationDialog
          key={`${action.catalog}-${action.kind}-${action.record?.id}`}
          action={action}
          onClose={() => setAction(null)}
          onReload={reload}
        />
      )}
    </div></RefreshSurface>
  )
}
function formSummary(category: CategoryWithForm) {
  const count = category.form?.fields.length ?? 0
  const questions = count
    ? `${count} question${count === 1 ? '' : 's'} (version ${category.form!.version})`
    : 'No request form'
  const parts = [questions]
  if (category.hint) parts.push('has hint')
  if (category.approvalRule)
    parts.push(`needs approval: ${approvalRuleLabels[category.approvalRule].toLowerCase()}`)
  return parts.join(' · ')
}
function ApprovalDialog({
  category,
  onClose,
  onReload,
}: {
  category: CategoryWithForm
  onClose: () => void
  onReload: () => void
}) {
  const [rule, setRule] = useState<ApprovalRule | ''>(category.approvalRule ?? '')
  return (
    <AdminDialog
      title={`Approval for ${category.name}`}
      submit={() =>
        api.put(`/ticket-configuration/categories/${category.id}/approval`, {
          approvalRule: rule || null,
        })
      }
      onClose={onClose}
      onDone={() => {
        toast.success('Approval rule saved')
        onReload()
      }}
      onReload={onReload}
    >
      <label className="field">
        <span>Who approves new requests in this category</span>
        <select value={rule} onChange={(event) => setRule(event.target.value as ApprovalRule | '')}>
          <option value="">No approval needed</option>
          {(Object.keys(approvalRuleLabels) as ApprovalRule[]).map((value) => (
            <option key={value} value={value}>
              {approvalRuleLabels[value]}
            </option>
          ))}
        </select>
      </label>
      <p className="small muted">
        New requests wait for approval before support sees them, and the
        response clock starts once approved. With no eligible line manager the
        requester's department head approves; with neither, the request goes
        straight to support and its history says why. Requests already
        submitted keep the rule they were submitted under.
      </p>
    </AdminDialog>
  )
}
function ConfigurationDialog({
  action,
  onClose,
  onReload,
}: {
  action: Action
  onClose: () => void
  onReload: () => void
}) {
  const [name, setName] = useState(action.record?.name ?? '')
  const naming = action.kind === 'create' || action.kind === 'rename'
  const url = `/ticket-configuration/${action.catalog}`
  return (
    <AdminDialog
      presentation={naming ? 'drawer' : 'modal'}
      title={`${action.kind[0].toUpperCase() + action.kind.slice(1)} ${action.record?.name ?? (action.catalog === 'categories' ? 'category' : 'tag')}`}
      onClose={onClose}
      onReload={onReload}
      onDone={() => { toast.success('Ticket configuration updated'); onReload() }}
      valid={!naming || !!name.trim()}
      submit={() =>
        action.kind === 'create'
          ? api.post(url, { name: name.trim() })
          : action.kind === 'rename'
            ? api.patch(`${url}/${action.record!.id}`, { name: name.trim() })
            : api.post(`${url}/${action.record!.id}/${action.kind}`)
      }
    >
      {naming ? (
        <label className="field">
          Name
          <input
            aria-label="Configuration name"
            required
            maxLength={100}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
      ) : (
        <p className="notice warning">
          {action.kind === 'archive'
            ? 'Confirm archival. Existing references remain intact. This record will be unavailable for new selections.'
            : 'Restore eligibility for future selections.'}
        </p>
      )}
    </AdminDialog>
  )
}
