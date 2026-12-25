import { useState } from 'react'
import { PageHeader } from '@/components/patterns/PageHeader'
import { TableCard, TableCardHeader } from '@/components/patterns/TableCard'
import { EmptyState } from '@/components/patterns/EmptyState'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Megaphone, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { AdminDialog } from '@/components/AdminDialog'
import { AnnouncementMessage } from '@/components/AnnouncementMessage'
import { ConfirmText } from '@/components/patterns/ConfirmText'
import { OptionalTag } from '@/components/patterns/OptionalTag'
import { RadioCards } from '@/components/patterns/RadioCards'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { useResource } from '@/hooks/useResource'
import {
  announcementLevels,
  createAnnouncement,
  deleteAnnouncement,
  endAnnouncement,
  getAnnouncements,
  levelLabels,
  updateAnnouncement,
  type Announcement,
  type AnnouncementLevel,
} from '@/services/announcements.service'
import { formatDate } from '@/types/ticketPresentation'
import { cn } from '@/lib/utils'

const MAX = 300
const levelHelp: Record<AnnouncementLevel, string> = {
  INFO: 'Blue. People can dismiss it.',
  WARNING: 'Amber. Stays until it ends.',
  OUTAGE: 'Red, shown first. Stays until it ends.',
}
const stateLabels = { ACTIVE: 'Showing now', SCHEDULED: 'Scheduled', ENDED: 'Ended' }
const toLocalInput = (iso: string | null) => {
  if (!iso) return ''
  const date = new Date(iso)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}
const fromLocalInput = (value: string) => (value ? new Date(value).toISOString() : null)

