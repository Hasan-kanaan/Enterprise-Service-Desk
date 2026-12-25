import { useState } from 'react'
import { AdminDialog } from './AdminDialog'
import { Modal } from './Modal'
import { PhoneField } from './PhoneField'
import { ErrorState, LoadingState } from './TicketUI'
import { Button } from '@/components/ui/button'
import { useAppDispatch, useAppSelector } from '@/hooks/storeHooks'
import { useResource } from '@/hooks/useResource'
import { getOwnDetails, getRegionChoices, updateOwnProfile, type OwnDetails } from '@/services/users.service'
import { profileUpdated } from '@/store/authSlice'

const title = 'Edit account details'

export function EditProfileDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const details = useResource(getOwnDetails)
  const [opened, setOpened] = useState<OwnDetails>()
  if (details.data && !opened) setOpened(details.data)
  if (opened) return <EditProfileForm details={opened} onClose={onClose} onSaved={onSaved} />
  return (
    <Modal title={title} onClose={onClose}>
      {details.error ? (
        <ErrorState error={details.error} resourceName="account" onRetry={details.reload} />
      ) : (
        <LoadingState variant="form" label="Loading your details..." />
      )}
    </Modal>
  )
}

function EditProfileForm({ details, onClose, onSaved }: { details: OwnDetails; onClose: () => void; onSaved: () => void }) {
  const dispatch = useAppDispatch()
  const role = useAppSelector((state) => state.auth.user)?.role
  const ownsRegion = role === 'ADMIN' || role === 'SUPER_ADMIN'
  const regions = useResource(getRegionChoices)
  const home = regions.data?.find(({ id }) => id === details.regionId)
  const [displayName, setDisplayName] = useState(details.displayName)
  const [jobTitle, setJobTitle] = useState(details.jobTitle ?? '')
  const [phone, setPhone] = useState(details.phoneNumber ?? '')
  const [phoneValid, setPhoneValid] = useState(true)
  const [region, setRegion] = useState(details.regionId?.toString() ?? '')
  const change: Parameters<typeof updateOwnProfile>[0] = {}
  if (displayName.trim() !== details.displayName) change.displayName = displayName.trim()
  if (jobTitle.trim() !== (details.jobTitle ?? '')) change.jobTitle = jobTitle.trim()
  if (phone.trim() !== (details.phoneNumber ?? '')) change.phoneNumber = phone.trim() || null
  if (ownsRegion && regions.data && region !== (details.regionId?.toString() ?? '')) change.regionId = region ? Number(region) : null
  return (
    <AdminDialog
      title={title}
      description="Email and workspace role are managed separately."
      submitLabel="Save"
      onClose={onClose}
      onDone={() => {
        dispatch(profileUpdated({ displayName: displayName.trim(), jobTitle: jobTitle.trim() || null }))
        onSaved()
      }}
      submit={() => updateOwnProfile(change)}
      valid={!!displayName.trim() && change.jobTitle !== '' && phoneValid && Object.keys(change).length > 0}
      missing={!displayName.trim() ? 'Enter a display name.' : change.jobTitle === '' ? 'Enter a job title.' : !phoneValid ? 'Check the phone number.' : 'No changes yet.'}
    >
      <label className="field">
        Display name
        <input aria-label="Account display name" maxLength={100} value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
      </label>
      <label className="field">
        Job title
        <input aria-label="Account job title" maxLength={100} value={jobTitle} onChange={(event) => setJobTitle(event.target.value)} />
      </label>
      <PhoneField value={phone} onChange={setPhone} onValidityChange={setPhoneValid} clearable />
      {!ownsRegion ? (
        <div className="own-region grid gap-1">
          <span className="text-label">Home Region</span>
          {regions.data ? (
            <>
              <span className="text-body [overflow-wrap:anywhere]">
                {home ? `${home.name}${home.archived ? ' (archived)' : ''}` : 'Unassigned'}
              </span>
              <span className="text-caption text-muted-foreground">Only an administrator can change it.</span>
            </>
          ) : regions.loading ? (
            <span className="text-body text-muted-foreground">Loading…</span>
          ) : (
            <RegionsFailed onRetry={regions.reload} />
          )}
        </div>
      ) : regions.data ? (
        <label className="field">
          Home Region
          <select aria-label="Home Region" value={region} onChange={(event) => setRegion(event.target.value)}>
            <option value="">Unassigned</option>
            {regions.data.map(({ id, name, archived }) => (
              <option key={id} value={id}>
                {name}
                {archived ? ' (archived)' : ''}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <div className="field">
          <label htmlFor="home-region">Home Region</label>
          <select id="home-region" disabled aria-invalid={!regions.loading || undefined} aria-describedby="home-region-state">
            <option>{regions.loading ? 'Loading…' : details.regionId ? 'Your saved region is kept' : 'Unassigned'}</option>
          </select>
          {!regions.loading && <RegionsFailed onRetry={regions.reload} />}
        </div>
      )}
    </AdminDialog>
  )
}

function RegionsFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div id="home-region-state" role="alert" className="flex flex-wrap items-center gap-2 text-caption text-danger">
      Could not load the regions.
      <Button type="button" variant="link" className="text-caption" onClick={onRetry}>
        Try again
      </Button>
    </div>
  )
}
