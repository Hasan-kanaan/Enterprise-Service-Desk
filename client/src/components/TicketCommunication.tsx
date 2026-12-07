import { toast } from 'sonner'
import { RefreshSurface } from './RefreshSurface'
import { useOlderPages, uniqueById } from '@/hooks/useOlderPages'
import { AttachmentList, AttachmentPicker } from './Attachments'
import {
  type Attachment,
  postWithAttachments,
} from '@/services/attachments.service'
import { useCallback, useRef, useState } from 'react'
import api, { getApiStatus, getApiErrorMessage } from '@/services/api'
import { useResource } from '@/hooks/useResource'
import { ErrorState, LoadingState } from './TicketUI'
import { cycleLabel, formatDate } from '@/types/ticketPresentation'
import type { WorkCycle } from '@/types/tickets'
import { useAppSelector } from '@/hooks/storeHooks'
import { articleReference } from '@/services/help.service'
import { ArticlePicker } from './ArticlePicker'
import { MessageText } from './MessageText'
import { TemplatePicker } from './TemplatePicker'
import { transitionTicket } from '@/services/operations.service'
import type { TemplateStatus } from '@/services/replyTemplates.service'
import { statusLabels } from '@/types/ticketPresentation'
import '@/help.css'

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
}
type Stream = {
  hasMore: boolean
  nextCursor: string | null
  cycles: Pick<WorkCycle, 'id' | 'sequenceNumber' | 'type' | 'isEnded'>[]
  currentCycleId: number | null
  canPost: boolean
  canReadNotes: boolean
  records: Entry[]
}

export function TicketCommunication({
  ticketId,
  requesterId,
  cycles,
  onChanged,
  refreshKey = 0,
  liveKey = 0,
  onTyping,
  colleaguesTyping = [],
}: {
  ticketId: number
  requesterId: number
  cycles: WorkCycle[]
  onChanged: () => void
  refreshKey?: number
  /** Changes after each live update; data refetches silently. */
  liveKey?: number
  /** Reports whether this person has an unsent reply in progress. */
  onTyping?: (typing: boolean) => void
  /** Names of colleagues currently typing a reply on this ticket. */
  colleaguesTyping?: string[]
}) {
  const [notesAllowed, setNotesAllowed] = useState(false)
  return (
    <>
      <CommunicationStream
        ticketId={ticketId}
        refreshKey={refreshKey}
        liveKey={liveKey}
        requesterId={requesterId}
        cycles={cycles}
        onChanged={onChanged}
        kind="messages"
        onAccess={setNotesAllowed}
        onTyping={onTyping}
        colleaguesTyping={colleaguesTyping}
      />
      {notesAllowed && (
        <CommunicationStream
          ticketId={ticketId}
          refreshKey={refreshKey}
          liveKey={liveKey}
          requesterId={requesterId}
          cycles={cycles}
          onChanged={onChanged}
          kind="internal-notes"
        />
      )}
    </>
  )
}