type Draft = { message: string; level: AnnouncementLevel; startsAt: string; endsAt: string }
export function AnnouncementsPage() {
  const resource = useResource(getAnnouncements)
  const [editing, setEditing] = useState<Announcement | 'new' | null>(null)
  const [ending, setEnding] = useState<Announcement | null>(null)
  const [deleting, setDeleting] = useState<Announcement | null>(null)
  const items = resource.data ?? []
  return (
    <div className="ticket-workspace grid gap-6">
      <PageHeader
        title="Announcements"
        description="A banner at the top of every page. Up to three show at once."
        actions={
          <Button type="button" onClick={() => setEditing('new')}>
            <Plus aria-hidden="true" />
            New announcement
          </Button>
        }
      />
      {!resource.data && resource.loading ? (
        <LoadingState label="Loading announcements..." />
      ) : !resource.data ? (
        <ErrorState error={resource.error} onRetry={resource.reload} resourceName="announcements" />
      ) : (
        <TableCard>
          <TableCardHeader title="Banners" titleId="announcements-heading" count={items.length} />
          {items.length ? (
            items.map((item) => (
              <article
                className="announcement-row grid gap-2 border-b border-border px-6 max-sm:px-4 py-4 last:border-b-0"
                key={item.id}
                data-announcement-id={item.id}
              >
                <AnnouncementMessage level={item.level} className={cn('rounded-md', item.state === 'ENDED' && 'opacity-60')}>
                  {item.message}
                </AnnouncementMessage>
                <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2">
                  <Badge tone={item.state === 'ACTIVE' && !item.waiting ? 'success' : item.state === 'SCHEDULED' ? 'info' : 'neutral'}>
                    {item.waiting ? 'Waiting, three others show' : stateLabels[item.state]}
                  </Badge>
                  <p className="m-0 min-w-0 flex-1 basis-60 text-small text-muted-foreground">
                    {levelLabels[item.level]} · {item.state === 'SCHEDULED' ? 'Starts' : 'Started'}{' '}
                    {formatDate(item.startsAt, true)}
                    {item.endsAt
                      ? ` · ${item.state === 'ENDED' ? 'Ended' : 'Ends'} ${formatDate(item.endsAt, true)}`
                      : ' · No end time'}
                    {item.updatedBy && ` · Last changed by ${item.updatedBy.displayName}`}
                  </p>
                  {item.state === 'ENDED' && (
                    <Button variant="secondary" size="sm" type="button" onClick={() => setDeleting(item)}>
                      Delete
                    </Button>
                  )}
                  {item.state !== 'ENDED' && (
                    <div className="flex gap-2">
                      <Button variant="secondary" size="sm" type="button" onClick={() => setEditing(item)}>
                        Edit
                      </Button>
                      <Button variant="destructive" size="sm" type="button" onClick={() => setEnding(item)}>
                        {item.state === 'SCHEDULED' ? 'Cancel' : 'End now'}
                      </Button>
                    </div>
                  )}
                </div>
              </article>
            ))
          ) : (
            <EmptyState
              icon={Megaphone}
              title="No announcements yet"
              description="Post a banner such as “Email is down, we are on it”."
            />
          )}
        </TableCard>
      )}
      {ending && (
        <AdminDialog
          size="confirm"
          destructive
          title={ending.state === 'SCHEDULED' ? 'Cancel this announcement?' : 'End this announcement now?'}
          submitLabel={ending.state === 'SCHEDULED' ? 'Cancel announcement' : 'End now'}
          busyLabel="Ending…"
          onClose={() => setEnding(null)}
          onDone={() => {
            toast.success(ending.state === 'SCHEDULED' ? 'Scheduled announcement cancelled.' : 'Announcement taken down.')
            setEnding(null)
            resource.reload()
          }}
          submit={() => endAnnouncement(ending.id, ending.updatedAt)}
        >
          <ConfirmText>
            {ending.state === 'SCHEDULED'
              ? 'It won’t be shown. To show it later, create it again.'
              : 'It disappears for everyone right away, and can’t be shown again.'}
          </ConfirmText>
        </AdminDialog>
      )}
      {deleting && (
        <AdminDialog
          size="confirm"
          destructive
          title="Delete this announcement?"
          submitLabel="Delete"
          busyLabel="Deleting…"
          onClose={() => setDeleting(null)}
          onDone={() => {
            toast.success('Announcement deleted.')
            setDeleting(null)
            resource.reload()
          }}
          submit={() => deleteAnnouncement(deleting.id)}
        >
          <ConfirmText>It leaves this list. The audit log keeps its text.</ConfirmText>
        </AdminDialog>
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
      : endAt && endAt <= new Date()
        ? 'The end time is in the past.'
        : endAt && start && endAt <= start
          ? 'The end time must be after the start time.'
          : ''
  const started = item?.state === 'ACTIVE'
  return (
    <AdminDialog
      presentation="drawer"
      width={500}
      title={item ? 'Edit announcement' : 'New announcement'}
      description="A banner at the top of every page."
      submitLabel={item ? 'Save changes' : 'Publish announcement'}
      busyLabel={item ? 'Saving…' : 'Publishing…'}
      valid={!problem}
      missing={problem}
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
        <span className="justify-self-end self-end text-caption font-normal text-muted-foreground tabular-nums">
          {draft.message.length} of {MAX}
        </span>
      </label>
      <RadioCards
        legend="Type"
        value={draft.level}
        options={announcementLevels.map((level) => ({ value: level, label: levelLabels[level], description: levelHelp[level] }))}
        onChange={(level) => setDraft({ ...draft, level })}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        {!started && (
          <label className="field">
            <span>Start<OptionalTag /></span>
            <input
              type="datetime-local"
              aria-label="Start time"
              value={draft.startsAt}
              onChange={(event) => setDraft({ ...draft, startsAt: event.target.value })}
            />
            <span className="text-caption font-normal text-muted-foreground">Empty shows it now.</span>
          </label>
        )}
        <label className="field">
          <span>End<OptionalTag /></span>
          <input
            type="datetime-local"
            aria-label="End time"
            value={draft.endsAt}
            onChange={(event) => setDraft({ ...draft, endsAt: event.target.value })}
          />
          <span className="text-caption font-normal text-muted-foreground">Empty keeps it until you end it.</span>
        </label>
      </div>
      {message && (
        <div className="field">
          <span>Preview</span>
          <AnnouncementMessage level={draft.level} className="rounded-md">{message}</AnnouncementMessage>
        </div>
      )}
    </AdminDialog>
  )
}
