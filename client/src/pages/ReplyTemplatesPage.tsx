import { useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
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
import { EmptyState, ErrorState, LoadingState } from '@/components/TicketUI'
import { Modal } from '@/components/Modal'

type Editing =
  | { kind: 'new'; scope: { scope: 'personal' } | { scope: 'team'; teamId: number }; where: string }
  | { kind: 'edit'; template: ReplyTemplate; where: string }

/** Personal reply templates, and the templates of the teams this person is on. */
export function ReplyTemplatesPage() {
  const library = useResource(getTemplates)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [busy, setBusy] = useState(false)
  const remove = async (template: ReplyTemplate) => {
    if (!window.confirm(`Delete the template "${template.title}"?`)) return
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
  const section = (
    title: string,
    note: string,
    templates: ReplyTemplate[],
    canManage: boolean,
    scope: Editing & { kind: 'new' },
  ) => (
    <section className="panel template-section" key={title}>
      <div className="list-heading">
        <div>
          <h2>{title}</h2>
          <p className="muted small">{note}</p>
        </div>
        {canManage && (
          <button className="button secondary" disabled={busy} onClick={() => setEditing(scope)}>
            <Plus size={15} aria-hidden="true" /> New template
          </button>
        )}
      </div>
      {templates.length ? (
        <ul className="template-list">
          {templates.map((template) => (
            <li key={template.id}>
              <div>
                <strong>{template.title}</strong>
                {template.setStatus && (
                  <span className="template-action">Then: {statusLabels[template.setStatus]}</span>
                )}
                <p className="template-body">{template.body}</p>
              </div>
              {canManage && (
                <div className="button-row">
                  <button
                    className="text-button"
                    aria-label={`Edit ${template.title}`}
                    disabled={busy}
                    onClick={() => setEditing({ kind: 'edit', template, where: title })}
                  >
                    <Pencil size={15} aria-hidden="true" /> Edit
                  </button>
                  <button
                    className="text-button"
                    aria-label={`Delete ${template.title}`}
                    disabled={busy}
                    onClick={() => void remove(template)}
                  >
                    <Trash2 size={15} aria-hidden="true" /> Delete
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="No templates yet">
          <p>{canManage ? 'Save replies you send often.' : 'The team lead or manager adds these.'}</p>
        </EmptyState>
      )}
    </section>
  )
  return (
    <div className="ticket-workspace">
      <header className="page-heading">
        <div>
          <h1>Reply templates</h1>
          <p className="muted">
            Insert a saved reply from any ticket's conversation. Placeholders are filled in for the ticket, and a
            template can also change the status once the reply is sent.
          </p>
        </div>
      </header>
      {section('My templates', 'Only you see these.', personal, true, {
        kind: 'new',
        scope: { scope: 'personal' },
        where: 'My templates',
      })}
      {teams.map((entry) =>
        section(
          `${entry.team.name} templates`,
          entry.canManage
            ? 'Shared with everyone on the team. You can change them as its lead or manager.'
            : 'Shared with everyone on the team. Only its lead or manager can change them.',
          entry.templates,
          entry.canManage,
          {
            kind: 'new',
            scope: { scope: 'team', teamId: entry.team.id },
            where: `${entry.team.name} templates`,
          },
        ),
      )}
      {editing && (
        <TemplateForm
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

function TemplateForm({
  editing,
  placeholders,
  onClose,
  onSaved,
}: {
  editing: Editing
  placeholders: string[]
  onClose: () => void
  onSaved: () => void
}) {
  const initial = editing.kind === 'edit' ? editing.template : null
  const [input, setInput] = useState<TemplateInput>({
    title: initial?.title ?? '',
    body: initial?.body ?? '',
    setStatus: initial?.setStatus ?? null,
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy || !input.title.trim() || !input.body.trim()) return
    setBusy(true)
    setError('')
    try {
      if (editing.kind === 'edit') await updateTemplate(editing.template.id, input)
      else await createTemplate(editing.scope, input)
      toast.success('Template saved')
      onSaved()
    } catch (failure) {
      setError(getApiErrorMessage(failure, 'Could not save the template.'))
    } finally {
      setBusy(false)
    }
  }
  const insert = (name: string) => setInput((current) => ({ ...current, body: `${current.body}{{${name}}}` }))
  return (
    <Modal title={editing.kind === 'edit' ? 'Edit template' : `New template · ${editing.where}`} onClose={onClose}>
      <form className="template-form" onSubmit={save}>
        <label className="field">
          <span>Title</span>
          <input
            aria-label="Template title"
            maxLength={80}
            value={input.title}
            onChange={(event) => setInput({ ...input, title: event.target.value })}
            placeholder="e.g. Ask for details"
          />
        </label>
        <label className="field">
          <span>Reply</span>
          <textarea
            aria-label="Template text"
            rows={7}
            maxLength={4000}
            value={input.body}
            onChange={(event) => setInput({ ...input, body: event.target.value })}
          />
        </label>
        <div className="placeholder-chips" aria-label="Insert a placeholder">
          {placeholders.map((name) => (
            <button key={name} type="button" className="chip" onClick={() => insert(name)}>
              {`{{${name}}}`}
            </button>
          ))}
        </div>
        <label className="field">
          <span>After the reply is sent</span>
          <select
            aria-label="Status after sending"
            value={input.setStatus ?? ''}
            onChange={(event) =>
              setInput({ ...input, setStatus: (event.target.value || null) as TemplateInput['setStatus'] })
            }
          >
            <option value="">Leave the status as it is</option>
            {templateStatuses.map((status) => (
              <option key={status} value={status}>
                Set status to {statusLabels[status]}
              </option>
            ))}
          </select>
        </label>
        {error && (
          <p className="notice warning" role="alert">
            {error}
          </p>
        )}
        <div className="button-row">
          <button className="button primary" disabled={busy || !input.title.trim() || !input.body.trim()}>
            {busy ? 'Saving…' : 'Save template'}
          </button>
          <button type="button" className="text-button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  )
}
