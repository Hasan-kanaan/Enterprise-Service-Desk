import { useEffect, useState } from 'react'
import { getMfaRequirementImpact, type MfaOptionalRole } from '@/services/mfa.service'

const roleNouns: Record<MfaOptionalRole, [string, string]> = {
  MANAGER: ['manager', 'managers'],
  AGENT: ['agent', 'agents'],
  EMPLOYEE: ['employee', 'employees'],
}

export function MfaSignOutImpact(props: { userId: number; name: string } | { role: MfaOptionalRole }) {
  const userId = 'userId' in props ? props.userId : undefined
  const role = 'role' in props ? props.role : undefined
  const [people, setPeople] = useState<number | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    getMfaRequirementImpact(userId !== undefined ? { userId } : { role: role! })
      .then((result) => live && setPeople(result.people))
      .catch(() => live && setFailed(true))
    return () => {
      live = false
    }
  }, [userId, role])
  if (failed) return <p className="m-0">Anyone affected without an authenticator is signed out now.</p>
  if (people === null) return <p className="m-0">Checking who is signed in…</p>
  if ('name' in props)
    return <p className="m-0"><strong className="font-medium text-foreground">{people ? `This signs ${props.name} out now.` : `${props.name} has no open sessions, so nobody is signed out.`}</strong></p>
  const [one, many] = roleNouns[props.role]
  return <p className="m-0"><strong className="font-medium text-foreground">{people ? `This signs out ${people} ${people === 1 ? one : many} now.` : `No ${many} without an authenticator are signed in, so nobody is signed out.`}</strong></p>
}
