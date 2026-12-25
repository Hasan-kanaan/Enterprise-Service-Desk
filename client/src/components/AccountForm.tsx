import { toast } from 'sonner'
import { getApiErrorMessage, getApiStatus } from '@/services/api'
import { PhoneField } from './PhoneField'
import { useRef, useState } from 'react'
import { AdminDialog } from './AdminDialog'
import { createAccount } from '@/services/users.service'
import { creatableRoles, roleLabel } from '@/types/administration'
import type { UserRole } from '@/types/auth'
export function AccountForm({
  caller,
  onClose,
  onDone,
}: {
  caller: UserRole
  onClose: () => void
  onDone: () => void
}) {
  const roles = creatableRoles(caller)
  const [email, setEmail] = useState(''),
    [phoneNumber, setPhoneNumber] = useState(''),
    [role, setRole] = useState<UserRole | ''>('')
  const [phoneValid, setPhoneValid] = useState(true)
  const [displayName, setDisplayName] = useState('')
  const [jobTitle, setJobTitle] = useState('')
  const [emailError, setEmailError] = useState('')
  const emailInput = useRef<HTMLInputElement>(null)
  return (
    <AdminDialog
      presentation="drawer"
      title="Create account"
      description="They'll get an email to set their own password."
      submitLabel="Create account"
      busyLabel="Creating…"
      onClose={onClose}
      onDone={onDone}
      shownInForm={(error) => !!emailProblem(error)}
      missing={!phoneValid ? 'Check the phone number.' : 'Fill in the name, job title, email and role.'}
      valid={
        phoneValid &&
        !!displayName.trim() && !!jobTitle.trim() &&
        !!email.trim() &&
        roles.includes(role as UserRole)
      }
      submit={async () => {
        setEmailError('')
        const result = await createAccount({
          displayName: displayName.trim(), jobTitle: jobTitle.trim(),
          email: email.trim(),
          ...(phoneNumber.trim() ? { phoneNumber: phoneNumber.trim() } : {}),
          role: role as UserRole,
        }).catch((error: unknown) => {
          const problem = emailProblem(error)
          if (problem) {
            setEmailError(problem)
            emailInput.current?.scrollIntoView({ block: 'center' })
          }
          throw error
        })
        if (result.delivery === 'FAILED') toast.warning('Account created, but activation email delivery failed. Resend activation from the directory.')
        else toast.success('Account created')
      }}
    >
      <label className="field">Display name<input aria-label="Account display name" maxLength={100} value={displayName} onChange={(e) => setDisplayName(e.target.value)} /></label>
      <label className="field">Job title<input aria-label="Account job title" maxLength={100} value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} /></label>
      <label className="field">
        Email
        <input
          ref={emailInput}
          aria-label="Account email"
          required
          type="email"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value)
            setEmailError('')
          }}
          autoComplete="off"
          aria-invalid={!!emailError || undefined}
          aria-describedby={emailError ? 'account-email-error' : undefined}
        />
        {emailError && <span id="account-email-error" className="field-error">{emailError}</span>}
      </label>
      <PhoneField value={phoneNumber} onChange={setPhoneNumber} onValidityChange={setPhoneValid} />
      <label className="field">
        Role
        <select
          aria-label="Account role"
          required
          value={role}
          onChange={(e) => setRole(e.target.value as UserRole)}
        >
          <option value="">Select role</option>
          {roles.map((value) => (
            <option key={value} value={value}>
              {roleLabel(value)}
            </option>
          ))}
        </select>
      </label>
    </AdminDialog>
  )
}

function emailProblem(error: unknown) {
  const status = getApiStatus(error)
  const message = getApiErrorMessage(error, '')
  if (status === 409 && /email already exists/i.test(message)) return 'An account with this email already exists.'
  return status === 400 && /email/i.test(message) ? message : ''
}
