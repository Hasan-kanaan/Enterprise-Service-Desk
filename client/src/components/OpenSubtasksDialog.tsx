import type { OpenSubtask } from '@/types/operations'
import { OperationDialog } from './OperationDialog'

export function OpenSubtasksDialog({
  open,
  action,
  effect,
  submit,
  onBack,
  onDone,
  onReload,
}: {
  open: OpenSubtask[]
  action: 'Resolve' | 'Merge'
  effect: string
  submit: () => Promise<unknown>
  onBack: () => void
  onDone: () => void
  onReload?: () => void
}) {
  const teams = [...new Set(open.map((item) => item.team?.name))]
  const [team] = teams
  const lead = teams.length === 1 && team
    ? `${team} isn’t finished yet:`
    : open.length === 1
      ? 'This subtask isn’t finished yet:'
      : 'These subtasks aren’t finished yet:'
  return (
    <OperationDialog
      size="confirm"
      title={`${action} anyway?`}
      submitLabel={`${action} anyway`}
      busyLabel={action === 'Resolve' ? 'Resolving…' : 'Merging…'}
      cancelLabel="Go back"
      onClose={onBack}
      onDone={onDone}
      onReload={onReload}
      submit={submit}
    >
      <div className="open-subtasks grid gap-3 text-body text-muted-foreground">
        <p className="m-0">{lead}</p>
        <ul className="m-0 grid list-none gap-2 p-0">
          {open.map((item) => (
            <li key={item.id} className="grid gap-0.5 rounded-md bg-surface-2 px-3 py-2 [overflow-wrap:anywhere]">
              <span className="text-label text-foreground">{item.title}</span>
              <span className="text-caption">{item.team?.name ?? 'No team'} · {item.agent?.displayName ?? 'Nobody yet'}</span>
            </li>
          ))}
        </ul>
        <p className="m-0">{effect}</p>
      </div>
    </OperationDialog>
  )
}
