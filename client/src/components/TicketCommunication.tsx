import { toast } from 'sonner'
import { useCallback, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { FileText, LoaderCircle, Lock, Paperclip, Pencil, Trash2, X } from 'lucide-react'
import { useOlderPages, uniqueById } from '@/hooks/useOlderPages'
import { AttachmentList } from './Attachments'
import { keepValidFiles } from '@/lib/keep-valid-files'
import { ticketAttachmentProblem, ticketFileTypes } from '@/lib/ticket-files'
import { type Attachment, postWithAttachments } from '@/services/attachments.service'
import api, { getApiStatus, getApiErrorMessage } from '@/services/api'
import { useResource } from '@/hooks/useResource'
import { ErrorState, LoadingState } from './TicketUI'
import { cycleLabel, formatDate, statusLabels } from '@/types/ticketPresentation'
import type { MergedTicket, WorkCycle } from '@/types/tickets'
import { NativeSelect } from '@/components/ui/native-select'
import { useAppSelector } from '@/hooks/storeHooks'
import { articleReference } from '@/services/help.service'
import { ArticlePicker } from './ArticlePicker'
import { MessageText } from './MessageText'
import { TemplatePicker } from './TemplatePicker'
import { ActionMenu, ActionMenuItem } from './ActionMenu'
import { Avatar } from './Avatar'
import { RefreshSurface } from './RefreshSurface'
import { HiddenFileInput } from './patterns/AttachmentPicker'
import { Notice } from './patterns/Notice'
import { transitionTicket } from '@/services/operations.service'
import type { TemplateStatus } from '@/services/replyTemplates.service'
import { useConfirm } from '@/components/ConfirmDialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { cn } from '@/lib/utils'

export type CommunicationKind = 'messages' | 'internal-notes'

const LIMIT = 4000
const COUNT_FROM = 3500

type Entry = {
  id: number
  createdInCycleId: number
  author: { id: number; displayName: string }
  content: string | null
  deletedAt: string | null
  canDelete: boolean
  attachments: Attachment[]
  createdAt: string
  editedAt: string | null
  canEdit: boolean
  origin?: Recipient
  sentTo?: Recipient[]
}
type Recipient = { ticketId: number; requester: { id: number; displayName: string } }
type Stream = {
  hasMore: boolean
  nextCursor: string | null
  total?: number
  cycles: Pick<WorkCycle, 'id' | 'sequenceNumber' | 'type' | 'isEnded'>[]
  currentCycleId: number | null
  canPost: boolean
  canReadNotes: boolean
  records: Entry[]
}

type StreamProps = {
  ticketId: number
  requesterId: number
  audience?: string
  readOnlyText?: string
  cycles: WorkCycle[]
  onChanged: () => void
  refreshKey?: number
  liveKey?: number
  onTyping?: (typing: boolean) => void
  colleaguesTyping?: string[]
  requesterName?: string
  mergedTickets?: MergedTicket[]
}

export function TicketCommunication({
  tab: controlledTab,
  onTab,
  hideTabs = false,
  onNotesAccess,
  className,
  ...stream
}: StreamProps & {
  tab?: CommunicationKind
  onTab?: (tab: CommunicationKind) => void
  hideTabs?: boolean
  onNotesAccess?: (allowed: boolean) => void
  className?: string
}) {
  const [notesAllowed, setNotesAllowed] = useState(false)
  const [totals, setTotals] = useState<Partial<Record<CommunicationKind, number>>>({})
  const [ownTab, setOwnTab] = useState<CommunicationKind>('messages')
  const wanted = controlledTab ?? ownTab
  const tab = notesAllowed ? wanted : 'messages'
  const access = useCallback(
    (allowed: boolean) => {
      setNotesAllowed(allowed)
      onNotesAccess?.(allowed)
    },
    [onNotesAccess],
  )
  const messageTotal = useCallback((total?: number) => setTotals((now) => ({ ...now, messages: total })), [])
  const noteTotal = useCallback((total?: number) => setTotals((now) => ({ ...now, 'internal-notes': total })), [])
  const pick = (next: CommunicationKind) => {
    setOwnTab(next)
    onTab?.(next)
  }
  const tabButton = (kind: CommunicationKind, text: string, icon?: ReactNode) => (
    <button
      type="button"
      aria-pressed={tab === kind}
      onClick={() => pick(kind)}
      className={cn(
        '-mb-px inline-flex min-h-12 cursor-pointer items-center gap-1.5 border-0 border-b-2 border-solid border-transparent bg-transparent px-0 text-label whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
        tab === kind && (kind === 'messages' ? 'border-primary text-foreground' : 'border-warning text-foreground'),
      )}
    >
      {icon}
      {text}
      {!!totals[kind] && <Badge>{totals[kind]}</Badge>}
    </button>
  )
  return (
    <Card id="ticket-conversation" className={cn('min-w-0 scroll-mt-20', className)}>
      {notesAllowed && !hideTabs ? (
        <div role="group" aria-label="Conversation or internal notes" className="flex gap-5 border-b border-border px-6 max-sm:px-4">
          {tabButton('messages', 'Conversation')}
          {tabButton('internal-notes', 'Internal notes', <Lock className="size-3.5" aria-hidden="true" />)}
        </div>
      ) : (
        !hideTabs && <h2 className="m-0 border-b border-border px-6 py-3.5 text-h2 max-sm:px-4">Conversation</h2>
      )}
      <div hidden={tab !== 'messages'}>
        <CommunicationStream {...stream} kind="messages" onAccess={access} onTotal={messageTotal} />
      </div>
      {notesAllowed && (
        <div hidden={tab !== 'internal-notes'}>
          <CommunicationStream {...stream} onTyping={undefined} colleaguesTyping={undefined} kind="internal-notes" onTotal={noteTotal} />
        </div>
      )}
    </Card>
  )
}

function CommunicationStream({
  ticketId,
  requesterId,
  audience = 'The requester',
  readOnlyText = 'This conversation is read-only.',
  cycles,
  kind,
  onChanged,
  refreshKey = 0,
  liveKey = 0,
  onAccess,
  onTotal,
  onTyping,
  colleaguesTyping = [],
  requesterName = 'The requester',
  mergedTickets = [],
}: StreamProps & {
  kind: CommunicationKind
  onAccess?: (allowed: boolean) => void
  onTotal?: (total?: number) => void
}) {
  const path = `/tickets/${ticketId}/${kind}`
  const resource = useResource(
    useCallback(
      async (signal: AbortSignal) => {
        try {
          const result = (await api.get<Stream>(path, { signal })).data
          if (!signal.aborted) {
            onAccess?.(result.canReadNotes)
            onTotal?.(result.total)
          }
          return result
        } catch (failure) {
          if (
            !signal.aborted &&
            [401, 403, 404].includes(getApiStatus(failure) ?? 0)
          )
            onAccess?.(false)
          throw failure
        }
      },
      [path, onAccess, onTotal],
    ),
    refreshKey,
    liveKey,
  )
  const role = useAppSelector((state) => state.auth.user?.role)
  const myId = useAppSelector((state) => state.auth.user?.id)
  const support = kind === 'messages' && (role === 'AGENT' || role === 'MANAGER')
  const [draft, setDraft] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [draftCycle, setDraftCycle] = useState<number | null>(null)
  const [thenStatus, setThenStatus] = useState<TemplateStatus | null>(null)
  const [seenUpTo, setSeenUpTo] = useState<number | null>(null)
  const [editing, setEditing] = useState<number | null>(null)
  const [chosenTarget, setTarget] = useState('REQUESTER')
  const choosing = support && mergedTickets.length > 0 && editing === null
  const target = choosing && (chosenTarget === 'ALL' || mergedTickets.some((item) => String(item.id) === chosenTarget)) ? chosenTarget : 'REQUESTER'
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const [fileProblem, setFileProblem] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const [confirm, confirmDialog] = useConfirm()
  const request = useRef<{
    content: string
    cycle: number
    key: string
    files: File[]
    target: string
  } | null>(null)
  const notes = kind === 'internal-notes'
  const title = notes ? 'Internal notes — support only' : 'Conversation'
  const word = notes ? 'note' : 'message'
  const combine = (base: Stream, current: Stream, older: Stream): Stream => ({
    ...base,
    records: uniqueById([...older.records, ...current.records])
      .map((record) => ({
        ...record,
        canEdit:
          record.canEdit &&
          base.canPost &&
          record.createdInCycleId === base.currentCycleId,
        canDelete:
          record.canDelete &&
          base.canPost &&
          record.createdInCycleId === base.currentCycleId,
      }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id - b.id),
    cycles: uniqueById([...current.cycles, ...older.cycles]).sort(
      (a, b) => b.sequenceNumber - a.sequenceNumber,
    ),
  })
  const pages = useOlderPages(
    resource.data,
    (current, older) => combine(older, current, older),
    (fresh, open) => ({
      ...combine(fresh, fresh, open),
      hasMore: open.hasMore,
      nextCursor: open.nextCursor,
    }),
    `${refreshKey}:${resource.revision}`,
  )
  const data = pages.data
  const newestId = () =>
    Math.max(0, ...(data?.records.map((record) => record.id) ?? []))
  const startDraft = () => {
    if (draftCycle === null) setDraftCycle(data?.currentCycleId ?? null)
    if (seenUpTo === null) setSeenUpTo(newestId())
  }
  const clearDraftState = () => {
    setDraftCycle(null)
    setSeenUpTo(null)
    setThenStatus(null)
    onTyping?.(false)
  }
  const arrivedMeanwhile =
    seenUpTo === null
      ? []
      : (data?.records ?? []).filter(
          (record) =>
            record.id > seenUpTo &&
            record.author.id !== myId &&
            !record.deletedAt,
        )
  const integrate = (entry: Entry) =>
    pages.update((current) => ({
      ...current,
      records: uniqueById([
        ...current.records,
        {
          ...entry,
          canEdit:
            !entry.deletedAt &&
            current.canPost &&
            entry.createdInCycleId === current.currentCycleId,
          canDelete:
            !entry.deletedAt &&
            current.canPost &&
            entry.createdInCycleId === current.currentCycleId,
        },
      ]).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id - b.id),
    }))
  const loadOlder = () =>
    pages.load(
      async () =>
        (await api.get<Stream>(path, { params: { cursor: data?.nextCursor } }))
          .data,
    )
  const stale =
    !!data && draftCycle !== null && draftCycle !== data.currentCycleId
  const conflict = getApiStatus(error) === 409
  const reload = () => {
    setError(undefined)
    resource.reload()
  }
  const ownRequesterGetsIt = target === 'REQUESTER' || target === 'ALL'
  const other = mergedTickets.find((item) => String(item.id) === target)
  const filesBlocked = files.length > 0 && target !== 'REQUESTER'
  const submit = async () => {
    const content = draft.trim()
    const cycle = draftCycle ?? data?.currentCycleId
    if (busy || !content || !cycle || stale || conflict || filesBlocked) return
    setBusy(true)
    setError(undefined)
    try {
      let saved: Entry
      if (editing !== null) {
        saved = (
          await api.patch<Entry>(`${path}/${editing}`, {
            content,
            expectedCycleId: cycle,
          })
        ).data
      } else {
        if (
          !request.current ||
          request.current.content !== content ||
          request.current.cycle !== cycle ||
          request.current.files !== files ||
          request.current.target !== target
        )
          request.current = { content, cycle, key: crypto.randomUUID(), files, target }
        saved = (
          await postWithAttachments<Entry>(
            path,
            {
              content,
              expectedCycleId: cycle,
              clientRequestId: request.current.key,
              ...(target === 'REQUESTER' ? {} : { sendTo: target === 'ALL' ? 'ALL' : [Number(target)] }),
            },
            files,
          )
        ).data
      }
      toast.success(editing !== null ? (notes ? 'Note updated' : 'Message updated') : (notes ? 'Note added' : 'Message sent'))
      const followUp = editing === null && ownRequesterGetsIt ? thenStatus : null
      setDraft('')
      setFiles([])
      clearDraftState()
      setEditing(null)
      request.current = null
      setTarget('REQUESTER')
      if (target === 'REQUESTER') integrate(saved)
      else await resource.refresh()
      if (followUp) {
        try {
          await transitionTicket(
            ticketId,
            followUp,
            undefined,
            undefined,
            undefined,
            followUp === 'WAITING_FOR_EMPLOYEE' || followUp === 'BLOCKED' ? { replyMessageId: saved.id } : {},
          )
          toast.success(`Status set to ${statusLabels[followUp]}`)
        } catch (failure) {
          toast.error(
            getApiErrorMessage(failure, 'The reply was sent, but the status could not be changed.'),
          )
        }
        onChanged()
      }
      if (!notes && !data?.canReadNotes && editing === null) onChanged()
    } catch (failure) {
      setError(failure)
      toast.error(getApiErrorMessage(failure, 'Could not save the message or note.'))
    } finally {
      setBusy(false)
    }
  }
  const remove = async (record: Entry, file?: Attachment) => {
    if (busy) return
    if (
      !file &&
      !(await confirm({
        title: `Delete this ${notes ? 'note' : 'message'}?`,
        body: 'Its attachments are deleted too.',
        confirmLabel: `Delete ${notes ? 'note' : 'message'}`,
        destructive: true,
      }))
    )
      return
    setBusy(true)
    setError(undefined)
    try {
      const removed = await api.delete<Entry | Attachment>(
        `${path}/${record.id}${file ? `/attachments/${file.id}` : ''}`,
        { data: { expectedCycleId: data?.currentCycleId } },
      )
      if (editing === record.id && !file) {
        setEditing(null)
        setDraft('')
        clearDraftState()
      }
      if (file)
        pages.update((current) => ({
          ...current,
          records: current.records.map((item) =>
            item.id === record.id
              ? {
                  ...item,
                  attachments: item.attachments.map((attachment) =>
                    attachment.id === file.id
                      ? (removed.data as Attachment)
                      : attachment,
                  ),
                }
              : item,
          ),
        }))
      else integrate(removed.data as Entry)
      if (!file) toast.success(notes ? 'Note deleted' : 'Message deleted')
    } catch (failure) {
      setError(failure)
      if (file) throw failure
      toast.error(getApiErrorMessage(failure, 'Could not delete the message or note.'))
    } finally {
      setBusy(false)
    }
  }
  const addText = (text: string) => {
    setDraft((current) => (current.trim() ? `${current.trimEnd()}\n\n${text}` : text))
    startDraft()
  }
  const addFiles = (added: File[]) => {
    const { kept, problem } = keepValidFiles(files, added, ticketAttachmentProblem)
    setFileProblem(problem ?? '')
    if (kept.length === files.length) return
    setFiles(kept)
    startDraft()
  }
  const discard = () => {
    setDraft('')
    setFiles([])
    setFileProblem('')
    clearDraftState()
    setEditing(null)
    setError(undefined)
    request.current = null
  }
  const drop = (event: DragEvent) => {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    if (!busy && editing === null) addFiles(Array.from(event.dataTransfer.files))
  }
  const isRequester = (record: Entry) => record.author.id === (record.origin?.requester.id ?? requesterId)
  const started = !!draft || files.length > 0 || editing !== null
  const shownCycles = (data?.cycles ?? cycles).filter((cycle) => data?.records.some((record) => record.createdInCycleId === cycle.id))
  const cycleHeadings = shownCycles.length > 1 || (shownCycles[0]?.sequenceNumber ?? 1) > 1
  return (
    <>
      {confirmDialog}
      <RefreshSurface busy={resource.loading && !!resource.data}>
        <section className={cn('communication', notes ? 'internal-notes' : 'public-thread')} aria-label={title}>
          {resource.loading && !resource.data ? (
            <div className="p-6"><LoadingState label={`Loading ${notes ? 'notes' : 'conversation'}...`} /></div>
          ) : resource.error ? (
            <div className="p-6"><ErrorState error={resource.error} onRetry={reload} /></div>
          ) : (
            data && (
              <>
                <div className="grid gap-5 px-6 py-5 max-sm:px-4">
                  {data.hasMore && (
                    <Button variant="secondary" size="sm" className="justify-self-center" disabled={pages.loading || busy} onClick={() => void loadOlder()}>
                      {pages.loading ? 'Loading older...' : `Load older ${word}s`}
                    </Button>
                  )}
                  {!!pages.error && <ErrorState error={pages.error} onRetry={() => void loadOlder()} />}
                  {!data.records.length && (
                    <p className="m-0 text-small text-muted-foreground">No {notes ? 'internal notes' : 'messages'} yet.</p>
                  )}
                  {[...shownCycles].reverse().map((cycle) => (
                    <div key={cycle.id} className="communication-cycle grid gap-5">
                      {cycleHeadings && (
                        <h3 className="m-0 flex items-center gap-3 text-caption font-normal text-muted-foreground before:h-px before:flex-1 before:bg-border after:h-px after:flex-1 after:bg-border">
                          {cycleLabel(cycle)}{cycle.isEnded ? ', read-only' : ''}
                        </h3>
                      )}
                      <ol className="communication-records m-0 grid list-none gap-5 p-0">
                        {data.records
                          .filter((record) => record.createdInCycleId === cycle.id)
                          .map((record) => (
                            <li key={record.id} className="flex min-w-0 items-start gap-3">
                              <Avatar displayName={record.author.displayName} size={30} />
                              <div className="grid min-w-0 flex-1 gap-1.5">
                                <div className="flex min-h-7 flex-wrap items-center gap-x-2 gap-y-0.5 text-small">
                                  <strong className="font-medium">{record.author.displayName}</strong>
                                  <Badge tone={isRequester(record) ? 'info' : 'neutral'}>
                                    {isRequester(record) ? 'Requester' : 'Support'}
                                  </Badge>
                                  {routeText(record) && <Badge className="message-route">{routeText(record)}</Badge>}
                                  <span className="text-caption text-muted-foreground">
                                    {formatDate(record.createdAt, true)}
                                    {record.editedAt && <span title={formatDate(record.editedAt, true)}> · edited</span>}
                                  </span>
                                </div>
                                {record.deletedAt ? (
                                  <p className="m-0 text-small text-muted-foreground">
                                    {notes ? 'Note' : 'Message'} deleted · {formatDate(record.deletedAt, true)}
                                  </p>
                                ) : (
                                  <div className={cn(notes && 'rounded-lg border border-warning/30 bg-warning-soft px-3 py-2.5')}>
                                    <MessageText text={record.content ?? ''} />
                                  </div>
                                )}
                                <AttachmentList
                                  files={record.attachments ?? []}
                                  disabled={busy}
                                  onDelete={record.canDelete && !conflict ? (file) => remove(record, file) : undefined}
                                />
                              </div>
                              {(record.canEdit || record.canDelete) && (
                                <ActionMenu label={`${notes ? 'Note' : 'Message'} actions`} heading={notes ? 'Your note' : 'Your message'} triggerClassName="-mt-2 -mr-2.5">
                                  {record.canEdit && (
                                    <ActionMenuItem
                                      icon={<Pencil />}
                                      reason={editing === null && started ? `Send or clear your new ${word} first` : undefined}
                                      disabled={busy || started}
                                      onClick={() => {
                                        setEditing(record.id)
                                        setDraft(record.content ?? '')
                                        setDraftCycle(record.createdInCycleId)
                                        setSeenUpTo(newestId())
                                        setError(undefined)
                                      }}
                                    >
                                      Edit {word}
                                    </ActionMenuItem>
                                  )}
                                  {record.canDelete && (
                                    <ActionMenuItem icon={<Trash2 />} destructive disabled={busy || conflict} onClick={() => void remove(record)}>
                                      Delete {word}
                                    </ActionMenuItem>
                                  )}
                                </ActionMenu>
                              )}
                            </li>
                          ))}
                      </ol>
                    </div>
                  ))}
                </div>
                {!!error && <div className="px-6 pb-4 max-sm:px-4"><ErrorState error={error} onRetry={conflict ? reload : undefined} /></div>}
                {!data.canPost && (
                  <p className="m-0 border-t border-border px-6 py-4 text-small text-muted-foreground max-sm:px-4">{readOnlyText}</p>
                )}
                {(data.canPost || started) && (
                  <form
                    className="grid gap-2.5 rounded-b-xl border-t border-border bg-card px-6 py-4 max-sm:sticky max-sm:bottom-0 max-sm:z-10 max-sm:px-4 max-sm:py-3"
                    onSubmit={(event) => {
                      event.preventDefault()
                      void submit()
                    }}
                    onDragOver={(event) => event.dataTransfer.types.includes('Files') && event.preventDefault()}
                    onDrop={drop}
                  >
                    {colleaguesTyping.length > 0 && (
                      <p className="live-typing m-0 text-caption text-primary" role="status">{typingSentence(colleaguesTyping)}</p>
                    )}
                    {arrivedMeanwhile.length > 0 && (
                      <Notice
                        tone="info"
                        role="status"
                        className="live-arrival"
                        action={<Button variant="link" type="button" onClick={() => setSeenUpTo(newestId())}>Got it</Button>}
                      >
                        {arrivedMeanwhile.length === 1
                          ? `New ${word} from ${arrivedMeanwhile[0].author.displayName}`
                          : `${arrivedMeanwhile.length} new ${word}s`}{' '}
                        arrived while you were writing.
                      </Notice>
                    )}
                    {stale && (
                      <Notice
                        tone="warning"
                        action={
                          data.canPost && (
                            <Button
                              variant="secondary"
                              size="sm"
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setEditing(null)
                                setDraftCycle(data.currentCycleId)
                                request.current = null
                              }}
                            >
                              Use it as a new {word}
                            </Button>
                          )
                        }
                      >
                        You wrote this before the ticket was reopened. Read it again before you send it.
                      </Notice>
                    )}
                    {thenStatus && editing === null && ownRequesterGetsIt && (
                      <Notice
                        role="status"
                        action={<Button variant="link" type="button" onClick={() => setThenStatus(null)}>Do not change it</Button>}
                      >
                        After sending, the status changes to <strong>{statusLabels[thenStatus]}</strong>.
                      </Notice>
                    )}
                    {choosing && (
                      <label className="reply-target flex flex-wrap items-center gap-2 text-small text-muted-foreground">
                        Reply to
                        <NativeSelect
                          aria-label="Reply to"
                          wrapperClassName="w-[260px] max-w-full max-sm:w-full"
                          value={target}
                          disabled={busy}
                          onChange={(event) => setTarget(event.target.value)}
                        >
                          <option value="REQUESTER">{requesterName}, #{ticketId}</option>
                          {mergedTickets.map((item) => (
                            <option key={item.id} value={item.id}>{item.requester.displayName}, #{item.id}</option>
                          ))}
                          <option value="ALL">Everyone</option>
                        </NativeSelect>
                      </label>
                    )}
                    <div
                      className={cn(
                        'min-w-0 overflow-hidden rounded-lg border bg-surface-2 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30',
                        notes ? 'border-warning/50 bg-warning-soft' : 'border-input',
                      )}
                    >
                      <textarea
                        aria-label={notes ? 'Internal note content' : 'Message content'}
                        className="m-0 block min-h-20 w-full resize-y border-0 bg-transparent px-3 pt-3 pb-2 text-body text-foreground outline-none placeholder:text-muted-foreground max-sm:min-h-12 max-sm:text-[16px]"
                        placeholder={editing !== null ? undefined : notes ? 'Write an internal note' : support ? 'Write a reply' : 'Write a message'}
                        maxLength={LIMIT}
                        value={draft}
                        disabled={busy}
                        onChange={(event) => {
                          setDraft(event.target.value)
                          startDraft()
                          onTyping?.(event.target.value.trim() !== '')
                        }}
                      />
                      {files.length > 0 && (
                        <ul aria-label="Selected files" className="m-0 flex list-none flex-wrap gap-2 px-3 pb-2">
                          {files.map((file, index) => (
                            <li key={`${file.name}-${file.size}-${index}`} className="flex max-w-full items-center gap-1.5 rounded-md bg-surface-3 pl-2.5 text-caption text-foreground">
                              <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                              <span className="truncate">{file.name}</span>
                              <button
                                type="button"
                                aria-label={`Remove ${file.name}`}
                                disabled={busy}
                                className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                                onClick={() => setFiles(files.filter((_, at) => at !== index))}
                              >
                                <X className="size-3.5" aria-hidden="true" />
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                      <div className="flex flex-wrap items-center gap-1 px-1.5 pb-1.5">
                        {support && editing === null && (
                          <>
                            <TemplatePicker
                              ticketId={ticketId}
                              disabled={busy}
                              onInsert={(rendered) => {
                                addText(rendered.body)
                                onTyping?.(true)
                                if (rendered.setStatus && rendered.statusAllowed) setThenStatus(rendered.setStatus)
                                else if (rendered.setStatus)
                                  toast.info(
                                    `This template would set the status to ${statusLabels[rendered.setStatus]}, which isn't possible on this ticket right now. Only the text was inserted.`,
                                  )
                              }}
                            />
                            <ArticlePicker disabled={busy} onPick={(article) => addText(articleReference(article))} />
                          </>
                        )}
                        {editing === null && (
                          <>
                            <HiddenFileInput inputRef={fileInput} accept={ticketFileTypes} multiple disabled={busy} aria-label="Attach files" onFiles={addFiles} />
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="px-2"
                              disabled={busy}
                              title="Up to 5 files, 60 MB in total: images, documents, logs or video"
                              onClick={() => fileInput.current?.click()}
                            >
                              <Paperclip aria-hidden="true" />
                              Attach
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                    {filesBlocked && (
                      <p role="alert" className="m-0 text-caption text-danger">Files can only go to {requesterName}. Remove them, or reply to {requesterName}.</p>
                    )}
                    {target === 'ALL' && (
                      <p className="same-text m-0 text-caption text-muted-foreground" role="status">Everyone gets exactly this text. Leave out names and personal details.</p>
                    )}
                    {fileProblem && <p role="alert" className="m-0 text-caption text-danger">{fileProblem}</p>}
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 flex-1 text-caption text-muted-foreground">
                        {editing !== null ? `Editing your ${word}` : notes ? 'Only support sees this.' : other ? `${other.requester.displayName} sees this on #${other.id}.` : target === 'ALL' ? 'Everyone sees this on their own ticket.' : `${audience} ${audience.includes(' and ') ? 'see' : 'sees'} this.`}
                        {draft.length >= COUNT_FROM && <span className="tabular-nums"> · {draft.length} of {LIMIT}</span>}
                      </span>
                      {started && (
                        <Button variant="ghost" type="button" disabled={busy} onClick={discard}>
                          {editing !== null ? 'Cancel edit' : 'Discard'}
                        </Button>
                      )}
                      <Button disabled={busy || !data.canPost || stale || conflict || filesBlocked || !draft.trim()}>
                        {busy && <LoaderCircle className="animate-spin" aria-hidden="true" />}
                        {busy
                          ? editing !== null ? 'Saving…' : 'Sending…'
                          : editing !== null
                            ? 'Save edit'
                            : notes
                              ? 'Add note'
                              : thenStatus
                                ? 'Send and change status'
                                : support ? 'Send reply' : 'Send message'}
                      </Button>
                    </div>
                  </form>
                )}
              </>
            )
          )}
        </section>
      </RefreshSurface>
    </>
  )
}



function routeText(record: Entry) {
  if (record.sentTo?.length) return `To ${record.sentTo.map(({ requester }) => requester.displayName).join(', ')}`
  if (!record.origin) return null
  const { requester, ticketId } = record.origin
  return `${record.author.id === requester.id ? 'From' : 'To'} ${requester.displayName}, #${ticketId}`
}

function typingSentence(names: string[]) {
  if (names.length === 1) return `${names[0]} is typing a reply…`
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing replies…`
  return `${names[0]} and ${names.length - 1} others are typing replies…`
}
