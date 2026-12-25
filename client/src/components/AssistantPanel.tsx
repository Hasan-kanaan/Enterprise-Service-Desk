import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, BookOpen, ChevronRight, CirclePlus, FileText, ListChecks, LoaderCircle, MessageSquare, Plus, RotateCw, SendHorizontal, Sparkles, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { AiFeedbackButtons } from './AiFeedbackButtons'
import { AssistantDraftCard } from './AssistantDraftCard'
import { AssistantReplyCard } from './AssistantReplyCard'
import { useConfirm } from './ConfirmDialog'
import { Notice } from './patterns/Notice'
import { StatusBadge } from './TicketUI'
import { useAppDispatch, useAppSelector } from '@/hooks/storeHooks'
import { mergeFoundSources } from '@/lib/merge-found-sources'
import { isRecordId } from '@/lib/record-id'
import { cn } from '@/lib/utils'
import { rateAssistantAnswer } from '@/services/ai-feedback.service'
import {
  answerRated,
  assistantClosed,
  assistantOpened,
  loadAssistantConversations,
  openAssistantConversation,
  refreshAssistantConversation,
  removeAssistantConversation,
  sendAssistantText,
  showConversationList,
  startNewConversation,
} from '@/store/assistantSlice'
import { ticketStatuses, type TicketStatus } from '@/types/tickets'
import type { AssistantConversationSummary, AssistantDraft, AssistantMessage, AssistantShownTicket } from '@/types/assistant'

const MAX_MESSAGE = 2000
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const formatDate = (value: string) => {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '' : dateFormat.format(date)
}
const conversationTitle = (item: AssistantConversationSummary) => item.title?.trim() || 'New conversation'

export function AssistantLauncher() {
  const dispatch = useAppDispatch()
  const open = useAppSelector((state) => state.assistant.open)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => () => void dispatch(assistantClosed()), [dispatch])
  return (
    <>
      <Button
        ref={trigger}
        variant="ghost"
        size="icon-touch"
        aria-label="Assistant"
        title="Assistant"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => dispatch(assistantOpened())}
      >
        <Sparkles aria-hidden="true" />
      </Button>
      {open && <AssistantPanel trigger={trigger} />}
    </>
  )
}

function AssistantPanel({ trigger }: { trigger: RefObject<HTMLButtonElement | null> }) {
  const dispatch = useAppDispatch()
  const view = useAppSelector((state) => state.assistant.view)
  const currentId = useAppSelector((state) => state.assistant.currentId)
  const sending = useAppSelector((state) => !!state.assistant.sending)
  const dialog = useRef<HTMLDialogElement>(null)
  const headingId = useId()
  const close = () => {
    dispatch(assistantClosed())
  }
  useEffect(() => {
    const element = dialog.current
    const button = trigger.current
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    element?.showModal()
    return () => {
      element?.close()
      document.body.style.overflow = overflow
      if (button?.isConnected) button.focus()
    }
  }, [trigger])
  useEffect(() => {
    void dispatch(loadAssistantConversations())
    void dispatch(refreshAssistantConversation())
  }, [dispatch])
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    const target =
      view === 'thread'
        ? element.querySelector<HTMLElement>('[data-assistant-composer]')
        : element.querySelector<HTMLElement>('[data-assistant-new]')
    if (target && !target.matches(':disabled')) target.focus()
    else if (!element.contains(document.activeElement)) element.querySelector<HTMLElement>('[data-assistant-close]')?.focus()
  }, [view, currentId])
  return (
    <dialog
      ref={dialog}
      role="dialog"
      aria-labelledby={headingId}
      className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-full max-w-none flex-col sm:max-w-[440px] border-0 border-border bg-card p-0 sm:border-l text-foreground shadow-xl open:flex backdrop:bg-background/70"
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
      onClick={(event) => {
        const rect = event.currentTarget.getBoundingClientRect()
        if (event.target === event.currentTarget && event.clientX < rect.left) close()
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Tab') return
        const controls = [
          ...event.currentTarget.querySelectorAll<HTMLElement>('a[href],button,input,select,textarea,[tabindex="0"]'),
        ].filter((element) => !element.matches(':disabled') && element.getClientRects().length)
        const first = controls[0],
          last = controls.at(-1)
        if (!first) {
          event.preventDefault()
          return
        }
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault()
          last?.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first.focus()
        }
      }}
    >
      <div className="flex flex-none items-center gap-1 border-b border-border py-2 pr-2 pl-4">
        {view === 'thread' && (
          <Button
            variant="ghost"
            size="icon-touch"
            className="-ml-3"
            aria-label="All conversations"
            title="All conversations"
            onClick={() => dispatch(showConversationList())}
          >
            <ArrowLeft aria-hidden="true" />
          </Button>
        )}
        <h2 id={headingId} className="m-0 min-w-0 flex-1 truncate text-h2">
          {view === 'list' ? 'Conversations' : 'Assistant'}
        </h2>
        <Button
          variant="ghost"
          size="sm"
          data-assistant-new=""
          disabled={sending}
          onClick={() => dispatch(startNewConversation())}
        >
          <Plus aria-hidden="true" />
          New conversation
        </Button>
        <Button variant="ghost" size="icon-touch" data-assistant-close="" aria-label="Close assistant" title="Close" onClick={close}>
          <X aria-hidden="true" />
        </Button>
      </div>
      {view === 'list' ? <ConversationList /> : <Thread onNavigate={close} />}
    </dialog>
  )
}

