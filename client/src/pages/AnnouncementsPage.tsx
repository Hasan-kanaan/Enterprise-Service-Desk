import { useState } from 'react'
import { toast } from 'sonner'
import { AdminDialog } from '@/components/AdminDialog'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { useResource } from '@/hooks/useResource'
import { getApiErrorMessage } from '@/services/api'
import {
  announcementLevels,
  createAnnouncement,
  endAnnouncement,
  getAnnouncements,
  levelLabels,
  updateAnnouncement,
  type Announcement,
  type AnnouncementLevel,
} from '@/services/announcements.service'
import { formatDate } from '@/types/ticketPresentation'

const MAX = 300
const levelHelp: Record<AnnouncementLevel, string> = {
  INFO: 'Blue. People can dismiss it.',
  WARNING: 'Amber. Stays until it ends.',
  OUTAGE: 'Red, shown first. Stays until it ends.',
}
const stateLabels = { ACTIVE: 'Showing now', SCHEDULED: 'Scheduled', ENDED: 'Ended' }

/** `datetime-local` works in local time without a zone. */
const toLocalInput = (iso: string | null) => {
  if (!iso) return ''
  const date = new Date(iso)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}
const fromLocalInput = (value: string) => (value ? new Date(value).toISOString() : null)

type Draft = { message: string; level: AnnouncementLevel; startsAt: string; endsAt: string }

/** ADMIN and SUPER_ADMIN: banners every signed-in user sees. */
export function AnnouncementsPage() {
  const resource = useResource(getAnnouncements)
  const [editing, setEditing] = useState<Announcement | 'new' | null>(null)
  const [busyId, setBusyId] = useState<number | null>(null)
  const end = async (item: Announcement) => {
    setBusyId(item.id)
    try {
      await endAnnouncement(item.id, item.updatedAt)
      toast.success(item.state === 'SCHEDULED' ? 'Scheduled announcement cancelled.' : 'Announcement taken down.')
      resource.reload()
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not end the announcement.'))
      resource.reload()
    } finally {
      setBusyId(null)
    }
  }
  const items = resource.data ?? []
  return (
    <div className="ticket-workspace">
      <header className="page-heading">
        <div>
          <h1>Announcements</h1>
          <p className="muted">
            A banner at the top of every page for everyone who is signed in, such as "Email is down, we're on it".
            Up to three show at once, outages first.
          </p>
        </div>
        <button className="button primary" type="button" onClick={() => setEditing('new')}>
          New announcement
        </button>
      </header>
      {!resource.data && resource.loading ? (
        <LoadingState label="Loading announcements..." />
      ) : !resource.data ? (
        <ErrorState error={resource.error} onRetry={resource.reload} resourceName="announcements" />
      ) : (
        <section className="panel">
          {items.length ? (
            items.map((item) => (
              <article className="admin-row announcement-row" key={item.id} data-announcement-id={item.id}>
                <div>
                  <p className={`announcement-preview announcement-${item.level.toLowerCase()}`}>{item.message}</p>
                  <p className="small muted">
                    <strong>{stateLabels[item.state]}</strong> · {levelLabels[item.level]} ·{' '}
                    {item.state === 'SCHEDULED' ? 'Starts' : 'Started'} {formatDate(item.startsAt, true)}
                    {item.endsAt
                      ? ` · ${item.state === 'ENDED' ? 'Ended' : 'Ends'} ${formatDate(item.endsAt, true)}`
                      : ' · No end time'}
                    {item.updatedBy && ` · Last changed by ${item.updatedBy.displayName}`}
                  </p>
                </div>
                {item.state !== 'ENDED' && (
                  <div className="row-actions">
                    <button className="button secondary" type="button" onClick={() => setEditing(item)}>
                      Edit
                    </button>
                    <button
                      className="button danger"
                      type="button"
                      disabled={busyId === item.id}
                      onClick={() => void end(item)}
                    >
                      {item.state === 'SCHEDULED' ? 'Cancel' : 'End now'}
                    </button>
                  </div>
                )}
              </article>
            ))
          ) : (
            <p className="muted">No announcements yet.</p>
          )}
        </section>
      )}
      {editing && (
        <AnnouncementDialog
          item={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null)
            resource.reload()
          }}
        />
      )}
    </div>
  )
}

function AnnouncementDialog({
  item,
  onClose,
  onDone,
}: {
  item: Announcement | null
  onClose: () => void
  onDone: () => void
}) {
  const [draft, setDraft] = useState<Draft>(() => ({
    message: item?.message ?? '',
    level: item?.level ?? 'INFO',
    startsAt: item?.state === 'SCHEDULED' ? toLocalInput(item.startsAt) : '',
    endsAt: toLocalInput(item?.endsAt ?? null),
  }))
  const message = draft.message.trim()
  const start = draft.startsAt ? new Date(draft.startsAt) : null
  const endAt = draft.endsAt ? new Date(draft.endsAt) : null
  const problem = !message
    ? 'Write a message.'
    : message.length > MAX
      ? `Keep it under ${MAX} characters.`
      : endAt && start && endAt <= start
        ? 'The end time must be after the start time.'
        : ''
  const started = item?.state === 'ACTIVE'
  return (
    <AdminDialog
      title={item ? 'Edit announcement' : 'New announcement'}
      valid={!problem}
      onClose={onClose}
      onDone={() => {
        toast.success(item ? 'Announcement updated.' : 'Announcement published.')
        onDone()
      }}
      submit={() => {
        const input = {
          message,
          level: draft.level,
          ...(started ? {} : draft.startsAt ? { startsAt: fromLocalInput(draft.startsAt)! } : {}),
          endsAt: fromLocalInput(draft.endsAt),
        }
        return item
          ? updateAnnouncement(item.id, { ...input, expectedUpdatedAt: item.updatedAt })
          : createAnnouncement(input)
      }}
    >
      <label className="field">
        Message
        <textarea
          aria-label="Announcement message"
          rows={3}
          maxLength={MAX}
          value={draft.message}
          placeholder="Email is down for everyone. We're working on it and will update here."
          onChange={(event) => setDraft({ ...draft, message: event.target.value })}
        />
        <span className="small muted">
          {draft.message.length}/{MAX}
        </span>
      </label>
      <fieldset className="announcement-levels">
        <legend>Type</legend>
        {announcementLevels.map((level) => (
          <label key={level} className="check-option">
            <input
              type="radio"
              name="announcement-level"
              aria-label={levelLabels[level]}
              checked={draft.level === level}
              onChange={() => setDraft({ ...draft, level })}
            />
            <span>
              <strong>{levelLabels[level]}</strong> <span className="muted">{levelHelp[level]}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="form-columns">
        {!started && (
          <label className="field">
            Start (optional)
            <input
              type="datetime-local"
              aria-label="Start time"
              value={draft.startsAt}
              onChange={(event) => setDraft({ ...draft, startsAt: event.target.value })}
            />
            <span className="small muted">Leave empty to show it now.</span>
          </label>
        )}
        <label className="field">
          End (optional)
          <input
            type="datetime-local"
            aria-label="End time"
            value={draft.endsAt}
            onChange={(event) => setDraft({ ...draft, endsAt: event.target.value })}
          />
          <span className="small muted">Leave empty to keep it until you end it.</span>
        </label>
      </div>
      {message && (
        <div className="field">
          Preview
          <p className={`announcement-preview announcement-${draft.level.toLowerCase()}`}>{message}</p>
        </div>
      )}
      {problem && draft.message && <p className="field-error">{problem}</p>}
    </AdminDialog>
  )
}
