import type { TicketDetail } from '@/types/tickets'
import { formatDate } from '@/types/ticketPresentation'
import { AnswerList } from './CategoryQuestions'

/** The ticket's answers to its category form, plus earlier answer sets. */
export function TicketAnswers({ ticket }: { ticket: TicketDetail }) {
  const history = ticket.formHistory ?? []
  if (!ticket.form && !history.length) return null
  return (
    <div className="ticket-answers">
      {ticket.form && (
        <>
          <h3>About this {ticket.form.category.name}</h3>
          <AnswerList fields={ticket.form.fields} answers={ticket.form.answers} />
        </>
      )}
      {history.length > 0 && (
        <details className="optional-fields">
          <summary>
            Earlier answers ({history.length})
          </summary>
          {history.map((item) => (
            <div key={item.id} className="answer-history">
              <p className="small muted">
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
