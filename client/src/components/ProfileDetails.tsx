import { useCallback, useState } from 'react'
import { Avatar } from './Avatar'
import { EditProfileDialog } from './EditProfileDialog'
import { ReadOnlyLineManagers } from './LineManagersForm'
import { DetailCard, Fact, Facts } from './patterns/DetailCard'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { useAppSelector } from '@/hooks/storeHooks'
import { useResource } from '@/hooks/useResource'
import { getOwnLineManagers } from '@/services/lineManagers.service'
import { getOwnDetails, getRegionChoices } from '@/services/users.service'
import { roleLabel } from '@/types/administration'

export function ProfileDetails() {
  const user = useAppSelector((state) => state.auth.user)
  const locked = !!user?.passwordChangeRequired
  const details = useResource(useCallback((signal: AbortSignal) => (locked ? Promise.resolve(null) : getOwnDetails(signal)), [locked]))
  const regions = useResource(useCallback((signal: AbortSignal) => (locked ? Promise.resolve(null) : getRegionChoices(signal)), [locked]))
  const lineManagers = useResource(useCallback((signal: AbortSignal) => (locked ? Promise.resolve(null) : getOwnLineManagers(signal)), [locked]))
  const [editing, setEditing] = useState(false)
  const own = details.data
  const home = own?.regionId ? regions.data?.find(({ id }) => id === own.regionId) : undefined
  const pending = <span className="text-muted-foreground">Loading…</span>
  const failed = <span className="text-muted-foreground">Could not load</span>
  const regionName = home ? `${home.name}${home.archived ? ' (archived)' : ''}` : own?.regionId ? (regions.loading ? pending : failed) : null
  return (
    <>
      <Card role="region" aria-label="Your profile" className="min-w-0 overflow-hidden">
        <div className="profile-header flex flex-wrap items-center gap-4 border-b border-border px-6 py-5 max-sm:px-4">
          <Avatar displayName={user?.displayName} size={44} />
          <div className="grid min-w-0 flex-1 gap-0.5 [overflow-wrap:anywhere]">
            <h2 className="m-0 text-h2">{user?.displayName?.trim() || 'Account'}</h2>
            <p className="m-0 text-small text-muted-foreground">{user?.jobTitle ?? '—'}</p>
          </div>
          {!locked && <Button variant="secondary" onClick={() => setEditing(true)}>Edit details</Button>}
        </div>
        <Facts className="px-6 py-5 max-sm:px-4">
          <Fact label="Email">{user?.email}</Fact>
          <Fact label="Workspace role">{user && roleLabel(user.role)}</Fact>
          {!locked && (
            <>
              <Fact label="Phone number">{own ? own.phoneNumber : details.error ? failed : pending}</Fact>
              <Fact label="Home region">{own ? regionName : details.error ? failed : pending}</Fact>
            </>
          )}
        </Facts>
      </Card>
      {!locked && (
        <DetailCard title="Your line managers" titleId="line-managers-heading">
          {lineManagers.data ? (
            !lineManagers.data.primary && !lineManagers.data.secondary.length ? (
              <p className="m-0 text-small text-muted-foreground">No line manager set. Ask an administrator if this is wrong.</p>
            ) : (
              <ReadOnlyLineManagers managers={lineManagers.data} />
            )
          ) : lineManagers.error ? (
            <p className="m-0 text-small text-muted-foreground">Could not load your line managers.</p>
          ) : (
            <p className="m-0 text-small text-muted-foreground">Loading…</p>
          )}
          <p className="m-0 text-caption text-muted-foreground">
            Set by administrators. Line managers don't see your tickets unless you add them as followers.
          </p>
        </DetailCard>
      )}
      {editing && (
        <EditProfileDialog
          onClose={() => setEditing(false)}
          onSaved={() => {
            details.reload()
            setEditing(false)
          }}
        />
      )}
    </>
  )
}
