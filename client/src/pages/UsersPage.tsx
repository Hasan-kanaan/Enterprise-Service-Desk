import { Avatar } from '@/components/Avatar'
import { RefreshSurface } from '@/components/RefreshSurface'
import { ActionMenu, ActionMenuItem, ActionMenuSeparator } from '@/components/ActionMenu'
import { Link, useNavigate } from 'react-router-dom'
import { ChangeRoleForm } from '@/components/ChangeRoleForm'
import { DeactivationConsequences } from '@/components/DeactivationConsequences'
import type { Reference } from '@/types/administration'
import { AgentSpecialties } from '@/components/SpecialtyLinks'
import api, { getApiErrorMessage, refreshSession } from '@/services/api'
import { Fragment, useState } from 'react'
import { toast } from 'sonner'
import { useAppSelector } from '@/hooks/storeHooks'
import { useDebouncedValue } from '@/hooks/usePagedList'
import { useNumberedList } from '@/hooks/useNumberedList'
import { Pagination } from '@/components/patterns/Pagination'
import { useListFilters } from '@/hooks/useListFilters'
import { unlockAccount, updateAccountStatus } from '@/services/administration.service'
import { manageableRoles, roleLabel, roleLabels, type Account } from '@/types/administration'
import { AdminDialog } from '@/components/AdminDialog'
import { ConfirmText } from '@/components/patterns/ConfirmText'
import { Notice } from '@/components/patterns/Notice'
import { ReasonField } from '@/components/patterns/ReasonField'
import { AccountForm } from '@/components/AccountForm'
import { EditAccountForm } from '@/components/EditAccountForm'
import { ErrorState, LoadingState } from '@/components/TicketUI'
import { EmptyState } from '@/components/patterns/EmptyState'
import { FilterChip } from '@/components/patterns/FilterChip'
import { FilterPopover } from '@/components/patterns/FilterPopover'
import { PageHeader } from '@/components/patterns/PageHeader'
import { SearchInput } from '@/components/patterns/SearchInput'
import { TableCard, TableCardToolbar } from '@/components/patterns/TableCard'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  ArrowLeftRight,
  CircleCheck,
  CircleSlash2,
  LockOpen,
  Mail,
  Network,
  Pencil,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCog,
  Users,
} from 'lucide-react'
import { LineManagersForm } from '@/components/LineManagersForm'
import { UserImportWizard } from '@/components/UserImportWizard'
import { CodeField } from '@/components/TwoStepSetup'
import { EraseAccountDialog } from '@/components/EraseAccountDialog'
import { MfaSignOutImpact } from '@/components/MfaSignOutImpact'
import { resetUserMfa, setUserMfaRequired, transferOwnership, validCode } from '@/services/mfa.service'

/** A missing value: a subtle dash, never made-up text. */
const Missing = () => (
  <>
    <span className="empty-cell text-subtle-foreground" aria-hidden="true">—</span>
    <span className="sr-only">Not set</span>
  </>
)

function Place({ place }: { place?: { name: string; archivedAt?: string | null } | null }) {
  if (!place) return <Missing />
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {place.name}
      {place.archivedAt && <Badge>Archived</Badge>}
    </span>
  )
}

const twoStepFilters = { missing: 'Two-step not set up', locked: 'Two-step locked' }

