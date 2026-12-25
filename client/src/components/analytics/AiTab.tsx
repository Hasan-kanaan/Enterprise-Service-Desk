import { MissingArticles } from '@/components/MissingArticles'
import { Notice } from '@/components/patterns/Notice'
import { StatCard } from '@/components/patterns/StatCard'
import { reasonCounts, share } from '@/lib/analytics-tables'
import type { AiAnalyticsResponse, AiVotes } from '@/types/analytics'
import { AnalyticsCard, BarList } from './AnalyticsParts'

const number = (value: number) => value.toLocaleString()

export function AiTab({ data, days }: { data: AiAnalyticsResponse; days: string }) {
  const { assistant, suggestions, chatsKeptDays, range } = data
  return (
    <>
      {chatsKeptDays < range.days && (
        <Notice>
          Assistant chats and all votes are deleted after {chatsKeptDays} days, so their numbers cover the last {chatsKeptDays} days only.
        </Notice>
      )}
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <section aria-labelledby="ai-assistant" className="grid min-w-0 gap-3">
          <h2 id="ai-assistant" className="m-0 text-h2">Assistant answers</h2>
          <div className="grid grid-cols-2 gap-3">
            <VotesCard votes={assistant} />
            <StatCard
              label="Answers given"
              value={number(assistant.answers)}
              note={assistant.searched ? `${number(assistant.unmatched)} searched and found nothing` : 'None used the search'}
            />
          </div>
          <ReasonsCard title="Why answers weren’t helpful" votes={assistant} />
        </section>
        <section aria-labelledby="ai-suggestions" className="grid min-w-0 gap-3">
          <h2 id="ai-suggestions" className="m-0 text-h2">Suggested solutions</h2>
          <div className="grid grid-cols-2 gap-3">
            <VotesCard votes={suggestions} />
            <StatCard label="Solutions given" value={number(suggestions.given)} note={`${number(suggestions.unsourced)} without any source`} />
          </div>
          <ReasonsCard title="Why solutions weren’t helpful" votes={suggestions} />
        </section>
      </div>
      <AnalyticsCard title="Unanswered questions" description="What the AI couldn’t answer in this period.">
        <MissingArticles days={days} />
      </AnalyticsCard>
    </>
  )
}

function VotesCard({ votes: { helpful, notHelpful } }: { votes: AiVotes }) {
  const total = helpful + notHelpful
  return (
    <StatCard
      label="Found helpful"
      value={share(helpful, total)}
      note={total ? `${number(helpful)} of ${number(total)} ${total === 1 ? 'vote' : 'votes'}` : 'No votes in this period'}
    />
  )
}

function ReasonsCard({ title, votes }: { title: string; votes: AiVotes }) {
  return (
    <AnalyticsCard title={title}>
      {votes.notHelpful ? (
        <BarList rows={reasonCounts(votes)} />
      ) : (
        <p className="m-0 px-6 py-4 text-small text-muted-foreground max-sm:px-4">No thumbs down in this period.</p>
      )}
    </AnalyticsCard>
  )
}
