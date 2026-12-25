import { useCallback, useState } from 'react'
import { AdminDialog } from './AdminDialog'
import { Notice } from './patterns/Notice'
import {
  manageableRoles,
  roleLabel,
  type Account,
  type Reference,
} from '@/types/administration'
import type { UserRole } from '@/types/auth'
import { changeAccountRole, getRoleImpact } from '@/services/users.service'
import { useResource } from '@/hooks/useResource'

const LEAVING: Partial<Record<UserRole, { title: string; effects: string[] }>> = {
  AGENT: {
    title: 'Leaving the agent role',
    effects: [
      'Their open tickets go back to New and stay with their team. Their subtasks lose their agent.',
      'They leave their teams.',
    ],
  },
  MANAGER: {
    title: 'Leaving the manager role',
    effects: [
      'They stop managing their teams. The tickets stay with those teams.',
      'Open tickets they work on go back to New, and their subtasks lose their agent.',
    ],
  },
}

export function ChangeRoleForm({
  account,
  caller,
  onClose,
  onReload,
  onResult,
}: {
  account: Account
  caller: UserRole
  onClose: () => void
  onReload: () => void
  onResult: (teams: Reference[]) => void
}) {
  const [role, setRole] = useState<UserRole | ''>('')
  const choices = manageableRoles(caller).filter((value) => value !== account.role)
  const checksWatching = role === 'EMPLOYEE'
  const impact = useResource(
    useCallback(
      async (signal: AbortSignal) =>
        checksWatching ? getRoleImpact(account.id, 'EMPLOYEE', signal) : null,
      [account.id, checksWatching],
    ),
  )
  const lost = impact.data?.ticketsNoLongerFollowed ?? 0
  const leaving = LEAVING[account.role]
  const effects = [
    ...(leaving?.effects ?? []),
    ...(checksWatching && lost > 0 ? [`They will stop following ${lost} ${lost === 1 ? 'ticket' : 'tickets'}.`] : []),
    ...(checksWatching && !impact.loading && impact.error ? ['Couldn’t check which tickets they will stop following.'] : []),
  ]
  const checking = checksWatching && impact.loading
  return (
    <AdminDialog
      title="Change role"
      description={`${account.displayName} · Now: ${roleLabel(account.role)}`}
      submitLabel="Change role"
      onClose={onClose}
      onReload={onReload}
      onDone={onReload}
      valid={choices.includes(role as UserRole) && !checking}
      missing={checking ? 'Checking what changes…' : 'Choose a role.'}
      submit={async () => {
        const result = await changeAccountRole(account.id, role as UserRole)
        onResult(result.managerlessTeams)
      }}
    >
      <label className="field">
        New role
        <select aria-label="New role" value={role} required onChange={(event) => setRole(event.target.value as UserRole)}>
          <option value="">Choose a role</option>
          {choices.map((value) => (
            <option key={value} value={value}>{roleLabel(value)}</option>
          ))}
        </select>
      </label>
      {!!effects.length && <Notice tone="warning" role="status" title={leaving?.title ?? 'What changes'} items={effects} />}
      {!account.activatedAt && (
        <Notice>
          They haven’t activated their account. The link they have stops working, so send a new one after this.
        </Notice>
      )}
      <p className="m-0 text-caption text-muted-foreground">
        They’re signed out and must sign in again. History stays. Nobody is picked as a replacement.
      </p>
    </AdminDialog>
  )
}
