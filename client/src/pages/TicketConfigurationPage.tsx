import { toast } from 'sonner'
import { RefreshSurface } from '@/components/RefreshSurface'
import { useState } from 'react'
import { usePageParam } from '@/hooks/useNumberedList'
import { pageSlice } from '@/lib/pagination'
import { Pagination } from '@/components/patterns/Pagination'
import api from '@/services/api'
import { useResource } from '@/hooks/useResource'
import { AdminDialog } from '@/components/AdminDialog'
import { ConfirmText } from '@/components/patterns/ConfirmText'
import { ActionMenu, ActionMenuItem } from '@/components/ActionMenu'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { EmptyState } from '@/components/patterns/EmptyState'
import { PageHeader } from '@/components/patterns/PageHeader'
import { TableCard, TableCardHeader } from '@/components/patterns/TableCard'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { Reference } from '@/types/administration'
import { Archive, ArchiveRestore, FileText, Lightbulb, ListChecks, Pencil, Shapes, Stamp, Tags } from 'lucide-react'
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
  // Both lists are on screen at once, so each keeps its own page in the URL.
  const pages = { categories: usePageParam('categoriesPage'), tags: usePageParam('tagsPage') }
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
    <RefreshSurface busy={!!(resource.loading && resource.data)}><div className="ticket-workspace grid gap-6">
      <PageHeader title="Ticket configuration" description="Categories and tags that describe support issues." />
      {(['categories', 'tags'] as const).map((catalog) => {
        // Archived records come last; otherwise the order is the server's.
        const ordered = [...resource.data![catalog]].sort((a, b) => Number(!!a.archivedAt) - Number(!!b.archivedAt))
        const shown = pageSlice<CategoryWithForm | Reference>(ordered, pages[catalog].page)
        const noun = catalog === 'categories' ? 'category' : 'tag'
        const menu = (record: CategoryWithForm | Reference, small = false) => (
          <ActionMenu label={`More options for ${noun} ${record.name}`} heading={record.name} triggerClassName={small ? 'size-8 before:inset-1' : undefined}>
            {catalog === 'categories' && (
              <ActionMenuItem icon={<Stamp />} title={`Approval for ${record.name}`} onClick={() => setApprovalFor(record as CategoryWithForm)}>
                Approval
              </ActionMenuItem>
            )}
            <ActionMenuItem icon={<Pencil />} title={`Edit ${record.name}`} onClick={() => setAction({ catalog, record, kind: 'rename' })}>
              Rename
            </ActionMenuItem>
            <ActionMenuItem
              icon={record.archivedAt ? <ArchiveRestore /> : <Archive />}
              title={`${record.archivedAt ? 'Reactivate' : 'Archive'} ${record.name}`}
              onClick={() => setAction({ catalog, record, kind: record.archivedAt ? 'reactivate' : 'archive' })}
            >
              {record.archivedAt ? 'Reactivate' : 'Archive'}
            </ActionMenuItem>
          </ActionMenu>
        )
        return (
        <TableCard key={catalog}>
          <TableCardHeader
            title={catalog === 'categories' ? 'Categories' : 'Tags'}
            count={resource.data![catalog].length}
            description={catalog === 'categories' ? 'Each can have a hint and a request form. Archived names stay reserved.' : undefined}
            actions={
              <Button variant="secondary" onClick={() => setAction({ catalog, kind: 'create' })}>
                Create {noun}
              </Button>
            }
          />
          {!shown.total ? (
            <EmptyState
              icon={catalog === 'categories' ? Shapes : Tags}
              title={`No ${catalog} yet`}
              description={`Create a ${noun} for your service desk.`}
            />
          ) : catalog === 'categories' ? (
            <div className="relative max-w-full overflow-x-auto" role="region" aria-label="Categories" tabIndex={0}>
              <table className="phone-rows w-full border-collapse text-small max-sm:[--phone-row-end:104px] sm:min-w-[720px]">
                <thead className="bg-surface-2">
                  <tr>
                    <th scope="col" className="px-4 py-3 align-middle first:pl-6 last:pr-6 h-10 py-0 text-left text-overline font-semibold whitespace-nowrap text-muted-foreground uppercase">Category</th>
                    <th scope="col" className="px-4 py-3 align-middle first:pl-6 last:pr-6 h-10 py-0 text-left text-overline font-semibold whitespace-nowrap text-muted-foreground uppercase">Request form</th>
                    <th scope="col" className="px-4 py-3 align-middle first:pl-6 last:pr-6 h-10 py-0 text-left text-overline font-semibold whitespace-nowrap text-muted-foreground uppercase">Hint</th>
                    <th scope="col" className="px-4 py-3 align-middle first:pl-6 last:pr-6 h-10 py-0 text-left text-overline font-semibold whitespace-nowrap text-muted-foreground uppercase">Approval</th>
                    <th scope="col" className="px-4 py-3 align-middle first:pl-6 last:pr-6 h-10 py-0 text-left text-overline font-semibold whitespace-nowrap text-muted-foreground uppercase">Status</th>
                    <th scope="col" className="px-4 py-3 align-middle first:pl-6 last:pr-6 h-10 py-0 text-left text-overline font-semibold whitespace-nowrap text-muted-foreground uppercase w-[104px]"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {(shown.items as CategoryWithForm[]).map((record) => {
                    const archived = !!record.archivedAt
                    const count = record.form?.fields.length ?? 0
                    return (
                      <tr key={record.id} className={cn('admin-row catalog-row table-row border-t-0 border-b border-border last:border-b-0 hover:bg-surface-2', archived && 'text-muted-foreground')}>
                        <th scope="row" className="px-4 py-3 align-middle first:pl-6 last:pr-6 text-left font-normal">
                          <span className={cn('[overflow-wrap:anywhere]', archived ? '' : 'font-semibold text-foreground')}>{record.name}</span>
                        </th>
                        <td data-cell="line" className="px-4 py-3 align-middle first:pl-6 last:pr-6">
                          {count ? (
                            <span className="inline-flex items-center gap-1.5">
                              <FileText className="size-4 text-muted-foreground" aria-hidden="true" />
                              {count} question{count === 1 ? '' : 's'} · v{record.form!.version}
                            </span>
                          ) : (
                            <Dash />
                          )}
                        </td>
                        <td data-cell="line" data-label="Hint" className="px-4 py-3 align-middle first:pl-6 last:pr-6">
                          {record.hint ? (
                            <span className="inline-flex items-center gap-1.5">
                              <Lightbulb className="size-4 text-muted-foreground" aria-hidden="true" />
                              Yes
                            </span>
                          ) : (
                            <Dash />
                          )}
                        </td>
                        <td data-cell="line" data-label="Approval" className="px-4 py-3 align-middle first:pl-6 last:pr-6">{record.approvalRule ? approvalRuleLabels[record.approvalRule] : <Dash />}</td>
                        <td className="px-4 py-3 align-middle first:pl-6 last:pr-6">
                          <Badge tone={archived ? 'neutral' : 'success'}>{archived ? 'Archived' : 'Active'}</Badge>
                        </td>
                        <td data-cell="menu" className="px-4 py-3 align-middle first:pl-6 last:pr-6">
                          <div className="flex justify-end">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-touch"
                              aria-label={`Edit request form for ${record.name}`}
                              title={`Request form for ${record.name}`}
                              onClick={() => setFormFor(record)}
                            >
                              <ListChecks />
                            </Button>
                            {menu(record)}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <ul className="m-0 flex list-none flex-wrap gap-2 px-6 max-sm:px-4 py-4">
              {shown.items.map((record) => {
                const archived = !!record.archivedAt
                return (
                  <li
                    key={record.id}
                    className={cn(
                      'admin-row catalog-row inline-flex h-9 flex-row items-center justify-start gap-1.5 rounded-full border border-solid border-border bg-surface-2 py-0 pr-0.5 pl-3 text-small text-foreground',
                      archived && 'border-dashed border-input bg-transparent text-subtle-foreground',
                    )}
                  >
                    <span className="max-w-[180px] truncate" title={record.name}>{record.name}</span>
                    {archived && <span className="text-caption">Archived</span>}
                    {menu(record, true)}
                  </li>
                )
              })}
            </ul>
          )}
          <Pagination
            page={shown.page}
            pageSize={shown.pageSize}
            total={shown.total}
            onPageChange={pages[catalog].setPage}
            label={catalog === 'categories' ? 'Category pages' : 'Tag pages'}
          />
        </TableCard>
        )
      })}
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
function Dash() {
  return (
    <>
      <span className="empty-cell text-subtle-foreground" aria-hidden="true">—</span>
      <span className="sr-only">None</span>
    </>
  )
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
      title="Approval"
      description={category.name}
      submitLabel="Save approval"
      valid={rule !== (category.approvalRule ?? '')}
      missing="No changes yet."
      note="Only affects new requests."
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
        Who approves new requests
        <select value={rule} onChange={(event) => setRule(event.target.value as ApprovalRule | '')}>
          <option value="">No approval needed</option>
          {(Object.keys(approvalRuleLabels) as ApprovalRule[]).map((value) => (
            <option key={value} value={value}>
              {approvalRuleLabels[value]}
            </option>
          ))}
        </select>
      </label>
      <p className="m-0 text-caption text-muted-foreground">
        Requests wait for approval before support sees them, and the response clock starts once approved.
        No line manager? The department head approves. Without one, the request goes straight to support.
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
  const noun = action.catalog === 'categories' ? 'category' : 'tag'
  const url = `/ticket-configuration/${action.catalog}`
  const callbacks = {
    onClose,
    onReload,
    onDone: () => {
      toast.success(`${noun === 'category' ? 'Category' : 'Tag'} saved`)
      onReload()
    },
  }
  if (action.kind === 'archive' || action.kind === 'reactivate') {
    const archive = action.kind === 'archive'
    return (
      <AdminDialog
        size="confirm"
        title={`${archive ? 'Archive' : 'Reactivate'} ${action.record?.name}?`}
        submitLabel={archive ? `Archive ${noun}` : 'Reactivate'}
        busyLabel={archive ? 'Archiving…' : 'Reactivating…'}
        {...callbacks}
        submit={() => api.post(`${url}/${action.record!.id}/${action.kind}`)}
      >
        <ConfirmText>
          {archive ? 'Nobody can pick it any more. Tickets that have it keep it.' : 'It can be picked again.'}
        </ConfirmText>
      </AdminDialog>
    )
  }
  const create = action.kind === 'create'
  const changed = !!name.trim() && name.trim() !== action.record?.name
  return (
    <AdminDialog
      title={create ? `Create ${noun}` : `Rename ${noun}`}
      description={create ? undefined : action.record?.name}
      submitLabel={create ? `Create ${noun}` : 'Save'}
      busyLabel={create ? 'Creating…' : undefined}
      {...callbacks}
      valid={changed}
      missing={name.trim() ? 'No changes yet.' : 'Enter a name.'}
      submit={() =>
        create
          ? api.post(url, { name: name.trim() })
          : api.patch(`${url}/${action.record!.id}`, { name: name.trim() })
      }
    >
      <label className="field">
        Name
        <input aria-label="Configuration name" required maxLength={100} value={name} onChange={(event) => setName(event.target.value)} />
      </label>
    </AdminDialog>
  )
}
