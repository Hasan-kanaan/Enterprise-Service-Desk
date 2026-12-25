import { useCallback, useState } from 'react'
import { OperationDialog } from '@/components/OperationDialog'
import { OptionalTag } from '@/components/patterns/OptionalTag'
import { ReasonField } from '@/components/patterns/ReasonField'
import { ErrorState } from '@/components/TicketUI'
import { useAppSelector } from '@/hooks/storeHooks'
import { useResource } from '@/hooks/useResource'
import {
  askForArticle,
  callArticleNotUseful,
  chooseArticleWriter,
  getArticleWriters,
  type ArticleRequest,
  type ArticleWriter,
} from '@/services/articleRequests.service'

type Closing = { onClose: () => void; onDone: (person: string) => void; onReload: () => void }
const NOT_USEFUL_MIN = 10
const suggestions = { RESOLVED_IT: 'resolved the ticket', HAS_THE_TICKET: 'has the ticket' }

function WriterSelect({
  writers,
  value,
  onChange,
}: {
  writers: ReturnType<typeof useResource<ArticleWriter[]>>
  value: number | null
  onChange: (id: number | null) => void
}) {
  const me = useAppSelector((state) => state.auth.user?.id)
  if (writers.error) return <ErrorState error={writers.error} onRetry={writers.reload} resourceName="people" />
  return (
    <label className="field">
      Who writes it?
      <select aria-label="Who writes it" required value={value ?? ''} onChange={(event) => onChange(Number(event.target.value) || null)}>
        <option value="">{writers.data ? 'Choose a person' : 'Loading people…'}</option>
        {writers.data?.map((person) => (
          <option key={person.id} value={person.id}>
            {person.id === me ? `${person.displayName} (you)` : person.displayName}
            {person.suggested ? ` · ${suggestions[person.suggested]}` : ''}
          </option>
        ))}
      </select>
    </label>
  )
}

export function AskForArticleDialog({ ticketId, title, ...closing }: { ticketId: number; title: string } & Closing) {
  const writers = useResource(useCallback((signal: AbortSignal) => getArticleWriters(ticketId, signal), [ticketId]))
  const [chosen, setChosen] = useState<number | null>()
  const [note, setNote] = useState('')
  const writer = chosen === undefined ? (writers.data?.find(({ suggested }) => suggested)?.id ?? null) : chosen
  return (
    <OperationDialog
      title="Ask for an article"
      description={`#${ticketId} · ${title}`}
      submitLabel="Ask"
      busyLabel="Asking…"
      valid={writer !== null}
      missing="Choose a person."
      onClose={closing.onClose}
      onReload={closing.onReload}
      onDone={() => closing.onDone(writers.data?.find(({ id }) => id === writer)?.displayName ?? 'They')}
      submit={() => askForArticle({ ticketId, writerId: writer!, ...(note.trim() ? { note: note.trim() } : {}) })}
    >
      <WriterSelect writers={writers} value={writer} onChange={setChosen} />
      <ReasonField
        label={<span>Note<OptionalTag /></span>}
        ariaLabel="Note for the writer"
        hint="Support staff can read this."
        rows={3}
        maxLength={1000}
        value={note}
        onChange={setNote}
      />
    </OperationDialog>
  )
}

export function ChooseWriterDialog({ request, action, ...closing }: { request: ArticleRequest; action: 'assign' | 'pass-on' } & Closing) {
  const me = useAppSelector((state) => state.auth.user?.id)
  const load = useCallback(
    async (signal: AbortSignal) => {
      const people = await getArticleWriters(request.ticketId, signal)
      return action === 'assign' ? people : people.filter(({ id }) => id !== me)
    },
    [request.ticketId, action, me],
  )
  const writers = useResource(load)
  const [writer, setWriter] = useState<number | null>(null)
  const passing = action === 'pass-on'
  return (
    <OperationDialog
      title={passing ? 'Pass it on' : 'Choose who writes it'}
      description={`#${request.ticketId} · ${request.ticketTitle}`}
      submitLabel={passing ? 'Pass it on' : 'Ask'}
      busyLabel={passing ? 'Passing on…' : 'Asking…'}
      valid={writer !== null}
      missing="Choose a person."
      recordName="article"
      onClose={closing.onClose}
      onReload={closing.onReload}
      onDone={() => closing.onDone(writers.data?.find(({ id }) => id === writer)?.displayName ?? 'They')}
      submit={() => chooseArticleWriter(request.id, action, writer!)}
    >
      <WriterSelect writers={writers} value={writer} onChange={setWriter} />
      {passing && <p className="m-0 text-small text-muted-foreground">They’re told, and your saved draft goes with it.</p>}
    </OperationDialog>
  )
}

export function NotUsefulDialog({ request, ...closing }: { request: ArticleRequest } & Closing) {
  const [reason, setReason] = useState('')
  const asker = request.requestedBy?.displayName
  return (
    <OperationDialog
      title="Not useful"
      description={`#${request.ticketId} · ${request.ticketTitle}`}
      submitLabel="Send"
      busyLabel="Sending…"
      valid={reason.trim().length >= NOT_USEFUL_MIN}
      missing={`Write at least ${NOT_USEFUL_MIN} characters.`}
      recordName="article"
      onClose={closing.onClose}
      onReload={closing.onReload}
      onDone={() => closing.onDone(asker ?? '')}
      submit={() => callArticleNotUseful(request.id, reason.trim())}
    >
      <ReasonField
        label="Why is an article not useful here?"
        ariaLabel="Why it is not useful"
        rows={3}
        maxLength={2000}
        value={reason}
        onChange={setReason}
        hint={asker ? `${asker} is told.` : 'Support staff can read this.'}
      />
    </OperationDialog>
  )
}
