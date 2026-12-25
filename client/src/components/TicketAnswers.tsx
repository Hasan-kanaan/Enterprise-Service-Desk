import type { TicketDetail } from '@/types/tickets'
import { formatDate } from '@/types/ticketPresentation'
import { AnswerList } from './CategoryQuestions'

/** The ticket's answers to its category form, plus earlier answer sets. */
export function TicketAnswers({ ticket }: { ticket: TicketDetail }) {
  const history = ticket.formHistory ?? []
  if (!ticket.form && !history.length) return null
  return (
    <div className="ticket-answers grid gap-3 border-t border-border pt-4">
      {ticket.form && (
        <>
          <h3 className="m-0 text-label">About this {ticket.form.category.name}</h3>
          <AnswerList fields={ticket.form.fields} answers={ticket.form.answers} />
        </>
      )}
      {history.length > 0 && (
        <details>
          <summary className="cursor-pointer text-small text-primary">
            Earlier answers ({history.length})
          </summary>
          {history.map((item) => (
            <div key={item.id} className="mt-3 grid gap-2 border-t border-border pt-3">
              <p className="m-0 text-caption text-muted-foreground">
                {item.category.name} form, version {item.version} · answered{' '}
                {formatDate(item.submittedAt, true)}, replaced{' '}
                {formatDate(item.supersededAt!, true)}
              </p>
              <AnswerList fields={item.fields} answers={item.answers} />
            </div>
          ))}
        </details>
      )}
    </div>
  )
}