function ConversationList() {
  const dispatch = useAppDispatch()
  const conversations = useAppSelector((state) => state.assistant.conversations)
  const status = useAppSelector((state) => state.assistant.listStatus)
  const listError = useAppSelector((state) => state.assistant.listError)
  const currentId = useAppSelector((state) => state.assistant.currentId)
  const [confirm, confirmDialog] = useConfirm()
  const [deleting, setDeleting] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const remove = async (id: string, title: string) => {
    if (
      !(await confirm({
        title: 'Delete this conversation?',
        body: `“${title}” is deleted for good. Requests you created from it stay.`,
        confirmLabel: 'Delete conversation',
        destructive: true,
      }))
    )
      return
    setDeleting(id)
    setError(null)
    setNotice(null)
    const result = await dispatch(removeAssistantConversation(id))
    setDeleting(null)
    if (removeAssistantConversation.rejected.match(result)) setError(result.payload ?? 'Could not delete this conversation.')
    else setNotice('Deleted')
  }
  return (
    <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto p-4" role="region" aria-label="Conversations" tabIndex={0}>
      {confirmDialog}
      {error && <Notice tone="danger" role="alert">{error}</Notice>}
      <p className="sr-only" role="status">{notice}</p>
      {status === 'loading' && !conversations.length && <p className="m-0 text-small text-muted-foreground">Loading…</p>}
      {status === 'error' && (
        <Notice tone="danger" role="alert" action={<Button variant="link" onClick={() => void dispatch(loadAssistantConversations())}>Try again</Button>}>
          {listError}
        </Notice>
      )}
      {status === 'ready' && !conversations.length && (
        <div className="grid justify-items-center gap-3 px-4 py-14 text-center">
          <span className="flex size-11 items-center justify-center rounded-full bg-surface-3 text-muted-foreground"><Sparkles className="size-5" aria-hidden="true" /></span>
          <div className="grid gap-1">
            <p className="m-0 text-body font-medium">No conversations yet</p>
            <p className="m-0 text-small text-muted-foreground">Find help articles, check your requests or prepare a new one.</p>
          </div>
        </div>
      )}
      {conversations.length > 0 && (
        <ul className="m-0 grid list-none gap-1 p-0">
          {conversations.map((item) => {
            const title = conversationTitle(item)
            return (
              <li key={item.id} className={cn('flex items-center rounded-lg hover:bg-surface-2', item.id === currentId && 'bg-surface-2')}>
                <button
                  type="button"
                  className="grid min-w-0 flex-1 cursor-pointer gap-0.5 rounded-lg border-0 bg-transparent px-3 py-2.5 text-left text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-current={item.id === currentId ? 'true' : undefined}
                  onClick={() => void dispatch(openAssistantConversation(item.id))}
                >
                  <span className="truncate text-small font-medium">{title}</span>
                  <span className="text-caption text-muted-foreground">{formatDate(item.lastMessageAt)}</span>
                </button>
                <Button
                  variant="ghost"
                  size="icon-touch"
                  aria-label={`Delete conversation: ${title}`}
                  title="Delete"
                  disabled={deleting === item.id}
                  onClick={() => void remove(item.id, title)}
                >
                  {deleting === item.id ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
                </Button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

const starters = [
  { icon: BookOpen, label: 'Find a help article', text: 'Find a help article about ' },
  { icon: ListChecks, label: 'Check on my requests', text: 'What is the status of my requests?' },
  { icon: CirclePlus, label: 'Prepare a new request', text: 'Prepare a new request: ' },
]

function inReadingOrder(messages: AssistantMessage[]) {
  const ordered: AssistantMessage[] = []
  let found: AssistantMessage[] = []
  for (const message of messages) {
    if (message.role === 'TOOL') found.push(message)
    else if (message.role === 'ASSISTANT' && message.content.trim()) {
      ordered.push(message, ...mergeFoundSources(found))
      found = []
    } else {
      ordered.push(...mergeFoundSources(found), message)
      found = []
    }
  }
  return [...ordered, ...mergeFoundSources(found)]
}

function failedMessage(messages: AssistantMessage[]) {
  const [question, reply] = messages.filter((message) => message.role !== 'TOOL').slice(-2)
  if (question?.role !== 'USER' || !question.clientMessageId || reply?.toolResult?.kind !== 'error') return null
  const { code } = reply.toolResult
  return code === 'LIMIT' || code === 'BUSY'
    ? null
    : { replyId: reply.id, text: question.content, clientMessageId: question.clientMessageId }
}

function Thread({ onNavigate }: { onNavigate: () => void }) {
  const dispatch = useAppDispatch()
  const current = useAppSelector((state) => state.assistant.current)
  const currentId = useAppSelector((state) => state.assistant.currentId)
  const status = useAppSelector((state) => state.assistant.currentStatus)
  const currentError = useAppSelector((state) => state.assistant.currentError)
  const sending = useAppSelector((state) => state.assistant.sending)
  const retry = useAppSelector((state) => state.assistant.retry)
  const sendError = useAppSelector((state) => state.assistant.sendError)
  const replyError = useAppSelector((state) => state.assistant.replyError)
  const [text, setText] = useState('')
  const [announcement, setAnnouncement] = useState('')
  const scroller = useRef<HTMLDivElement>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const composerId = useId()
  const counterId = useId()
  const pendingHere = sending && sending.conversationId === currentId ? sending : null
  const messageCount = current?.messages.length ?? 0
  useEffect(() => {
    const element = scroller.current
    if (element) element.scrollTop = element.scrollHeight
  }, [messageCount, pendingHere, sendError])
  const failed = failedMessage(current?.messages ?? [])
  const submit = async (value: string, failedMessageId?: string) => {
    const message = value.trim()
    if (!message || sending || message.length > MAX_MESSAGE) return
    if (!failedMessageId) setText('')
    setAnnouncement('')
    const result = await dispatch(sendAssistantText({ text: message, failedMessageId }))
    if (sendAssistantText.fulfilled.match(result)) {
      const reply = result.payload.conversation.messages.findLast((item) => item.role === 'ASSISTANT')
      setAnnouncement(reply?.content.slice(0, 500) ?? '')
    } else if (!failedMessageId && sendAssistantText.rejected.match(result) && !result.meta.condition) {
      setText((previous) => previous || message)
    }
    requestAnimationFrame(() => composer.current?.focus())
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    void submit(text)
  }
  const start = (value: string) => {
    setText(value)
    requestAnimationFrame(() => {
      composer.current?.focus()
      composer.current?.setSelectionRange(value.length, value.length)
    })
  }
  const drafts = new Map<string, AssistantDraft>((current?.drafts ?? []).map((draft) => [draft.id, draft]))
  const tooLong = text.length > MAX_MESSAGE
  return (
    <>
      <div
        ref={scroller}
        className="relative min-h-0 flex-1 overflow-y-auto px-4 py-4 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        role="region"
        aria-label={current?.title ? `Messages: ${current.title}` : 'Messages'}
        tabIndex={0}
      >
        {status === 'loading' && !current && <p className="m-0 text-small text-muted-foreground">Loading…</p>}
        {status === 'error' && (
          <Notice
            tone="danger"
            role="alert"
            action={
              currentId && currentError !== 'This conversation no longer exists.' && (
                <Button variant="link" onClick={() => void dispatch(openAssistantConversation(currentId))}>Try again</Button>
              )
            }
          >
            {currentError}
          </Notice>
        )}
        {!messageCount && !pendingHere && status !== 'loading' && status !== 'error' && (
          <div className="grid gap-4 pt-8">
            <h3 className="m-0 text-center text-h1">How can I help?</h3>
            <div className="grid gap-2">
              {starters.map(({ icon: Icon, label, text: value }) => (
                <button
                  key={label}
                  type="button"
                  className="flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border border-border bg-surface-2 px-3.5 text-left text-small text-foreground outline-none hover:border-primary focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => start(value)}
                >
                  <Icon className="size-4 shrink-0 text-primary" aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
        <ul className="m-0 grid list-none gap-4 p-0">
          {inReadingOrder(current?.messages ?? []).map((message) =>
            pendingHere?.again && message.id === failed?.replyId ? null : (
              <MessageItem key={message.id} message={message} drafts={drafts} onNavigate={onNavigate} />
            ),
          )}
          {failed && !pendingHere && !sendError && (
            <li className="pl-6.5">
              <Button variant="secondary" size="sm" disabled={!!sending} onClick={() => void submit(failed.text, failed.clientMessageId)}>
                <RotateCw aria-hidden="true" />
                Try again
              </Button>
            </li>
          )}
          {pendingHere && (
            <>
              {!pendingHere.again && <PersonMessage>{pendingHere.text}</PersonMessage>}
              <li className="flex items-center gap-2.5 text-small text-muted-foreground">
                <LoaderCircle className="size-4 animate-spin text-primary" aria-hidden="true" />
                The assistant is answering…
              </li>
            </>
          )}
        </ul>
        {replyError?.code === 'WAIT' && replyError.retryAfter !== undefined && replyError.retryAfter > 0 && !pendingHere && (
          <p className="m-0 mt-3 text-caption text-muted-foreground">
            Try again in {replyError.retryAfter} second{replyError.retryAfter === 1 ? '' : 's'}.
          </p>
        )}
        {replyError?.code === 'LIMIT' && replyError.retryAfter !== undefined && replyError.retryAfter > 0 && !pendingHere && (
          <p className="m-0 mt-3 text-caption text-muted-foreground">
            You can try again in about {Math.max(1, Math.ceil(replyError.retryAfter / 60))} minute
            {Math.ceil(replyError.retryAfter / 60) > 1 ? 's' : ''}.
          </p>
        )}
        {sendError && !pendingHere && (
          <Notice
            tone="danger"
            role="alert"
            className="mt-4"
            action={
              retry && retry.conversationId === currentId && (
                <Button variant="link" onClick={() => void submit(retry.text, retry.again ? retry.clientMessageId : undefined)}>Try again</Button>
              )
            }
          >
            {sendError}
          </Notice>
        )}
      </div>
      <p className="sr-only" role="status">
        {pendingHere ? 'The assistant is answering…' : announcement}
      </p>
      <form
        className="grid flex-none gap-1.5 border-t border-border px-4 pt-3 pb-4"
        onSubmit={(event) => {
          event.preventDefault()
          void submit(text)
        }}
      >
        <label htmlFor={composerId} className="sr-only">
          Message the assistant
        </label>
        <div className="flex items-end gap-2">
          <textarea
            ref={composer}
            id={composerId}
            data-assistant-composer=""
            value={text}
            rows={2}
            maxLength={MAX_MESSAGE}
            disabled={!!sending}
            placeholder="Ask the assistant…"
            aria-describedby={counterId}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onKeyDown}
            className="max-h-40 min-h-[60px] flex-1 resize-none rounded-lg border border-input bg-surface-2 px-3 py-2 text-body text-foreground outline-none placeholder:text-placeholder focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-50"
          />
          <Button type="submit" size="icon" className="size-11" aria-label="Send message" title="Send" disabled={!!sending || !text.trim() || tooLong}>
            <SendHorizontal aria-hidden="true" />
          </Button>
        </div>
        <p id={counterId} className="m-0 flex justify-between gap-2 text-caption text-muted-foreground">
          <span className="max-sm:hidden">Enter to send, Shift+Enter for a new line.</span>
          {text.length > MAX_MESSAGE - 300 && <span className="ml-auto tabular-nums">{text.length} of {MAX_MESSAGE}</span>}
        </p>
      </form>
    </>
  )
}

function PersonMessage({ children }: { children: ReactNode }) {
  return (
    <li className="flex justify-end">
      <p className="m-0 max-w-[85%] rounded-xl bg-primary-soft px-3.5 py-2.5 text-body break-words whitespace-pre-wrap text-foreground">
        <span className="sr-only">You: </span>
        {children}
      </p>
    </li>
  )
}

function MessageItem({
  message,
  drafts,
  onNavigate,
}: {
  message: AssistantMessage
  drafts: Map<string, AssistantDraft>
  onNavigate: () => void
}) {
  if (message.role === 'USER') return <PersonMessage>{message.content}</PersonMessage>
  if (message.role === 'ASSISTANT') {
    if (!message.content.trim()) return null
    const failed = message.toolResult?.kind === 'error'
    return (
      <li className="flex items-start gap-2.5">
        <Sparkles className={cn('mt-0.5 size-4 shrink-0', failed ? 'text-muted-foreground' : 'text-primary')} aria-hidden="true" />
        <div className="grid min-w-0 flex-1 gap-1">
          <p className={cn('m-0 min-w-0 text-body break-words whitespace-pre-wrap', failed ? 'text-muted-foreground' : 'text-foreground')}>
            <span className="sr-only">Assistant: </span>
            {message.content}
          </p>
          {message.canRate && <AnswerFeedback message={message} />}
        </div>
      </li>
    )
  }
  const result = message.toolResult
  if (!result || typeof result !== 'object') return null
  switch (result.kind) {
    case 'articles': {
      const articles = Array.isArray(result.articles) ? result.articles.filter((item) => isRecordId(item?.id)) : []
      const documents = Array.isArray(result.documents) ? result.documents.filter((item) => isRecordId(item?.id)) : []
      if (!articles.length && !documents.length) return <ToolNote>No matching help articles found</ToolNote>
      return (
        <>
          {articles.length > 0 && (
            <FoundList label="Help articles">
              {articles.map((article) => (
                <FoundRow key={article.id} to={`/help/${article.id}`} onNavigate={onNavigate} icon={<BookOpen className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}>
                  {String(article.title ?? `Article ${article.id}`)}
                </FoundRow>
              ))}
            </FoundList>
          )}
          {documents.length > 0 && (
            <FoundList label="Company documents">
              {documents.map((document) => (
                <li key={document.id} className="flex min-h-11 items-center gap-2.5 bg-surface-2 px-3 py-2 text-small">
                  <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="grid min-w-0 flex-1">
                    <span className="font-medium [overflow-wrap:anywhere]">{String(document.title ?? 'Company document')}</span>
                    <span className="text-caption text-muted-foreground">Company document</span>
                  </span>
                </li>
              ))}
            </FoundList>
          )}
        </>
      )
    }
    case 'tickets': {
      const tickets = Array.isArray(result.tickets) ? result.tickets.filter((item) => isRecordId(item?.id)) : []
      if (!tickets.length) return <ToolNote>No requests found</ToolNote>
      return (
        <FoundList label="Requests">
          {tickets.map((ticket) => <TicketRow key={ticket.id} ticket={ticket} onNavigate={onNavigate} />)}
        </FoundList>
      )
    }
    case 'ticket':
      if (!result.ticket || !isRecordId(result.ticket.id)) return <ToolNote>Request not found</ToolNote>
      return (
        <FoundList label="Request">
          <TicketRow ticket={result.ticket} onNavigate={onNavigate} />
        </FoundList>
      )
    case 'chats':
      return <FoundChats ids={Array.isArray(result.chatIds) ? result.chatIds : []} />
    case 'draft': {
      const draft = drafts.get(result.draftId)
      if (!draft) return null
      return (
        <li className="min-w-0">
          {draft.kind === 'REPLY' ? (
            <AssistantReplyCard draft={draft} onNavigate={onNavigate} />
          ) : (
            <AssistantDraftCard draft={draft} onNavigate={onNavigate} />
          )}
        </li>
      )
    }
    case 'created': {
      const ticket = result.ticket
      if (!ticket || !isRecordId(ticket.id) || [...drafts.values()].some((draft) => draft.ticketId === ticket.id)) return null
      return (
        <FoundList label="Request created">
          <FoundRow to={`/tickets/${ticket.id}`} onNavigate={onNavigate}>#{ticket.id} {String(ticket.title ?? '')}</FoundRow>
        </FoundList>
      )
    }
    default:
      return null
  }
}

function AnswerFeedback({ message }: { message: AssistantMessage }) {
  const dispatch = useAppDispatch()
  return (
    <AiFeedbackButtons
      label="Rate this answer"
      value={message.feedback}
      save={(vote) => rateAssistantAnswer(message.id, vote)}
      onSaved={(feedback) => dispatch(answerRated({ messageId: message.id, feedback }))}
    />
  )
}

function ToolNote({ children }: { children: string }) {
  return <li className="pl-6.5 text-caption text-muted-foreground">{children}</li>
}

function FoundList({ label, children }: { label: string; children: ReactNode }) {
  return (
    <li className="min-w-0 pl-6.5">
      <ul aria-label={label} className="m-0 grid list-none divide-y divide-border overflow-hidden rounded-lg border border-border p-0">{children}</ul>
    </li>
  )
}

function FoundChats({ ids }: { ids: string[] }) {
  const dispatch = useAppDispatch()
  const conversations = useAppSelector((state) => state.assistant.conversations)
  const sending = useAppSelector((state) => !!state.assistant.sending)
  const found = ids.flatMap((id) => conversations.find((item) => item.id === id) ?? [])
  if (!found.length) return ids.length ? null : <ToolNote>No older conversations found</ToolNote>
  return (
    <FoundList label="Older conversations">
      {found.map((item) => (
        <li key={item.id}>
          <button
            type="button"
            disabled={sending}
            onClick={() => void dispatch(openAssistantConversation(item.id))}
            className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 border-0 bg-surface-2 px-3 py-2 text-left text-small text-foreground outline-none hover:bg-surface-3 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-not-allowed"
          >
            <MessageSquare className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="grid min-w-0 flex-1">
              <span className="font-medium [overflow-wrap:anywhere]">{conversationTitle(item)}</span>
              <span className="text-caption text-muted-foreground">{formatDate(item.lastMessageAt)}</span>
            </span>
            <ChevronRight className="size-4 shrink-0 text-placeholder" aria-hidden="true" />
          </button>
        </li>
      ))}
    </FoundList>
  )
}

function FoundRow({ to, icon, badge, onNavigate, children }: { to: string; icon?: ReactNode; badge?: ReactNode; onNavigate: () => void; children: ReactNode }) {
  return (
    <li>
      <Link
        to={to}
        onClick={onNavigate}
        className="flex min-h-11 items-center gap-2.5 bg-surface-2 px-3 py-2 text-small text-foreground no-underline outline-none hover:bg-surface-3 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        {icon}
        <span className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">{children}</span>
        {badge}
        <ChevronRight className="size-4 shrink-0 text-placeholder" aria-hidden="true" />
      </Link>
    </li>
  )
}

const isStatus = (value: unknown): value is TicketStatus => ticketStatuses.includes(value as TicketStatus)

function TicketRow({ ticket, onNavigate }: { ticket: AssistantShownTicket; onNavigate: () => void }) {
  return (
    <FoundRow to={`/tickets/${ticket.id}`} onNavigate={onNavigate} badge={isStatus(ticket.status) && <StatusBadge status={ticket.status} requester={ticket.own !== false} />}>
      #{ticket.id} {String(ticket.title ?? '')}
    </FoundRow>
  )
}
