import { useCallback, useState } from 'react'
import { Link } from 'react-router-dom'
import { Link2, Merge, X } from 'lucide-react'
import { toast } from 'sonner'
import { useResource } from '@/hooks/useResource'
import { getApiErrorMessage } from '@/services/api'
import {
  createTicketLink,
  getTicketLinks,
  removeTicketLink,
  type LinkKind,
  type TicketLink,
} from '@/services/ticketLinks.service'
import { StatusBadge } from './TicketUI'
import { MergeDialog } from './MergeDialog'
import { OperationDialog } from './OperationDialog'
import { Disclosure } from './patterns/DetailCard'
import { Notice } from './patterns/Notice'
import { RadioCards } from './patterns/RadioCards'
import { useConfirm } from '@/components/ConfirmDialog'
import { Button } from '@/components/ui/button'

const kindLabels: Record<TicketLink['kind'], string> = {
  RELATED: 'Related to',
  CAUSED_BY: 'Affected by incident',
  CAUSES: 'Affects',
}
const choices: { kind: LinkKind; label: string; hint: string }[] = [
  { kind: 'RELATED', label: 'Related to', hint: 'A reference between the two tickets, nothing else.' },
  {
    kind: 'CAUSED_BY',
    label: 'Affected by incident',
    hint: 'The other ticket is the main incident; resolving it can resolve this one.',
  },
  {
    kind: 'CAUSES',
    label: 'Incident affecting',
    hint: 'This ticket is the main incident; resolving it can resolve the other one.',
  },
]

export function TicketLinksPanel({
  ticketId,
  liveKey,
  canMerge,
  onChanged,
}: {
  ticketId: number
  liveKey?: number
  canMerge: boolean
  onChanged: () => void
}) {
  const resource = useResource(
    useCallback((signal: AbortSignal) => getTicketLinks(ticketId, signal), [ticketId]),
    0,
    liveKey,
  )
  const [adding, setAdding] = useState(false)
  const [merging, setMerging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [confirm, confirmDialog] = useConfirm()
  const data = resource.data
  if (!data) return null
  if (!data.links.length && !data.canLink) return null
  const remove = async (link: TicketLink) => {
    if (
      !(await confirm({
        title: `Remove the link to #${link.ticket.id}?`,
        body: 'Both tickets stay as they are.',
        confirmLabel: 'Remove link',
        destructive: true,
      }))
    )
      return
    setBusy(true)
    try {
      await removeTicketLink(ticketId, link.id)
      toast.success('Link removed')
      resource.reload()
      onChanged()
    } catch (failure) {
      toast.error(getApiErrorMessage(failure, 'Could not remove the link.'))
    } finally {
      setBusy(false)
    }
  }
  const incident = data.incident
  const major = !!incident && incident.affected > 0
  return (
    <Disclosure title="Linked tickets" count={data.links.length} label="Linked tickets" open={major} className="ticket-links" tight>
      {confirmDialog}
      {major && (
        <Notice tone="danger" role="status" title="Major incident">
          Affects {incident.affected} ticket{incident.affected === 1 ? '' : 's'}
          {incident.resolvable > 0 && `, ${incident.resolvable} still open`}. When you resolve it, you can resolve them too.
        </Notice>
      )}
      {data.links.length > 0 ? (
        <ul className="link-list m-0 grid list-none gap-3 p-0">
          {data.links.map((link) => (
            <li key={link.id} className="flex min-w-0 items-start gap-2">
              <span className="grid min-w-0 flex-1 justify-items-start gap-1 text-small [overflow-wrap:anywhere]">
                <span className="text-caption text-muted-foreground">{kindLabels[link.kind]}</span>
                {link.ticket.title !== undefined ? (
                  <Link className="font-medium text-primary no-underline hover:underline" to={`/work/tickets/${link.ticket.id}`}>
                    #{link.ticket.id} {link.ticket.title}
                  </Link>
                ) : (
                  <span title="Not in your support work">#{link.ticket.id}</span>
                )}
                {link.ticket.status && <StatusBadge status={link.ticket.status} />}
              </span>
              {link.canRemove && (
                <Button
                  variant="ghost"
                  size="icon-touch"
                  className="-mr-2.5"
                  aria-label={`Remove link to #${link.ticket.id}`}
                  disabled={busy}
                  onClick={() => void remove(link)}
                >
                  <X aria-hidden="true" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="m-0 text-small text-muted-foreground">No linked tickets.</p>
      )}
      {data.canLink && (
        <div className="flex flex-wrap gap-2 max-sm:[&>*]:min-h-11">
          <Button variant="secondary" size="sm" type="button" onClick={() => setAdding(true)}>
            <Link2 aria-hidden="true" /> Link a ticket
          </Button>
          {canMerge && (
            <Button variant="secondary" size="sm" type="button" onClick={() => setMerging(true)}>
              <Merge aria-hidden="true" /> Merge
            </Button>
          )}
        </div>
      )}
      {merging && (
        <MergeDialog
          ticketId={ticketId}
          onClose={() => setMerging(false)}
          onDone={(mainId) => {
            toast.success(`Merged into #${mainId}`)
            setMerging(false)
            onChanged()
          }}
        />
      )}
      {adding && (
        <LinkDialog
          ticketId={ticketId}
          onClose={() => setAdding(false)}
          onDone={() => {
            toast.success('Tickets linked')
            setAdding(false)
            resource.reload()
            onChanged()
          }}
        />
      )}
    </Disclosure>
  )
}

function LinkDialog({ ticketId, onClose, onDone }: { ticketId: number; onClose: () => void; onDone: () => void }) {
  const [kind, setKind] = useState<LinkKind>('RELATED')
  const [other, setOther] = useState('')
  const number = Number(other.replace(/^#/, '').trim())
  const valid = Number.isInteger(number) && number > 0 && number !== ticketId
  return (
    <OperationDialog
      title="Link a ticket"
      description={`From ticket #${ticketId}`}
      submitLabel="Link ticket"
      busyLabel="Linking…"
      valid={valid}
      missing={number === ticketId ? 'That is this ticket.' : 'Enter a ticket number.'}
      reloadOnConflict={false}
      onClose={onClose}
      onDone={onDone}
      submit={() => createTicketLink(ticketId, kind, number)}
    >
      <RadioCards
        legend="How are they linked?"
        value={kind}
        onChange={setKind}
        options={choices.map((choice) => ({ value: choice.kind, label: choice.label, description: choice.hint }))}
      />
      <label className="field">
        Ticket number
        <input
          aria-label="Linked ticket number"
          className="!w-[140px]"
          inputMode="numeric"
          placeholder="1042"
          value={other}
          onChange={(event) => setOther(event.target.value)}
        />
      </label>
    </OperationDialog>
  )
}