export function UsersPage() {
  const role = useAppSelector((state) => state.auth.user)!.role
  const filters = useListFilters()
  const query = filters.get('search'),
    status = filters.getMany('status'),
    accountRole = filters.getMany('role'),
    lineManagerInactive = filters.get('lineManagerInactive') === 'true',
    noLineManager = filters.get('noLineManager') === 'true',
    notActivated = filters.get('notActivated') === 'true',
    twoStep = filters.get('twoStep')
  const search = useDebouncedValue(query)
  const resource = useNumberedList<Account>('/users', {
    search: search || undefined,
    status: status.length ? status.join(',') : undefined,
    role: accountRole.length ? accountRole.join(',') : undefined,
    lineManagerInactive: lineManagerInactive ? 'true' : undefined,
    noLineManager: noLineManager ? 'true' : undefined,
    notActivated: notActivated ? 'true' : undefined,
    twoStep: Object.hasOwn(twoStepFilters, twoStep) ? twoStep : undefined,
  })
  const [changingRole, setChangingRole] = useState<Account | null>(null)
  const [managerlessTeams, setManagerlessTeams] = useState<Reference[]>([])
  const [specialties, setSpecialties] = useState<number | null>(null)
  const [editing, setEditing] = useState<Account | null>(null)
  const [lineManagersOf, setLineManagersOf] = useState<Account | null>(null)
  const [reports, setReports] = useState<{ manager: string; count: number; people: Reference[] } | null>(null)
  const [sending, setSending] = useState<number | null>(null)
  const [confirmingReset, setConfirmingReset] = useState<Account | null>(null)
  const sendInstructions = async (account: Account) => {
    setSending(account.id)
    try {
      const { data } = await api.post<{ delivery: string }>(
        `/auth/accounts/${account.id}/${account.activatedAt ? 'reset-password' : 'resend-activation'}`,
      )
      if (data.delivery === 'FAILED') toast.error('Email delivery failed. Please retry later.')
      else if (data.delivery === 'NOT_SENT')
        toast.warning('Please wait at least one minute before resending. Account must be eligible.')
      else toast.success('Instructions sent to the account email.')
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not send instructions.'))
    } finally {
      setSending(null)
    }
  }
  const [resettingMfa, setResettingMfa] = useState<Account | null>(null)
  const [mfaReason, setMfaReason] = useState('')
  const [mfaCode, setMfaCode] = useState('')
  const [requiring, setRequiring] = useState<Account | null>(null)
  const [transferring, setTransferring] = useState<Account | null>(null)
  const [unlocking, setUnlocking] = useState<Account | null>(null)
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
    setRequiring(null)
    setResettingMfa(null)
    resource.reload()
  }
  const rows = resource.items
  return (
    <RefreshSurface busy={resource.refreshing}><div className="ticket-workspace grid gap-6">
      <PageHeader
        title="Accounts"
        description="People, roles and account access."
        actions={
          <>
            <Button variant="secondary" onClick={() => setImporting(true)}>
              Import
            </Button>
            <Button onClick={() => setCreating(true)}>Create account</Button>
          </>
        }
      />
      {!!managerlessTeams.length && (
        <div className="notice warning" role="status">
          <p>{managerlessTeams.length === 1 ? 'This team has no manager now' : 'These teams have no manager now'}</p>
          <ul>
            {managerlessTeams.map((team) => (
              <li key={team.id}>{team.name}</li>
            ))}
          </ul>
          <Button asChild variant="secondary"><Link
           
            to="/admin/organization?needsManager=true"
          >
            Show teams without a manager
          </Link></Button>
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
          <Button variant="secondary"
            onClick={() => {
              filters.replace(['search', 'status', 'role', 'noLineManager', 'notActivated', 'twoStep'], { lineManagerInactive: 'true' })
              setReports(null)
            }}
          >
            Review people with an inactive line manager
          </Button>
        </div>
      )}
      <TableCard>
        <TableCardToolbar>
          <SearchInput
            wrapperClassName="sm:max-w-[320px]"
            aria-label="Search accounts"
            placeholder="Search display name or email"
            value={query}
            maxLength={120}
            onChange={(e) => filters.set('search', e.target.value)}
          />
          <FilterPopover label="Account status filter" title="Status" allLabel="All statuses" selected={status} onChange={values => filters.setMany('status', values)} options={[{ value: 'ACTIVE', label: 'Active' }, { value: 'INACTIVE', label: 'Inactive' }]} />
          <FilterPopover label="Account role filter" title="Roles" allLabel="All roles" selected={accountRole} onChange={values => filters.setMany('role', values)} options={(['SUPER_ADMIN', 'ADMIN', 'MANAGER', 'AGENT', 'EMPLOYEE'] as const).map(value => ({ value, label: roleLabels[value] }))} />
          <FilterChip pressed={noLineManager} onPressedChange={(on) => filters.set('noLineManager', on ? 'true' : '')}>
            No line manager
          </FilterChip>
          <FilterChip pressed={lineManagerInactive} onPressedChange={(on) => filters.set('lineManagerInactive', on ? 'true' : '')}>
            Inactive line manager
          </FilterChip>
          <FilterChip pressed={notActivated} onPressedChange={(on) => filters.set('notActivated', on ? 'true' : '')}>
            Not activated
          </FilterChip>
          {Object.hasOwn(twoStepFilters, twoStep) && (
            <FilterChip pressed onPressedChange={() => filters.set('twoStep', '')}>
              {twoStepFilters[twoStep as keyof typeof twoStepFilters]}
            </FilterChip>
          )}
        </TableCardToolbar>
        {resource.loading && !resource.items.length ? (
          <div className="p-6"><LoadingState variant="table" label="Loading accounts..." /></div>
        ) : resource.error && !rows.length ? (
          <div className="p-6">
            <ErrorState
              error={resource.error}
              resourceName="account directory"
              onRetry={reload}
            />
          </div>
        ) : rows.length ? (
          <div
            className="account-directory-wrap relative max-w-full overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            role="region"
            aria-label="Accounts"
            tabIndex={0}
          >
            <table className="account-directory-table phone-rows w-full max-sm:[--phone-row-end:56px] max-sm:[--phone-row-lead:42px] max-sm:[--phone-row-start:58px] sm:min-w-[1040px] table-fixed border-collapse text-left text-small">
              <colgroup>
                <col className="w-[23%]" />
                <col className="w-[20%]" />
                <col className="w-[15%]" />
                <col className="w-[12%]" />
                <col className="w-[10%]" />
                <col className="w-[14%]" />
                <col className="w-[72px]" />
              </colgroup>
              <thead className="bg-surface-2">
                <tr>
                  {['Account', 'Email', 'Department', 'Region', 'Role', 'Status'].map((heading) => (
                    <th key={heading} scope="col" className="px-4 py-3 align-middle first:pl-6 last:pr-6 h-10 py-0 text-overline font-semibold whitespace-nowrap text-muted-foreground uppercase">
                      {heading}
                    </th>
                  ))}
                  <th scope="col" className="px-4 py-3 align-middle first:pl-6 last:pr-6 h-10 py-0"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((account) => {
                  const manageable = manageableRoles(role).includes(account.role)
                  const active = !account.erasedAt && manageable
                  return (
                  <Fragment key={account.id}>
                    <tr
                      className="directory-row border-b border-border bg-card even:bg-surface-2/50 hover:bg-surface-2 focus-within:shadow-[inset_3px_0_0_var(--color-ring)]"
                      data-account-id={account.id}
                    >
                      <th scope="row" className="px-4 py-3 align-middle first:pl-6 last:pr-6 font-normal">
                        <div className="directory-identity flex min-w-0 items-center gap-3">
                          <Avatar displayName={account.displayName} size={30} />
                          <span className="grid min-w-0">
                            <span className="font-medium text-foreground [overflow-wrap:anywhere]">{account.displayName}</span>
                            <small className="text-caption text-muted-foreground [overflow-wrap:anywhere]">{account.jobTitle ?? <Missing />}</small>
                          </span>
                        </div>
                      </th>
                      <td data-cell="line" className="account-email px-4 py-3 align-middle first:pl-6 last:pr-6 text-muted-foreground [overflow-wrap:anywhere]">{account.email}</td>
                      <td data-cell="dot" className="px-4 py-3 align-middle first:pl-6 last:pr-6 [overflow-wrap:anywhere]"><Place place={account.department} /></td>
                      <td data-cell="dot" className="px-4 py-3 align-middle first:pl-6 last:pr-6 [overflow-wrap:anywhere]"><Place place={account.region} /></td>
                      <td className="account-role px-4 py-3 align-middle first:pl-6 last:pr-6">{roleLabel(account.role)}</td>
                      <td data-cell="line" className="px-4 py-3 align-middle first:pl-6 last:pr-6">
                        <div className="directory-state grid justify-items-start gap-1 max-sm:flex max-sm:flex-wrap max-sm:items-center max-sm:gap-x-2">
                          <Badge tone={account.erasedAt || account.status !== 'ACTIVE' ? 'neutral' : 'success'}>
                            {account.erasedAt ? 'Erased' : account.status === 'ACTIVE' ? 'Active' : 'Inactive'}
                          </Badge>
                          {account.lockedAt && !account.erasedAt && (
                            <Badge tone="danger" className="account-locked">Locked</Badge>
                          )}
                          <span className="account-verification text-caption text-muted-foreground">
                            {/* An erased account has nothing left to verify. */}
                            {!account.erasedAt && (
                              <>
                                {account.activatedAt ? 'Verified' : 'Pending verification'} · 2FA {account.mfaEnabled ? 'on' : 'off'}
                                {account.mfaRequired && ' (required)'}
                              </>
                            )}
                          </span>
                          {account.lineManagerInactive && (
                            <span className="account-flag text-caption text-warning">Line manager inactive</span>
                          )}
                        </div>
                      </td>
                      <td data-cell="menu" className="px-4 py-3 align-middle first:pl-6 last:pr-6 text-right">
                        <div className="directory-actions flex justify-end">
                          {!account.erasedAt && (
                            <ActionMenu
                              label={`More options for ${account.displayName}`}
                              heading={
                                <span className="flex items-center gap-3">
                                  <Avatar displayName={account.displayName} size={30} />
                                  <span className="grid min-w-0">
                                    {account.displayName}
                                    {account.jobTitle && <span className="text-caption font-normal text-muted-foreground">{account.jobTitle}</span>}
                                  </span>
                                </span>
                              }
                            >
                              {manageable && (
                                <ActionMenuItem icon={<Pencil />} title={`Edit ${account.displayName}`} onClick={() => setEditing(account)}>
                                  Edit account
                                </ActionMenuItem>
                              )}
                              <ActionMenuItem icon={<Network />} onClick={() => setLineManagersOf(account)}>
                                Line managers
                              </ActionMenuItem>
                              {active && (
                                <>
                                  <ActionMenuItem icon={<UserCog />} onClick={() => setChangingRole(account)}>
                                    Change role
                                  </ActionMenuItem>
                                  <ActionMenuItem
                                    icon={<Sparkles />}
                                    onClick={() => setSpecialties(specialties === account.id ? null : account.id)}
                                  >
                                    Manage specialties
                                  </ActionMenuItem>
                                  <ActionMenuSeparator />
                                  {account.status === 'ACTIVE' && (
                                    <ActionMenuItem
                                      icon={<Mail />}
                                      disabled={sending !== null}
                                      onClick={() =>
                                        // A reset is confirmed first; activation resends at once.
                                        account.activatedAt ? setConfirmingReset(account) : void sendInstructions(account)
                                      }
                                    >
                                      {sending === account.id
                                        ? 'Sending...'
                                        : account.activatedAt
                                          ? 'Send password reset'
                                          : 'Resend activation'}
                                    </ActionMenuItem>
                                  )}
                                  {account.lockedAt && (
                                    <ActionMenuItem icon={<LockOpen />} onClick={() => setUnlocking(account)}>
                                      Unlock account
                                    </ActionMenuItem>
                                  )}
                                  {!['ADMIN', 'SUPER_ADMIN'].includes(account.role) && (
                                    <ActionMenuItem icon={<ShieldCheck />} onClick={() => setRequiring(account)}>
                                      {account.mfaRequiredForPerson ? 'Stop requiring two-step sign-in' : 'Require two-step sign-in'}
                                    </ActionMenuItem>
                                  )}
                                  {account.mfaEnabled && (
                                    <ActionMenuItem
                                      icon={<RotateCcw />}
                                      onClick={() => {
                                        setMfaReason('')
                                        setMfaCode('')
                                        setResettingMfa(account)
                                      }}
                                    >
                                      Reset two-step sign-in
                                    </ActionMenuItem>
                                  )}
                                  {role === 'SUPER_ADMIN' && account.role === 'ADMIN' && account.status === 'ACTIVE' && (
                                    <ActionMenuItem
                                      icon={<ArrowLeftRight />}
                                      onClick={() => {
                                        setOwnerPassword('')
                                        setMfaCode('')
                                        setTransferring(account)
                                      }}
                                    >
                                      Transfer ownership
                                    </ActionMenuItem>
                                  )}
                                  <ActionMenuSeparator />
                                  <ActionMenuItem
                                    className={account.status === 'ACTIVE' ? 'account-deactivate' : undefined}
                                    destructive={account.status === 'ACTIVE'}
                                    icon={account.status === 'ACTIVE' ? <CircleSlash2 /> : <CircleCheck />}
                                    title={`${account.status === 'ACTIVE' ? 'Deactivate' : 'Activate'} ${account.displayName}`}
                                    onClick={() => setTarget(account)}
                                  >
                                    {account.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                                  </ActionMenuItem>
                                  {role === 'SUPER_ADMIN' && account.role !== 'SUPER_ADMIN' && (
                                    <ActionMenuItem className="account-deactivate" destructive icon={<Trash2 />} onClick={() => setErasing(account)}>
                                      Erase personal data
                                    </ActionMenuItem>
                                  )}
                                </>
                              )}
                            </ActionMenu>
                          )}
                        </div>
                      </td>
                    </tr>
                    {manageable && specialties === account.id && (
                      <tr className="account-specialty-row border-b border-border">
                        <td colSpan={7} data-cell="line" className="bg-card p-4">
                          <AgentSpecialties account={account} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState icon={Users} title="No matching accounts" description="Try a different search or filter." />
        )}
        <Pagination page={resource.page} pageSize={resource.pageSize} total={resource.total} busy={resource.refreshing} onPageChange={resource.setPage} label="Account pages" />
      </TableCard>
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
          title="Reset two-step sign-in?"
          description={resettingMfa.displayName}
          submitLabel="Reset two-step"
          busyLabel="Resetting…"
          destructive
          onClose={() => setResettingMfa(null)}
          onDone={() => {
            toast.success('Two-step sign-in was reset')
            reload()
          }}
          valid={mfaReason.trim().length >= 3 && validCode(mfaCode)}
          missing={mfaReason.trim().length < 3 ? 'Give a reason.' : 'Enter the 6-digit code.'}
          submit={() => resetUserMfa(resettingMfa.id, mfaReason.trim(), mfaCode)}
        >
          <Notice tone="warning">
            Removes their authenticator and recovery codes, and signs them out everywhere.
            {resettingMfa.mfaRequired ? ' They must set it up again at their next sign-in.' : ''}
          </Notice>
          <ReasonField ariaLabel="Reason for the reset" value={mfaReason} onChange={setMfaReason} hint="They’re emailed this." placeholder="Lost phone, confirmed by phone call" />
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
      {unlocking && (
        <AdminDialog
          title={`Unlock ${unlocking.displayName}’s account?`}
          size="confirm"
          submitLabel="Unlock account"
          busyLabel="Unlocking…"
          onClose={() => setUnlocking(null)}
          onDone={() => {
            toast.success(`${unlocking.displayName} can sign in again`)
            setUnlocking(null)
            resource.reload()
          }}
          submit={() => unlockAccount(unlocking.id)}
        >
          <ConfirmText unchanged="Their password stays the same. If they forgot it, send a password reset instead: it also unlocks the account.">
            {`Too many wrong passwords locked it. Check with ${unlocking.displayName} that it was them.`}
          </ConfirmText>
        </AdminDialog>
      )}
      {confirmingReset && (
        <AdminDialog
          size="confirm"
          title={`Send ${confirmingReset.displayName} a password reset?`}
          submitLabel="Send reset email"
          busyLabel="Sending…"
          onClose={() => setConfirmingReset(null)}
          onDone={() => setConfirmingReset(null)}
          submit={() => sendInstructions(confirmingReset)}
        >
          <ConfirmText>They get an email with a link to choose a new password. Their current password keeps working until they do.</ConfirmText>
        </AdminDialog>
      )}
      {transferring && (
        <AdminDialog
          title={`Make ${transferring.displayName} the super admin?`}
          description="Only they can give the role back."
          submitLabel="Make super admin"
          noSubmit={!transferring.mfaEnabled}
          onClose={() => setTransferring(null)}
          onDone={async () => {
            toast.success(`${transferring.displayName} is now the super admin`)
            setTransferring(null)
            await refreshSession()
            navigate('/admin', { replace: true })
          }}
          valid={!!transferring.mfaEnabled && ownerPassword.length > 0 && validCode(mfaCode)}
          missing={!transferring.mfaEnabled ? undefined : !ownerPassword ? 'Enter your password.' : 'Enter the 6-digit code.'}
          submit={() => transferOwnership(transferring.id, ownerPassword, mfaCode)}
        >
          {transferring.mfaEnabled ? (
            <>
              <Notice
                tone="warning"
                title="Right away"
                items={[
                  `${transferring.displayName} becomes the super admin and you become an admin.`,
                  `${transferring.displayName} is signed out everywhere, and so are your other devices.`,
                  'You’re both emailed.',
                ]}
              />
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
            </>
          ) : (
            <Notice tone="warning">{transferring.displayName} must set up two-step sign-in first.</Notice>
          )}
        </AdminDialog>
      )}
      {requiring && (
        <AdminDialog
          size="confirm"
          title={
            requiring.mfaRequiredForPerson
              ? `Stop requiring it for ${requiring.displayName}?`
              : `Require two-step sign-in for ${requiring.displayName}?`
          }
          submitLabel={requiring.mfaRequiredForPerson ? 'Stop requiring' : 'Require'}
          onClose={() => setRequiring(null)}
          onDone={() => {
            toast.success(requiring.mfaRequiredForPerson ? 'No longer required for this person' : 'Two-step sign-in is required for this person')
            reload()
          }}
          submit={() => setUserMfaRequired(requiring.id, !requiring.mfaRequiredForPerson)}
        >
          <ConfirmText>
            {requiring.mfaRequiredForPerson
              ? 'Their authenticator stays, but they may turn it off. The rule for their role can still require it.'
              : requiring.mfaEnabled
                ? 'They already use it, and will no longer be able to turn it off.'
                : 'When they sign in again, they must set up an authenticator app before they can continue.'}{' '}
            They’re emailed.
            {!requiring.mfaRequiredForPerson && !requiring.mfaEnabled && (
              <MfaSignOutImpact userId={requiring.id} name={requiring.displayName} />
            )}
          </ConfirmText>
        </AdminDialog>
      )}
      {target && (
        <AdminDialog
          size="confirm"
          title={`${target.status === 'ACTIVE' ? 'Deactivate' : 'Activate'} ${target.displayName}?`}
          submitLabel={target.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
          busyLabel={target.status === 'ACTIVE' ? 'Deactivating…' : 'Activating…'}
          destructive={target.status === 'ACTIVE'}
          onClose={() => setTarget(null)}
          onReload={reload}
          onDone={() => {
            toast.success(target.status === 'ACTIVE' ? 'Account deactivated' : 'Account activated')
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
            <DeactivationConsequences role={target.role} person={target} />
          ) : (
            <ConfirmText>They can sign in again. Earlier sessions, tickets and manager roles don’t come back.</ConfirmText>
          )}
        </AdminDialog>
      )}
    </div></RefreshSurface>
  )
}