function CommunicationStream({
  ticketId,
  requesterId,
  cycles,
  kind,
  onChanged,
  refreshKey = 0,
  liveKey = 0,
  onAccess,
  onTyping,
  colleaguesTyping = [],
}: {
  ticketId: number
  requesterId: number
  cycles: WorkCycle[]
  kind: 'messages' | 'internal-notes'
  onChanged: () => void
  refreshKey?: number
  liveKey?: number
  onAccess?: (allowed: boolean) => void
  onTyping?: (typing: boolean) => void
  colleaguesTyping?: string[]
}) {
  const path = `/tickets/${ticketId}/${kind}`
  const resource = useResource(
    useCallback(
      async (signal: AbortSignal) => {
        try {
          const result = (await api.get<Stream>(path, { signal })).data
          if (!signal.aborted) onAccess?.(result.canReadNotes)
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
      [path, onAccess],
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
  /** Status a reply template asked for, applied once the reply is sent. */
  const [thenStatus, setThenStatus] = useState<TemplateStatus | null>(null)
  /** Newest record id already on screen when the current draft began. */
  const [seenUpTo, setSeenUpTo] = useState<number | null>(null)
  const [editing, setEditing] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>()
  const request = useRef<{
    content: string
    cycle: number
    key: string
    files: File[]
  } | null>(null)
  const notes = kind === 'internal-notes'
  const title = notes ? 'Internal notes — support only' : 'Conversation'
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
    // A live update brings a fresh first page: keep the older pages already
    // open and their cursor, but take permissions from the fresh page.
    (fresh, open) => ({
      ...combine(fresh, fresh, open),
      hasMore: open.hasMore,
      nextCursor: open.nextCursor,
    }),
    // Only silent live updates keep older pages; a visible reload starts over.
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
  // Posted by someone else while this person was writing: worth reading first.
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
  const submit = async () => {
    const content = draft.trim()
    const cycle = draftCycle ?? data?.currentCycleId
    if (busy || !content || !cycle || stale || conflict) return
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
          request.current.files !== files
        )
          request.current = { content, cycle, key: crypto.randomUUID(), files }
        saved = (
          await postWithAttachments<Entry>(
            path,
            {
              content,
              expectedCycleId: cycle,
              clientRequestId: request.current.key,
            },
            files,
          )
        ).data
      }
      toast.success(editing !== null ? (notes ? 'Note updated' : 'Message updated') : (notes ? 'Note added' : 'Message sent'))
      const followUp = editing === null ? thenStatus : null
      setDraft('')
      setFiles([])
      clearDraftState()
      setEditing(null)
      request.current = null
      integrate(saved)
      if (followUp) {
        // A separate, normally checked status change: the reply stays sent
        // even if the status cannot change any more.
        try {
          await transitionTicket(ticketId, followUp)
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
      !window.confirm(
        `Delete this ${notes ? 'note' : 'message'} and its attachments?`,
      )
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
  return (
    <>
      <RefreshSurface busy={resource.loading && !!resource.data}><section
        id={notes ? undefined : 'ticket-conversation'}
        className={`panel communication ${notes ? 'internal-notes' : 'public-thread'}`}
        aria-label={title}
      >
        <div className="list-heading">
          <h2>{title}</h2>
        </div>
        <p className="muted">
          {notes
            ? 'Internal notes are visible to authorized support only.'
            : 'Shared with the requester and support team.'}
        </p>
        {resource.loading && !resource.data ? (
          <LoadingState label={`Loading ${title.toLowerCase()}...`} />
        ) : resource.error ? (
          <ErrorState error={resource.error} onRetry={reload} />
        ) : (
          data && (
            <>
              {data.hasMore ? (
                <>
                  <button
                    className="button secondary"
                    disabled={pages.loading || busy}
                    onClick={() => void loadOlder()}
                  >
                    {pages.loading
                      ? 'Loading older...'
                      : `Load older ${notes ? 'notes' : 'messages'}`}
                  </button>
                  <p className="muted small">
                    Showing loaded records; the oldest cycle may be incomplete.
                  </p>
                </>
              ) : data.records.length > 0 ? (
                <p className="muted small">
                  Beginning of {notes ? 'notes' : 'conversation'}.
                </p>
              ) : null}
              {!!pages.error && (
                <ErrorState
                  error={pages.error}
                  onRetry={() => void loadOlder()}
                />
              )}
              {data.records.length === 0 && (
                <p className="muted">
                  No {notes ? 'internal notes' : 'messages'} yet.
                </p>
              )}
              {(data.cycles ?? cycles).map((cycle) => {
                const records = data.records.filter(
                  (record) => record.createdInCycleId === cycle.id,
                )
                if (!records.length) return null
                return (
                  <div key={cycle.id} className="communication-cycle">
                    <h3>
                      {cycleLabel(cycle)}
                      {cycle.isEnded ? ' — read-only' : ''}
                    </h3>
                    <ol className="communication-records">
                      {records.map((record) => (
                        <li key={record.id}>
                          <p className="small">
                            <strong>
                              {record.author.displayName}
                            </strong>
                            <span className="thread-role">
                              {record.author.id === requesterId
                                ? 'Requester'
                                : 'Support'}
                            </span>{' '}
                            · {formatDate(record.createdAt, true)}
                            {record.editedAt && (
                              <span title={formatDate(record.editedAt, true)}>
                                {' '}
                                · edited
                              </span>
                            )}
                          </p>
                          {record.deletedAt ? (
                            <p className="muted">
                              {notes ? 'Note' : 'Message'} deleted &#183;{' '}
                              {formatDate(record.deletedAt, true)}
                            </p>
                          ) : (
                            <MessageText text={record.content ?? ''} />
                          )}
                          <AttachmentList
                            files={record.attachments ?? []}
                            disabled={busy}
                            onDelete={
                              record.canDelete && !conflict
                                ? (file) => remove(record, file)
                                : undefined
                            }
                          />
                          {record.canDelete && (
                            <button
                              type="button"
                              className="text-button"
                              disabled={busy || conflict}
                              onClick={() => void remove(record)}
                            >
                              Delete {notes ? 'note' : 'message'}
                            </button>
                          )}
                          {record.canEdit && (
                            <button
                              className="text-button"
                              disabled={
                                busy ||
                                !!draft ||
                                files.length > 0 ||
                                editing !== null
                              }
                              onClick={() => {
                                setEditing(record.id)
                                setDraft(record.content ?? '')
                                setDraftCycle(record.createdInCycleId)
                                setSeenUpTo(newestId())
                                setError(undefined)
                              }}
                            >
                              Edit {notes ? 'note' : 'message'}
                            </button>
                          )}
                        </li>
                      ))}
                    </ol>
                  </div>
                )
              })}
              {!data.canPost && (
                <p className="notice">This conversation is read-only.</p>
              )}
              {!!error && <ErrorState error={error} onRetry={reload} />}
              {(data.canPost || draft || files.length > 0) && (
                <form
                  onSubmit={(event) => {
                    event.preventDefault()
                    void submit()
                  }}
                >
                  {colleaguesTyping.length > 0 && (
                    <p className="small live-typing" role="status">
                      {typingSentence(colleaguesTyping)}
                    </p>
                  )}
                  <label className="field">
                    {editing !== null ? 'Edit your' : 'New'}{' '}
                    {notes ? 'internal note' : 'message'}
                    <textarea
                      aria-label={
                        notes ? 'Internal note content' : 'Message content'
                      }
                      maxLength={4000}
                      rows={4}
                      value={draft}
                      disabled={busy}
                      onChange={(event) => {
                        setDraft(event.target.value)
                        startDraft()
                        onTyping?.(event.target.value.trim() !== '')
                      }}
                    />
                  </label>
                  <p className="small muted">
                    {draft.length}/4000 characters. Plain text.
                  </p>
                  {support && editing === null && (
                    <ArticlePicker
                      disabled={busy}
                      onPick={(article) => {
                        const line = articleReference(article)
                        setDraft((current) =>
                          (current.trimEnd() ? `${current.trimEnd()}

` : '') + line,
                        )
                        startDraft()
                      }}
                    />
                  )}
                  {support && editing === null && (
                    <TemplatePicker
                      ticketId={ticketId}
                      disabled={busy}
                      onInsert={(rendered) => {
                        setDraft((current) =>
                          current.trim() ? `${current.trimEnd()}

${rendered.body}` : rendered.body,
                        )
                        startDraft()
                        onTyping?.(true)
                        if (rendered.setStatus && rendered.statusAllowed) setThenStatus(rendered.setStatus)
                        else if (rendered.setStatus)
                          toast.info(
                            `This template would set the status to ${statusLabels[rendered.setStatus]}, which isn't possible on this ticket right now. Only the text was inserted.`,
                          )
                      }}
                    />
                  )}
                  {thenStatus && editing === null && (
                    <p className="template-then" role="status">
                      After sending, the status will change to <strong>{statusLabels[thenStatus]}</strong>.{' '}
                      <button type="button" className="text-button" onClick={() => setThenStatus(null)}>
                        Don't change it
                      </button>
                    </p>
                  )}
                  {editing === null && (
                    <AttachmentPicker
                      files={files}
                      disabled={busy}
                      onChange={(next) => {
                        setFiles(next)
                        startDraft()
                      }}
                    />
                  )}
                  {arrivedMeanwhile.length > 0 && (
                    <div className="notice warning live-arrival" role="status">
                      <p>
                        {arrivedMeanwhile.length === 1
                          ? `New ${notes ? 'note' : 'message'} from ${arrivedMeanwhile[0].author.displayName}`
                          : `${arrivedMeanwhile.length} new ${notes ? 'notes' : 'messages'}`}{' '}
                        arrived while you were writing. Read{' '}
                        {arrivedMeanwhile.length === 1 ? 'it' : 'them'} before
                        sending; you can still send as is.
                      </p>
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => setSeenUpTo(newestId())}
                      >
                        Got it
                      </button>
                    </div>
                  )}
                  {stale && (
                    <p className="notice warning">
                      This draft belongs to an earlier cycle. Review it before
                      starting a new message in the current cycle.
                    </p>
                  )}
                  <div className="button-row">
                    <button
                      className="button primary"
                      disabled={
                        busy ||
                        !data.canPost ||
                        stale ||
                        conflict ||
                        !draft.trim()
                      }
                    >
                      {busy
                        ? 'Saving...'
                        : editing !== null
                          ? 'Save edit'
                          : notes
                            ? 'Add internal note'
                            : 'Send message'}
                    </button>
                    {stale && data.canPost && (
                      <button
                        type="button"
                        className="button secondary"
                        disabled={busy}
                        onClick={() => {
                          setEditing(null)
                          setDraftCycle(data.currentCycleId)
                          request.current = null
                        }}
                      >
                        Use reviewed text as new {notes ? 'note' : 'message'}
                      </button>
                    )}
                    {(draft || files.length > 0 || editing !== null) && (
                      <button
                        type="button"
                        className="text-button"
                        disabled={busy}
                        onClick={() => {
                          setDraft('')
                          setFiles([])
                          clearDraftState()
                          setEditing(null)
                          setError(undefined)
                          request.current = null
                        }}
                      >
                        Discard draft
                      </button>
                    )}
                  </div>
                </form>
              )}
            </>
          )
        )}
      </section></RefreshSurface>
    </>
  )
}

function typingSentence(names: string[]) {
  if (names.length === 1) return `${names[0]} is typing a reply…`
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing replies…`
  return `${names[0]} and ${names.length - 1} others are typing replies…`
}
