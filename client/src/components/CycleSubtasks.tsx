import api from '@/services/api'
import { useOlderPages, uniqueById } from '@/hooks/useOlderPages'
import type { TakeSubtaskState } from '@/hooks/useTake'
import type { SupportCycle, Subtask } from '@/types/operations'
import { SubtaskTable } from './SubtaskUI'
import { ErrorState } from './TicketUI'
import { Button } from '@/components/ui/button'

type Page = { items: Subtask[]; hasMore: boolean; nextCursor: string | null }
export function CycleSubtasks({
  ticketId,
  cycle,
  taking,
}: {
  ticketId: number
  cycle: SupportCycle
  taking?: TakeSubtaskState
}) {
  const pages = useOlderPages(cycle, (current, older) => ({
    ...current,
    subtasks: uniqueById([
      ...(current.subtasks ?? []),
      ...(older.subtasks ?? []),
    ]),
    subtasksHasMore: older.subtasksHasMore,
    subtasksNextCursor: older.subtasksNextCursor,
  }))
  const data = pages.data ?? cycle
  const loadOlder = () =>
    pages.load(async () => {
      const page = (
        await api.get<Page>(
          `/tickets/${ticketId}/history/${cycle.id}/subtasks`,
          { params: { cursor: data.subtasksNextCursor } },
        )
      ).data
      return {
        ...cycle,
        subtasks: page.items,
        subtasksHasMore: page.hasMore,
        subtasksNextCursor: page.nextCursor,
      }
    })
  return (
    <>
      {!!data.subtasks?.length && (
        <SubtaskTable
          subtasks={data.subtasks}
          frozen={!cycle.isCurrent || cycle.isEnded}
          taking={taking}
        />
      )}
      {data.subtasksHasMore && (
        <>
          <Button variant="secondary" size="sm" className="m-4"
            disabled={pages.loading}
            onClick={() => void loadOlder()}
          >
            {pages.loading ? 'Loading subtasks...' : 'Load older subtasks'}
          </Button>
        </>
      )}
      {!!pages.error && (
        <ErrorState error={pages.error} onRetry={() => void loadOlder()} />
      )}
    </>
  )
}
