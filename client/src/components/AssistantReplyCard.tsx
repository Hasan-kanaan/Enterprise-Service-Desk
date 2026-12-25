import { useId, useRef, useState } from 'react'
import { CircleCheck, LoaderCircle } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Notice } from './patterns/Notice'
import { useAppDispatch } from '@/hooks/storeHooks'
import { OWN_REQUESTS_CHANGED } from '@/lib/own-requests'
import { getApiErrorMessage } from '@/services/api'
import { discardAssistantDraft, sendAssistantReply } from '@/services/assistant.service'
import { refreshAssistantConversation } from '@/store/assistantSlice'
import type { AssistantReplyDraft } from '@/types/assistant'

const REPLY_MAX = 4000

export function AssistantReplyCard({ draft, onNavigate }: { draft: AssistantReplyDraft; onNavigate: () => void }) {
  const dispatch = useAppDispatch()
  const titleId = useId()
  const textId = useId()
  const { ticketId, title } = draft.payload
  const [text, setText] = useState(draft.payload.text)
  const [busy, setBusy] = useState<'send' | 'discard' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const sending = useRef(false)

  if (sent || draft.status === 'SENT')
    return (
      <section aria-labelledby={titleId} className="grid gap-2.5 rounded-lg border border-success/40 bg-success-soft p-3.5">
        <h3 id={titleId} className="m-0 flex items-center gap-2 text-label">
          <CircleCheck className="size-4 shrink-0 text-success" aria-hidden="true" />
          Reply sent on request #{ticketId}
        </h3>
        <p className="m-0 text-small whitespace-pre-wrap [overflow-wrap:anywhere]">{sent ? text.trim() : draft.payload.text}</p>
        <Button asChild variant="secondary" size="sm" className="justify-self-start">
          <Link to={`/tickets/${ticketId}`} onClick={onNavigate}>Open request #{ticketId}</Link>
        </Button>
      </section>
    )
  if (draft.status === 'DISCARDED')
    return (
      <section aria-labelledby={titleId} className="grid gap-0.5 rounded-lg border border-border bg-surface-2 p-3.5">
        <h3 id={titleId} className="m-0 text-label">Reply discarded</h3>
        <p className="m-0 text-small text-muted-foreground [overflow-wrap:anywhere]">#{ticketId} {title}</p>
      </section>
    )

  const send = async () => {
    if (sending.current || busy || !text.trim()) return
    sending.current = true
    setBusy('send')
    setError(null)
    try {
      await sendAssistantReply(draft.id, text.trim())
      setSent(true)
      window.dispatchEvent(new Event(OWN_REQUESTS_CHANGED))
      void dispatch(refreshAssistantConversation())
    } catch (caught) {
      setError(getApiErrorMessage(caught, 'Could not send the reply. Try again.'))
    } finally {
      sending.current = false
      setBusy(null)
    }
  }
  const discard = async () => {
    setBusy('discard')
    setError(null)
    try {
      await discardAssistantDraft(draft.id)
      await dispatch(refreshAssistantConversation())
    } catch (caught) {
      setError(getApiErrorMessage(caught, 'Could not discard the reply. Try again.'))
    } finally {
      setBusy(null)
    }
  }

  return (
    <section aria-labelledby={titleId} className="grid gap-4 rounded-lg border border-primary/50 bg-card p-3.5">
      <div className="grid gap-0.5">
        <h3 id={titleId} className="m-0 text-label [overflow-wrap:anywhere]">Reply on #{ticketId} {title}</h3>
        <p className="m-0 text-caption text-muted-foreground">Nothing is sent until you press Send reply.</p>
      </div>
      <label className="grid gap-1.5 text-label" htmlFor={textId}>
        Your reply
        <textarea
          id={textId}
          value={text}
          maxLength={REPLY_MAX}
          rows={4}
          disabled={!!busy}
          aria-invalid={!text.trim()}
          onChange={(event) => setText(event.target.value)}
          className="min-h-24 w-full resize-y rounded-md border border-input bg-surface-2 px-3 py-2 text-body font-normal text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 disabled:opacity-60 aria-invalid:border-danger"
        />
      </label>
      {error && <Notice tone="danger" role="alert">{error}</Notice>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="secondary" disabled={!!busy} onClick={() => void discard()}>
          {busy === 'discard' ? 'Discarding…' : 'Discard'}
        </Button>
        <Button type="button" disabled={!!busy || !text.trim()} onClick={() => void send()}>
          {busy === 'send' && <LoaderCircle className="animate-spin" aria-hidden="true" />}
          {busy === 'send' ? 'Sending…' : 'Send reply'}
        </Button>
      </div>
    </section>
  )
}
