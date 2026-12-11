import { Avatar } from '@/components/Avatar'
import { RefreshSurface } from '@/components/RefreshSurface'
import { ActionMenu } from '@/components/ActionMenu'
import { Link, useNavigate } from 'react-router-dom'
import { ChangeRoleForm } from '@/components/ChangeRoleForm'
import { DeactivationConsequences } from '@/components/DeactivationConsequences'
import type { Reference } from '@/types/administration'
import { AgentSpecialties } from '@/components/SpecialtyLinks'
import api, { getApiErrorMessage, refreshSession } from '@/services/api'
import { Fragment, useState } from 'react'
import { toast } from 'sonner'
import { useAppSelector } from '@/hooks/storeHooks'
import { usePagedList, useDebouncedValue } from '@/hooks/usePagedList'
import { useListFilters } from '@/hooks/useListFilters'
import { ListContinuation } from '@/components/ListContinuation'
import { updateAccountStatus } from '@/services/administration.service'
import { manageableRoles, type Account } from '@/types/administration'
import { AdminDialog } from '@/components/AdminDialog'
import { AccountForm } from '@/components/AccountForm'
import { EditAccountForm } from '@/components/EditAccountForm'
import { ErrorState, LoadingState, EmptyState } from '@/components/TicketUI'
import { MultiSelectFilter } from '@/components/MultiSelectFilter'
import { CircleCheck, CircleSlash2, Network, Pencil } from 'lucide-react'
import { LineManagersForm } from '@/components/LineManagersForm'
import { UserImportWizard } from '@/components/UserImportWizard'
import { CodeField } from '@/components/TwoStepSetup'
import { EraseAccountDialog } from '@/components/EraseAccountDialog'
import { resetUserMfa, setUserMfaRequired, transferOwnership, validCode } from '@/services/mfa.service'
export function UsersPage() {
  const role = useAppSelector((state) => state.auth.user)!.role
  const filters = useListFilters()
  const query = filters.get('search'),
    status = filters.getMany('status'),
    accountRole = filters.getMany('role'),
    lineManagerInactive = filters.get('lineManagerInactive') === 'true',
    noLineManager = filters.get('noLineManager') === 'true'
  const search = useDebouncedValue(query)
  const resource = usePagedList<Account>('/users', {
    search: search || undefined,
    status: status.length ? status.join(',') : undefined,
    role: accountRole.length ? accountRole.join(',') : undefined,
    lineManagerInactive: lineManagerInactive ? 'true' : undefined,
    noLineManager: noLineManager ? 'true' : undefined,
  })
  const [changingRole, setChangingRole] = useState<Account | null>(null)
  const [managerlessTeams, setManagerlessTeams] = useState<Reference[]>([])
  const [specialties, setSpecialties] = useState<number | null>(null)
  const [editing, setEditing] = useState<Account | null>(null)
  const [lineManagersOf, setLineManagersOf] = useState<Account | null>(null)
  const [reports, setReports] = useState<{ manager: string; count: number; people: Reference[] } | null>(null)
  const [sending, setSending] = useState<number | null>(null)
  const [resettingMfa, setResettingMfa] = useState<Account | null>(null)
  const [mfaReason, setMfaReason] = useState('')
  const [mfaCode, setMfaCode] = useState('')
  const [requiring, setRequiring] = useState<Account | null>(null)
  const [transferring, setTransferring] = useState<Account | null>(null)
  const [erasing, setErasing] = useState<Account | null>(null)
  const [ownerPassword, setOwnerPassword] = useState('')
  const navigate = useNavigate()
  const [importing, setImporting] = useState(false)
  const [creating, setCreating] = useState(false),
    [target, setTarget] = useState<Account | null>(null)
  const reload = () => {
    setCreating(false)
    setEditing(null)
    setLineManagersOf(null)
    setChangingRole(null)
    setSpecialties(null)
    setTarget(null)
    resource.reload()
  }
  const rows = resource.items
  return (
    <RefreshSurface busy={!!(resource.loading && resource.items.length)}><div className="ticket-workspace">
      <header className="page-heading">
        <div>
          <h1>Accounts</h1>
          <p className="muted">Manage identities and account access.</p>
        </div>
        <div className="button-row">
          <button className="button secondary" onClick={() => setImporting(true)}>
            Import accounts
          </button>
          <button className="button primary" onClick={() => setCreating(true)}>
            Create account
          </button>
        </div>
      </header>
      {!!managerlessTeams.length && (
        <div className="notice warning" role="status">
          <p>These active regional Teams now require a Manager</p>
          <ul>
            {managerlessTeams.map((team) => (
              <li key={team.id}>{team.name}</li>
            ))}
          </ul>
          <Link
            className="button secondary"
            to="/admin/organization?needsManager=true"
          >
            Review Teams
          </Link>
        </div>
      )}
      {reports && (
        <div className="notice warning" role="status">
          <p>
            {reports.count === 1 ? '1 person has' : `${reports.count} people have`}{' '}
            {reports.manager} as a line manager. Their line managers were not changed.
          </p>
          <ul>
            {reports.people.map((person) => (
              <li key={person.id}>{person.name}</li>
            ))}
            {reports.count > reports.people.length && (
              <li>and {reports.count - reports.people.length} more</li>
            )}
          </ul>
          <button
            className="button secondary"
            onClick={() => {
              filters.set('lineManagerInactive', 'true')
              setReports(null)
            }}
          >
            Review people with an inactive line manager
          </button>
        </div>
      )}
      <section className="panel">
        <div className="list-filters">
          <label className="search-field">
            <input
              aria-label="Search accounts"
              placeholder="Search display name or email"
              value={query}
              maxLength={120}
              onChange={(e) => filters.set('search', e.target.value)}
            />
          </label>
          <MultiSelectFilter label="Account status filter" allLabel="All statuses" selected={status} onChange={values => filters.setMany('status', values)} options={[{ value: 'ACTIVE', label: 'Active' }, { value: 'INACTIVE', label: 'Inactive' }]} />
          <MultiSelectFilter label="Account role filter" allLabel="All roles" selected={accountRole} onChange={values => filters.setMany('role', values)} options={['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'AGENT', 'EMPLOYEE'].map(value => ({ value, label: value }))} />
          <label className="checkbox-field">
            <input
              type="checkbox"
              checked={lineManagerInactive}
              onChange={(e) => filters.set('lineManagerInactive', e.target.checked ? 'true' : '')}
            />
            Line manager inactive
          </label>
          <label className="checkbox-field">
            <input
              type="checkbox"
              checked={noLineManager}
              onChange={(e) => filters.set('noLineManager', e.target.checked ? 'true' : '')}
            />
            No line manager
          </label>
        </div>
        {resource.loading && !resource.items.length ? (
          <LoadingState variant="table" label="Loading accounts..." />
        ) : resource.error && !rows.length ? (
          <ErrorState
            error={resource.error}
            resourceName="account directory"
            onRetry={reload}
          />
        ) : rows.length ? (
          <div
            className="account-directory-wrap"
            role="region"
            aria-label="Accounts"
            tabIndex={0}
          >
            <table className="account-directory-table">
              <colgroup>
                <col className="account-column" />
                <col className="account-email-column" />
                <col className="account-department-column" />
                <col className="account-region-column" />
                <col className="account-role-column" />
                <col className="account-status-column" />
                <col className="account-actions-column" />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col">Account</th>
                  <th scope="col">Email</th>
                  <th scope="col">Department</th>
                  <th scope="col">Region</th>
                  <th scope="col">Role</th>
                  <th scope="col">Status</th>
                  <th scope="col"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((account) => (
                  <Fragment key={account.id}>
                    <tr
                      className="admin-row directory-row"
                      data-account-id={account.id}
                    >
                      <th scope="row">
                        <div className="directory-identity">
                          <Avatar displayName={account.displayName} />
                          <span>
                            {account.displayName}
                            <small>{account.jobTitle ?? 'Job title not set'}</small>
                          </span>
                        </div>
                      </th>
                      <td className="account-email">{account.email}</td>
                      <td>
                        {account.department?.name ?? 'Unassigned'}
                        {account.department?.archivedAt ? ' (ARCHIVED)' : ''}
                      </td>
                      <td>
                        {account.region?.name ?? 'Unassigned'}
                        {account.region?.archivedAt ? ' (ARCHIVED)' : ''}
                      </td>
                      <td className="account-role">
                        {account.role
                          .replaceAll('_', ' ')
                          .toLowerCase()
                          .replace(/\b\w/g, (letter) => letter.toUpperCase())}
                      </td>
                      <td>
                        <div className="directory-state">
                          <span>
                            {account.erasedAt ? 'Erased' : account.status === 'ACTIVE' ? 'Active' : 'Inactive'}{' '}
                            &#183;{' '}
                            {account.activatedAt
                              ? 'Verified'
                              : 'Pending verification'}
                          </span>
                          {account.lineManagerInactive && (
                            <span className="account-flag">Line manager inactive</span>
                          )}
                          <span className="account-mfa">
                            Two-step: {account.mfaEnabled ? 'On' : 'Off'}
                            {account.mfaRequired && (
                              <span className={`account-flag${account.mfaEnabled ? ' muted' : ''}`}>Required</span>
                            )}
                          </span>
                        </div>
                      </td>
                      <td>
                        <div className="directory-actions">
                          {manageableRoles(role).includes(account.role) && (
                            <button
                              type="button"
                              className="button secondary admin-row-icon-action"
                              aria-label={`Edit ${account.displayName}`}
                              title={`Edit ${account.displayName}`}
                              onClick={() => setEditing(account)}
                            >
                              <Pencil size={16} aria-hidden="true" />
                            </button>
                          )}
                          <button
                            type="button"
                            className="button secondary admin-row-icon-action"
                            aria-label={`Line managers of ${account.displayName}`}
                            title={`Line managers of ${account.displayName}`}
                            onClick={() => setLineManagersOf(account)}
                          >
                            <Network size={16} aria-hidden="true" />
                          </button>
                          {manageableRoles(role).includes(account.role) && !account.erasedAt && (
                            <ActionMenu
                              label={`More options for ${account.displayName}`}
                            >
                  {manageableRoles(role).includes(account.role) && (
                    <button
                      className="button secondary"
                      title={`Edit ${account.displayName}`}
                      onClick={() => setEditing(account)}
                    >
                      <Pencil size={16} aria-hidden="true" />
                      Edit account
                    </button>
                  )}
                  {manageableRoles(role).includes(account.role) && (
                    <button
                      className="button secondary"
                      onClick={() => setChangingRole(account)}
                    >
                      Change role
                    </button>
                  )}
                  {manageableRoles(role).includes(account.role) && (
                    <button
                      className="button secondary"
                      onClick={() =>
                        setSpecialties(
                          specialties === account.id ? null : account.id,
                        )
                      }
                    >
                      Manage specialties
                    </button>
                  )}
                  {manageableRoles(role).includes(account.role) &&
                    account.status === 'ACTIVE' && (
                      <button
                        className="button secondary"
                        disabled={sending !== null}
                        onClick={async () => {
                          setSending(account.id)
                          try {
                            const { data } = await api.post<{
                              delivery: string
                            }>(
                              `/auth/accounts/${account.id}/${account.activatedAt ? 'reset-password' : 'resend-activation'}`,
                            )
                            if (data.delivery === 'FAILED')
                              toast.error(
                                'Email delivery failed. Please retry later.',
                              )
                            else if (data.delivery === 'NOT_SENT')
                              toast.warning(
                                'Please wait at least one minute before resending. Account must be eligible.',
                              )
                            else
                              toast.success(
                                'Instructions sent to the account email.',
                              )
                          } catch (error) {
                            toast.error(
                              getApiErrorMessage(
                                error,
                                'Could not send instructions.',
                              ),
                            )
                          } finally {
                            setSending(null)
                          }
                        }}
                      >
                        {sending === account.id
                          ? 'Sending...'
                          : account.activatedAt
                            ? 'Send password reset'
                            : 'Resend activation'}
                      </button>
                    )}
                  {manageableRoles(role).includes(account.role) &&
                    !['ADMIN', 'SUPER_ADMIN'].includes(account.role) && (
                      <button className="button secondary" onClick={() => setRequiring(account)}>
                        {account.mfaRequiredForPerson ? 'Stop requiring two-step sign-in' : 'Require two-step sign-in'}
                      </button>
                    )}
                  {manageableRoles(role).includes(account.role) && account.mfaEnabled && (
                    <button
                      className="button secondary"
                      onClick={() => {
                        setMfaReason('')
                        setMfaCode('')
                        setResettingMfa(account)
                      }}
                    >
                      Reset two-step sign-in
                    </button>
                  )}
                  {role === 'SUPER_ADMIN' && account.role === 'ADMIN' && account.status === 'ACTIVE' && (
                    <button
                      className="button secondary"
                      onClick={() => {
                        setOwnerPassword('')
                        setMfaCode('')
                        setTransferring(account)
                      }}
                    >
                      Transfer ownership
                    </button>
                  )}
                  {manageableRoles(role).includes(account.role) && (
                    <button
                      className={`button secondary${account.status === 'ACTIVE' ? ' account-deactivate' : ''}`}
                      title={`${account.status === 'ACTIVE' ? 'Deactivate' : 'Activate'} ${account.displayName}`}
                      onClick={() => setTarget(account)}
                    >
                      {account.status === 'ACTIVE' ? (
                        <CircleSlash2 size={16} aria-hidden="true" />
                      ) : (
                        <CircleCheck size={16} aria-hidden="true" />
                      )}
                      {account.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                    </button>
                  )}
                  {role === 'SUPER_ADMIN' && account.role !== 'SUPER_ADMIN' && (
                    <button className="button secondary account-deactivate" onClick={() => setErasing(account)}>
                      Erase personal data
                    </button>
                  )}
                            </ActionMenu>
                          )}
                        </div>
                      </td>
                    </tr>
                    {manageableRoles(role).includes(account.role) &&
                      specialties === account.id && (
                        <tr className="account-specialty-row">
                          <td colSpan={7}>
                            <AgentSpecialties account={account} />
                          </td>
                        </tr>
                      )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState title="No matching accounts">
            <p>Try a different search or filter.</p>
          </EmptyState>
        )}
        <ListContinuation resource={resource} />
      </section>
      {changingRole && (
        <ChangeRoleForm
          account={changingRole}
          caller={role}
          onClose={() => setChangingRole(null)}
          onReload={reload}
          onResult={(teams) => {
            setManagerlessTeams(teams)
            toast.success(
              changingRole.activatedAt
                ? 'Role changed. Fresh sign-in required.'
                : 'Role changed. Resend activation instructions from the directory.',
            )
          }}
        />
      )}
      {editing && (
        <EditAccountForm
          account={editing}
          onClose={() => setEditing(null)}
          onReload={reload}
          onDone={() => {
            toast.success('Account updated')
            reload()
          }}
        />
      )}
      {lineManagersOf && (
        <LineManagersForm
          account={lineManagersOf}
          editable={manageableRoles(role).includes(lineManagersOf.role)}
          onClose={() => setLineManagersOf(null)}
          onReload={reload}
          onDone={() => {
            toast.success('Line managers updated')
            reload()
          }}
        />
      )}
      {importing && (
        <UserImportWizard onClose={() => setImporting(false)} onDone={() => resource.reload()} />
      )}
      {creating && (
        <AccountForm
          caller={role}
          onClose={() => setCreating(false)}
          onDone={() => {
            reload()
          }}
        />
      )}
      {resettingMfa && (
        <AdminDialog
          title={`Reset two-step sign-in for ${resettingMfa.displayName}?`}
          onClose={() => setResettingMfa(null)}
          onDone={() => {
            toast.success('Two-step sign-in was reset')
            reload()
          }}
          valid={mfaReason.trim().length >= 3 && validCode(mfaCode)}
          submit={() => resetUserMfa(resettingMfa.id, mfaReason.trim(), mfaCode)}
        >
          <p className="notice warning">
            Removes their authenticator and recovery codes and signs them out everywhere.
            {resettingMfa.mfaRequired ? ' They must set up a new authenticator at their next sign-in.' : ''} They are emailed the reason.
          </p>
          <label className="field">
            Reason
            <textarea aria-label="Reason for the reset" maxLength={500} value={mfaReason} onChange={(event) => setMfaReason(event.target.value)} placeholder="Lost phone, confirmed by phone call" />
          </label>
          <CodeField value={mfaCode} onChange={setMfaCode} label="Code from your own authenticator app" />
        </AdminDialog>
      )}
      {erasing && (
        <EraseAccountDialog
          account={erasing}
          onClose={() => setErasing(null)}
          onDone={(message) => {
            toast.success(message || 'The account is erased')
            setErasing(null)
            reload()
          }}
        />
      )}
      {transferring && (
        <AdminDialog
          title={`Make ${transferring.displayName} the super admin?`}
          onClose={() => setTransferring(null)}
          onDone={async () => {
            toast.success(`${transferring.displayName} is now the super admin`)
            setTransferring(null)
            await refreshSession()
            navigate('/admin', { replace: true })
          }}
          valid={!!transferring.mfaEnabled && ownerPassword.length > 0 && validCode(mfaCode)}
          submit={() => transferOwnership(transferring.id, ownerPassword, mfaCode)}
        >
          {transferring.mfaEnabled ? (
            <p className="notice warning">
              {transferring.displayName} becomes the super admin and you become an admin, at once.
              Only they can give the role back. They are signed out everywhere, your other
              sessions are signed out, and you are both emailed.
            </p>
          ) : (
            <p className="notice warning">
              {transferring.displayName} has not set up two-step sign-in. They must set it up
              before they can become the super admin.
            </p>
          )}
          <label className="field">
            Your password
            <input
              type="password"
              autoComplete="current-password"
              maxLength={128}
              value={ownerPassword}
              onChange={(event) => setOwnerPassword(event.target.value)}
            />
          </label>
          <CodeField value={mfaCode} onChange={setMfaCode} label="Code from your authenticator app" />
        </AdminDialog>
      )}
      {requiring && (
        <AdminDialog
          title={`${requiring.mfaRequiredForPerson ? 'Stop requiring' : 'Require'} two-step sign-in for ${requiring.displayName}?`}
          onClose={() => setRequiring(null)}
          onDone={() => {
            toast.success(requiring.mfaRequiredForPerson ? 'No longer required for this person' : 'Two-step sign-in is required for this person')
            reload()
          }}
          submit={() => setUserMfaRequired(requiring.id, !requiring.mfaRequiredForPerson)}
        >
          <p>
            {requiring.mfaRequiredForPerson
              ? 'Their authenticator stays set up; they may turn it off themselves. The role-wide setting may still require it.'
              : requiring.mfaEnabled
                ? 'They already use two-step sign-in and will no longer be able to turn it off.'
                : 'They will have to set up an authenticator app before they can continue, including in sessions already open.'}{' '}
            They are emailed.
          </p>
        </AdminDialog>
      )}
      {target && (
        <AdminDialog
          title={`${target.status === 'ACTIVE' ? 'Deactivate' : 'Activate'} ${target.displayName}?`}
          onClose={() => setTarget(null)}
          onReload={reload}
          onDone={() => {
            toast.success(
              target.status === 'ACTIVE'
                ? 'Account is INACTIVE'
                : 'Account is ACTIVE',
            )
            reload()
          }}
          submit={async () => {
            const result = await updateAccountStatus(
              target.id,
              target.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE',
            )
            setManagerlessTeams(result.managerlessTeams ?? [])
            const affected = result.peopleWithInactiveLineManager
            setReports(
              affected?.count
                ? {
                    manager: target.displayName,
                    count: affected.count,
                    people: affected.people.map((p) => ({ id: p.id, name: p.displayName })),
                  }
                : null,
            )
          }}
        >
          {target.status === 'ACTIVE' ? (
            <DeactivationConsequences role={target.role} />
          ) : (
            <p className="notice warning">
              ACTIVE status permits sign-in only after account activation.
              Previous sessions and responsibilities are not restored.
            </p>
          )}
        </AdminDialog>
      )}
    </div></RefreshSurface>
  )
}
