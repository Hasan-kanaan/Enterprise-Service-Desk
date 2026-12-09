import { WorkHomePage } from './WorkHomePage'
import { lazy } from 'react'
import { Navigate } from 'react-router-dom'
import { useAppSelector } from '@/hooks/storeHooks'

// Loaded on demand, like the /tickets route, so the page stays in one chunk.
const EmployeeTicketsPage = lazy(async () => ({
  default: (await import('@/pages/EmployeeTicketsPage')).EmployeeTicketsPage,
}))

export function DashboardPage() {
  const user = useAppSelector((state) => state.auth.user)
  if (user?.role === 'EMPLOYEE') return <EmployeeTicketsPage overview />
  if (user?.role === 'MANAGER' || user?.role === 'AGENT')
    return <WorkHomePage />
  return <Navigate to="/admin" replace />
}
