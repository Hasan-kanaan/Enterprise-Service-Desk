import { useRef, useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { ActionMenu, ActionMenuItem } from '@/components/ActionMenu'
import { AdminDialog } from '@/components/AdminDialog'
import { useConfirm } from '@/components/ConfirmDialog'
import { PageHeader } from '@/components/patterns/PageHeader'
import { TableCard, TableCardHeader } from '@/components/patterns/TableCard'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useResource } from '@/hooks/useResource'
import { getApiErrorMessage } from '@/services/api'
import {
  createTemplate,
  deleteTemplate,
  getTemplates,
  templateStatuses,
  updateTemplate,
  type ReplyTemplate,
  type TemplateInput,
} from '@/services/replyTemplates.service'
import { statusLabels } from '@/types/ticketPresentation'

type Scope = { scope: 'personal' } | { scope: 'team'; teamId: number }
type Section = { key: string; title: string; note: string; templates: ReplyTemplate[]; canManage: boolean; scope: Scope }
type Editing = { section: Section; template?: ReplyTemplate }

const placeholderLabel = (name: string) => {
  const words = name.replace('.', ' ').replace(/([A-Z])/g, ' $1').toLowerCase()
  const text = name.endsWith('.name') || name.endsWith('.displayName') ? `${name.split('.')[0]} name` : words
  return text[0].toUpperCase() + text.slice(1)
}

function TemplateText({ text, known }: { text: string; known: string[] }) {
  return text.split(/(\{\{\s*[\w.]+\s*\}\})/).map((part, index) => {
    const name = /^\{\{\s*([\w.]+)\s*\}\}$/.exec(part)?.[1]
    return name && known.includes(name) ? (
      <span key={index} className="rounded-sm bg-surface-3 px-1.5 py-0.5 text-foreground">{placeholderLabel(name)}</span>
    ) : (
      part
    )
  })
}

