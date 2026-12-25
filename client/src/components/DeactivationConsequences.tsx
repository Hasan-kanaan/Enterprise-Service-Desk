import { useEffect, useState } from 'react'
import type { UserRole } from '@/types/auth'
import { getLineManagers } from '@/services/lineManagers.service'
import { ConfirmText } from './patterns/ConfirmText'

const EFFECTS: Partial<Record<UserRole, string[]>> = {
  AGENT: [
    'Their open tickets go back to New and stay with their team. Their open subtasks lose their agent.',
    'They keep their teams, specialties and finished subtasks.',
  ],
  MANAGER: [
    'They stop managing their teams. The tickets stay with those teams.',
    'Open tickets they work on go back to New, and their open subtasks lose their agent.',
  ],
}

export function DeactivationConsequences({ role, person }: { role: UserRole; person?: { id: number; displayName: string } }) {
  const [reports, setReports] = useState<{ id: number; count: number } | null>(null)
  useEffect(() => {
    if (!person) return
    const controller = new AbortController()
    getLineManagers(person.id, controller.signal)
      .then(({ reports: count }) => setReports({ id: person.id, count }))
      .catch(() => {})
    return () => controller.abort()
  }, [person])
  const count = person && reports?.id === person.id ? reports.count : 0
  return (
    <ConfirmText
      effects={[
        ...(EFFECTS[role] ?? []),
        ...(count ? [`${count} ${count === 1 ? 'person keeps' : 'people keep'} them as line manager until you change it.`] : []),
      ]}
      unchanged="History and completed work stay as they are. Nobody is picked as a replacement."
    >
      They’re signed out everywhere and can’t sign in until you activate the account again. Unused activation and reset links stop working.
    </ConfirmText>
  )
}
