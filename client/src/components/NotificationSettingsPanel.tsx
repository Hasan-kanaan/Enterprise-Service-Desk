import { useState, type Dispatch, type SetStateAction } from 'react'
import { LoaderCircle } from 'lucide-react'
import { toast } from 'sonner'
import { Disclosure } from './patterns/DetailCard'
import { SettingRow } from './settings/SettingsUI'
import { ErrorState, LoadingState } from './TicketUI'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useResource } from '@/hooks/useResource'
import { getApiErrorMessage } from '@/services/api'
import {
  getNotificationPreferences,
  notificationEmailDescriptions,
  notificationTypeLabels,
  updateNotificationPreferences,
  type NotificationType,
} from '@/services/notifications.service'

export type EmailDraft = Partial<Record<NotificationType, boolean>>

const groups: { title: string; types: NotificationType[] }[] = [
  { title: 'Replies and progress', types: ['SUPPORT_MESSAGE', 'WAITING_FOR_EMPLOYEE', 'RESOLVED', 'REOPENED', 'REQUESTER_CANCELLED', 'REQUESTER_CLOSED'] },
  { title: 'Reminders and closing', types: ['AUTO_CLOSE_WARNING', 'WAITING_REMINDER', 'CLOSED_NO_RESPONSE', 'WAITING_CLOSE_WARNING', 'CLOSED_AUTOMATICALLY'] },
  { title: 'Merged requests', types: ['TICKET_MERGED', 'TICKET_UNMERGED'] },
  { title: 'Followers', types: ['WATCHER_ADDED', 'REQUEST_WATCHER_ADDED'] },
  {
    title: 'Approval of your requests',
    types: ['APPROVAL_GRANTED', 'APPROVAL_STILL_WAITING', 'APPROVAL_ADMIN_APPROVED', 'APPROVAL_ADMIN_SKIPPED', 'APPROVAL_QUESTION', 'APPROVAL_QUESTION_REMINDER'],
  },
  {
    title: 'Approvals you give',
    types: [
      'APPROVAL_REQUESTED',
      'APPROVAL_REMINDER',
      'APPROVAL_ESCALATED',
      'APPROVAL_WITHDRAWN',
      'APPROVAL_DECIDED',
      'APPROVED_TICKET_DECLINED',
      'APPROVAL_ADMIN_ACTED',
      'APPROVAL_ANSWERED',
    ],
  },
  {
    title: 'Your support work',
    types: ['PRIMARY_AGENT_ASSIGNED', 'PRIMARY_AGENT_UNASSIGNED', 'SUBTASK_ASSIGNED', 'SUBTASK_UNASSIGNED', 'REQUESTER_MESSAGE', 'ARTICLE_REQUESTED', 'ARTICLE_SENT_BACK', 'ARTICLE_REJECTED'],
  },
  { title: 'Teams you manage', types: ['TICKET_REACHED_TEAM', 'SUBTASK_REACHED_TEAM', 'SLA_BREACHED', 'LOW_RATING', 'ARTICLE_READY', 'ARTICLE_NOT_USEFUL', 'ARTICLE_NEEDS_PERSON'] },
]
const grouped = new Set(groups.flatMap(({ types }) => types))

export function NotificationSettingsPanel({ draft, setDraft }: { draft: EmailDraft; setDraft: Dispatch<SetStateAction<EmailDraft>> }) {
  const resource = useResource(getNotificationPreferences)
  const [busy, setBusy] = useState(false)
  const saved = resource.data ?? []
  const value = (type: NotificationType, fallback: boolean) => draft[type] ?? fallback
  const changed = saved.filter(({ type, email }) => value(type, email) !== email)
  const allOn = saved.every(({ type, email }) => value(type, email))
  const shown = [
    ...groups.map(({ title, types }) => ({ title, items: types.flatMap((type) => saved.filter((item) => item.type === type)) })),
    { title: 'Other', items: saved.filter(({ type }) => !grouped.has(type)) },
  ].filter(({ items }) => items.length)

  const save = async () => {
    if (!changed.length || busy) return
    setBusy(true)
    try {
      await updateNotificationPreferences(changed.map(({ type, email }) => ({ type, email: value(type, email) })))
      await resource.refresh()
      setDraft({})
      toast.success('Email settings saved')
    } catch (failure) {
      toast.error(getApiErrorMessage(failure, 'Could not save email settings.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <section id="notification-settings" className="min-w-0 overflow-hidden rounded-lg border border-border bg-card" aria-labelledby="notification-settings-heading">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 px-6 py-5 max-sm:px-4">
          <div className="grid min-w-0 flex-1 basis-72 gap-1">
            <h2 id="notification-settings-heading" className="m-0 text-h2">Email notifications</h2>
            <p className="m-0 text-caption text-muted-foreground">
              Which updates also go to your email. An email is skipped if you already read the update here before it is sent. Account
              security emails are always sent.
            </p>
          </div>
          {saved.length > 0 && (
            <Button
              variant="link"
              disabled={busy}
              onClick={() => setDraft(Object.fromEntries(saved.map(({ type }) => [type, !allOn])))}
            >
              {allOn ? 'Turn all off' : 'Turn all on'}
            </Button>
          )}
        </div>
        {resource.loading && !resource.data ? (
          <div className="px-6 max-sm:px-4 pb-6"><LoadingState label="Loading email settings..." /></div>
        ) : resource.error && !resource.data ? (
          <div className="px-6 max-sm:px-4 pb-6"><ErrorState error={resource.error} onRetry={resource.reload} /></div>
        ) : (
          <div className="notification-settings">
            {shown.map(({ title, items }, index) => (
              <Disclosure
                key={title}
                className="border-t border-border"
                open={index === 0}
                title={title}
                flush
                aside={`${items.filter(({ type, email }) => value(type, email)).length} of ${items.length} on`}
              >
                <ul className="m-0 list-none p-0">
                  {items.map(({ type, email }) => (
                    <li key={type} className="border-t border-border">
                      <SettingRow title={notificationTypeLabels[type]} description={notificationEmailDescriptions[type]}>
                        <Switch
                          aria-label={notificationTypeLabels[type]}
                          checked={value(type, email)}
                          disabled={busy}
                          onCheckedChange={(checked) => setDraft((previous) => ({ ...previous, [type]: checked }))}
                        />
                      </SettingRow>
                    </li>
                  ))}
                </ul>
              </Disclosure>
            ))}
          </div>
        )}
      </section>
      {changed.length > 0 && (
        <div
          role="region"
          aria-label="Unsaved email settings"
          className="sticky bottom-4 z-10 flex min-h-14 flex-wrap items-center gap-2 rounded-lg border border-input bg-surface-2 py-2.5 pr-3 pl-5 shadow-lg max-sm:bottom-0 max-sm:-mx-3.5 max-sm:rounded-none max-sm:border-x-0 max-sm:border-b-0 max-sm:px-3.5"
        >
          <span className="mr-auto text-small" role="status">{changed.length} {changed.length === 1 ? 'change' : 'changes'} not saved</span>
          <Button variant="ghost" disabled={busy} onClick={() => setDraft({})}>Undo</Button>
          <Button disabled={busy} onClick={() => void save()}>
            {busy && <LoaderCircle className="animate-spin" aria-hidden="true" />}
            {busy ? 'Saving…' : 'Save'}
          </Button>
        </div>
      )}
    </>
  )
}