export function ReplyTemplatesPage() {
  const library = useResource(getTemplates)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirm, confirmDialog] = useConfirm()
  const remove = async (template: ReplyTemplate) => {
    const confirmed = await confirm({
      title: 'Delete this template?',
      body: `“${template.title}” is deleted${template.teamId ? ' for the whole team' : ''}. Replies already sent don’t change.`,
      confirmLabel: 'Delete template',
      destructive: true,
    })
    if (!confirmed) return
    setBusy(true)
    try {
      await deleteTemplate(template.id)
      toast.success('Template deleted')
      library.reload()
    } catch (failure) {
      toast.error(getApiErrorMessage(failure, 'Could not delete the template.'))
    } finally {
      setBusy(false)
    }
  }
  if (library.loading && !library.data) return <LoadingState label="Loading templates..." />
  if (library.error || !library.data) return <ErrorState error={library.error} onRetry={library.reload} />
  const { personal, teams, placeholders } = library.data
  const sections: Section[] = [
    { key: 'personal', title: 'My templates', note: 'Only you see these.', templates: personal, canManage: true, scope: { scope: 'personal' } },
    ...teams.map(({ team, canManage, templates }) => ({
      key: `team-${team.id}`,
      title: team.name,
      note: canManage
        ? 'Shared with the team. You can change them as its manager.'
        : 'Shared with the team. Only its managers can change them.',
      templates,
      canManage,
      scope: { scope: 'team' as const, teamId: team.id },
    })),
  ]
  return (
    <div className="ticket-workspace grid gap-6">
      {confirmDialog}
      <PageHeader title="Reply templates" description="Saved replies for ticket conversations." />
      {sections.map((section) => (
        <TableCard key={section.key} role="region" aria-label={section.title} className="template-section">
          <TableCardHeader
            title={section.title}
            count={section.templates.length}
            description={section.note}
            actions={
              section.canManage && (
                <Button variant="secondary" size="sm" disabled={busy} onClick={() => setEditing({ section })}>
                  <Plus aria-hidden="true" />
                  New template
                </Button>
              )
            }
          />
          {section.templates.length ? (
            <ul className="m-0 list-none p-0">
              {section.templates.map((template) => (
                <li key={template.id} className="flex items-start gap-3 border-b border-border py-3 pr-4 pl-6 last:border-b-0">
                  <div className="grid min-w-0 flex-1 gap-1 py-1">
                    <span className="flex flex-wrap items-center gap-2 text-body font-medium [overflow-wrap:anywhere]">
                      {template.title}
                      {template.setStatus && <Badge tone="info" className="template-action">Then: {statusLabels[template.setStatus]}</Badge>}
                    </span>
                    <p className="m-0 text-small leading-relaxed whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">
                      <TemplateText text={template.body} known={placeholders} />
                    </p>
                  </div>
                  {section.canManage && (
                    <ActionMenu label={`Actions for ${template.title}`} heading={template.title}>
                      <ActionMenuItem icon={<Pencil aria-hidden="true" />} disabled={busy} onClick={() => setEditing({ section, template })}>Edit</ActionMenuItem>
                      <ActionMenuItem icon={<Trash2 aria-hidden="true" />} destructive disabled={busy} onClick={() => void remove(template)}>Delete</ActionMenuItem>
                    </ActionMenu>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-0 px-6 max-sm:px-4 py-4 text-small text-muted-foreground">
              No templates yet. {section.canManage ? 'Save replies you send often.' : 'The team’s managers add these.'}
            </p>
          )}
        </TableCard>
      ))}
      {editing && (
        <TemplateDialog
          editing={editing}
          placeholders={placeholders}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            library.reload()
          }}
        />
      )}
    </div>
  )
}

const BODY_MAX = 4000

function TemplateDialog({
  editing: { section, template },
  placeholders,
  onClose,
  onSaved,
}: {
  editing: Editing
  placeholders: string[]
  onClose: () => void
  onSaved: () => void
}) {
  const [input, setInput] = useState<TemplateInput>({
    title: template?.title ?? '',
    body: template?.body ?? '',
    setStatus: template?.setStatus ?? null,
  })
  const reply = useRef<HTMLTextAreaElement>(null)
  const insert = (name: string) => {
    const field = reply.current
    if (!field) return
    const text = `{{${name}}}`
    const body = field.value.slice(0, field.selectionStart) + text + field.value.slice(field.selectionEnd)
    if (body.length > BODY_MAX) return
    const cursor = field.selectionStart + text.length
    setInput((current) => ({ ...current, body }))
    requestAnimationFrame(() => {
      field.focus()
      field.setSelectionRange(cursor, cursor)
    })
  }
  return (
    <AdminDialog
      title={template ? 'Edit template' : 'New template'}
      description={section.title}
      submitLabel="Save template"
      valid={!!input.title.trim() && !!input.body.trim()}
      missing="Fill in the title and the reply."
      onClose={onClose}
      submit={() => (template ? updateTemplate(template.id, input) : createTemplate(section.scope, input))}
      onDone={() => {
        toast.success('Template saved')
        onSaved()
      }}
    >
      <label className="field">
        Title
        <input
          aria-label="Template title"
          maxLength={80}
          value={input.title}
          onChange={(event) => setInput({ ...input, title: event.target.value })}
          placeholder="For example, Ask for details"
        />
      </label>
      <label className="field">
        Reply
        <textarea
          ref={reply}
          aria-label="Template text"
          rows={6}
          maxLength={BODY_MAX}
          value={input.body}
          onChange={(event) => setInput({ ...input, body: event.target.value })}
        />
      </label>
      <div className="grid gap-2">
        <span id="template-details" className="text-caption text-muted-foreground">Add a detail that fills itself in</span>
        <div role="group" aria-labelledby="template-details" className="flex flex-wrap gap-2">
          {placeholders.map((name) => (
            <Button
              key={name}
              type="button"
              variant="secondary"
              size="sm"
              className="rounded-full"
              onClick={() => insert(name)}
            >
              {placeholderLabel(name)}
            </Button>
          ))}
        </div>
      </div>
      <label className="field">
        After the reply is sent
        <select
          aria-label="Status after sending"
          value={input.setStatus ?? ''}
          onChange={(event) => setInput({ ...input, setStatus: (event.target.value || null) as TemplateInput['setStatus'] })}
        >
          <option value="">Leave the status as it is</option>
          {templateStatuses.map((status) => <option key={status} value={status}>Set status to {statusLabels[status]}</option>)}
        </select>
      </label>
    </AdminDialog>
  )
}
