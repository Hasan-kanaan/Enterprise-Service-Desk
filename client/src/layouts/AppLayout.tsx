import { workOrigin, workPaths, workLabels } from '@/types/workNavigation'
import { usePageName } from '@/lib/page-label'
import { Suspense, useEffectEvent } from 'react'
import { SkeletonState } from '@/components/Skeleton'
import { ThemeToggle } from '@/components/ThemeToggle'
import { Switch } from '@/components/ui/switch'
import { setTheme, useTheme } from '@/hooks/useTheme'
import { Avatar } from '@/components/Avatar'
import { useResource } from '@/hooks/useResource'
import { getWorkspace } from '@/services/operations.service'
import { getApprovalSummary } from '@/services/approvals.service'
import { useNotificationChanges } from '@/hooks/useNotificationChanges'
import {
  BookOpen,
  Briefcase,
  Building2,
  ChartColumn,
  ChevronRight,
  History,
  Inbox,
  LayoutDashboard,
  Library,
  ListChecks,
  LogOut,
  Megaphone,
  Menu,
  MessageSquareText,
  Route,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Stamp,
  Ticket,
  Tickets,
  Users,
  UsersRound,
  X,
} from 'lucide-react'
import { useState, useCallback, useEffect, useRef } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { BrandMark } from '@/components/BrandMark'
import { NotificationBell } from '@/components/NotificationBell'
import { AssistantLauncher } from '@/components/AssistantPanel'
import { useFeatures } from '@/hooks/useFeature'
import { AnnouncementBanner } from '@/components/AnnouncementBanner'
import { CompanyKnowledgeReadyNotifier } from '@/components/CompanyKnowledgeReadyNotifier'
import { useAppSelector } from '@/hooks/storeHooks'
import { logout } from '@/services/auth.service'
import type { UserRole } from '@/types/auth'
import { Button, buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

const navigation = {
  SUPER_ADMIN: [
    { label: 'Administration', to: '/admin', icon: LayoutDashboard },
    { label: 'Analytics', to: '/analytics', icon: ChartColumn },
    { label: 'Accounts', to: '/admin/accounts', icon: Users },
    { label: 'Organization', to: '/admin/organization', icon: Building2 },
    { label: 'Waiting approvals', to: '/admin/approvals', icon: Stamp },
    { label: 'All tickets', to: '/admin/tickets', icon: Tickets },
    { label: 'Ticket configuration', to: '/admin/ticket-configuration', icon: SlidersHorizontal },
    { label: 'Ticket routing', to: '/admin/ticket-routing', icon: Route },
    { label: 'Company knowledge', to: '/admin/company-knowledge', icon: Library },
    { label: 'Announcements', to: '/admin/announcements', icon: Megaphone },
    { label: 'System settings', to: '/admin/settings', icon: Settings },
    { label: 'Data protection', to: '/admin/data-protection', icon: ShieldCheck },
  ],
  ADMIN: [
    { label: 'Administration', to: '/admin', icon: LayoutDashboard },
    { label: 'Accounts', to: '/admin/accounts', icon: Users },
    { label: 'Organization', to: '/admin/organization', icon: Building2 },
    { label: 'Waiting approvals', to: '/admin/approvals', icon: Stamp },
    { label: 'All tickets', to: '/admin/tickets', icon: Tickets },
    { label: 'Ticket configuration', to: '/admin/ticket-configuration', icon: SlidersHorizontal },
    { label: 'Ticket routing', to: '/admin/ticket-routing', icon: Route },
    { label: 'Company knowledge', to: '/admin/company-knowledge', icon: Library },
    { label: 'Announcements', to: '/admin/announcements', icon: Megaphone },
    { label: 'Business settings', to: '/admin/settings', icon: Settings },
  ],
  MANAGER: [
    { label: 'Analytics', to: '/analytics', icon: ChartColumn },
    { label: 'My work', to: '/work/tickets', icon: Briefcase },
    { label: 'My team', to: '/work/team', icon: UsersRound },
    { label: 'Unassigned', to: '/work/unassigned', icon: Inbox },
    { label: 'Subtasks', to: '/work/subtasks', icon: ListChecks },
    { label: 'All tickets', to: '/work/all', icon: Tickets },
    { label: 'Work History', to: '/work-history', icon: History },
    { label: 'Reply templates', to: '/work/templates', icon: MessageSquareText },
  ],
  AGENT: [
    { label: 'My work', to: '/work/tickets', icon: Briefcase },
    { label: 'My team', to: '/work/team', icon: UsersRound },
    { label: 'Unassigned', to: '/work/unassigned', icon: Inbox },
    { label: 'Subtasks', to: '/work/subtasks', icon: ListChecks },
    { label: 'All tickets', to: '/work/all', icon: Tickets },
    { label: 'Work History', to: '/work-history', icon: History },
    { label: 'Reply templates', to: '/work/templates', icon: MessageSquareText },
  ],
  EMPLOYEE: [],
} satisfies Record<
  UserRole,
  { label: string; to: string; icon: typeof LayoutDashboard }[]
>

/**
 * Sidebar groups (spec §4). Only the grouping changes: which items a role sees
 * is decided above, exactly as before. Admins: Personal, Overview, People,
 * Tickets, Content, System. Everyone else: Personal, Work, Help.
 */
const adminGroups: [string, string[]][] = [
  ['Personal', ['/tickets', '/approvals']],
  ['Overview', ['/admin', '/analytics']],
  ['People', ['/admin/accounts', '/admin/organization', '/admin/approvals']],
  ['Tickets', ['/admin/tickets', '/admin/ticket-configuration', '/admin/ticket-routing']],
  ['Content', ['/admin/company-knowledge', '/admin/announcements', '/help']],
  ['System', ['/admin/settings', '/admin/data-protection']],
]
function navigationGroups<T extends { to: string }>(items: T[], admin: boolean): { label: string; items: T[] }[] {
  const groups: [string, (to: string) => boolean][] = admin
    ? adminGroups.map(([label, paths]) => [label, (to) => paths.includes(to)])
    : [
        ['Personal', (to) => to === '/tickets' || to === '/approvals'],
        ['Help', (to) => to === '/help'],
        ['Work', () => true],
      ]
  const placed = new Set<T>()
  const result = groups.map(([label, matches]) => {
    const groupItems = items.filter((item) => !placed.has(item) && matches(item.to))
    groupItems.forEach((item) => placed.add(item))
    return { label, items: groupItems }
  })
  // Everyone else: Work sits between Personal and Help.
  if (!admin) result.splice(1, 0, result.splice(2, 1)[0])
  // Never hide an item just because no group names it.
  const rest = items.filter((item) => !placed.has(item))
  if (rest.length) result.push({ label: 'More', items: rest })
  return result.filter((group) => group.items.length)
}

const adminPages: Record<string, string> = {
  '/admin/audit-log': 'Audit log',
  '/admin/system-health': 'System health',
}
type Breadcrumb = { label: string; to?: string }

export function AppLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const drawer = useRef<HTMLDialogElement>(null)
  const navigationTrigger = useRef<HTMLButtonElement>(null)
  const closeNavigation = () => {
    drawer.current?.close()
    setSidebarOpen(false)
    navigationTrigger.current?.focus()
  }
  useEffect(() => {
    const dialog = drawer.current
    if (sidebarOpen) dialog?.showModal()
    else dialog?.close()
    if (!sidebarOpen) return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const desktop = matchMedia('(min-width: 1024px)')
    const closeOnDesktop = () => {
      if (desktop.matches) setSidebarOpen(false)
    }
    desktop.addEventListener('change', closeOnDesktop)
    return () => {
      document.body.style.overflow = previous
      desktop.removeEventListener('change', closeOnDesktop)
    }
  }, [sidebarOpen])
  const user = useAppSelector((state) => state.auth.user)
  const location = useLocation()
  const userRole = user!.role
  const workspace = useResource(
    useCallback(
      (signal: AbortSignal) =>
        userRole === 'AGENT' || userRole === 'MANAGER'
          ? getWorkspace(signal)
          : Promise.resolve({ teams: [] }),
      [userRole],
    ),
  )
  // Anyone, admins included, can be asked to approve a request.
  const approvals = useResource(getApprovalSummary)
  const { refresh: refreshApprovals } = approvals
  const countAgain = useEffectEvent(() => void refreshApprovals())
  useEffect(() => {
    const decided = () => countAgain()
    window.addEventListener('service-desk:approval', decided)
    return () => window.removeEventListener('service-desk:approval', decided)
  }, [])
  const features = useFeatures()
  const assistantOn = features.data?.aiAgent === true
  useNotificationChanges(() => void approvals.refresh())
  const inTeam = location.pathname === '/work/team' || workspace.data?.teams.length !== 0
  const userNavigation: {
    label: string
    to: string
    icon: typeof LayoutDashboard
    count?: number
  }[] = [
    { label: 'My Requests', to: '/tickets', icon: Ticket },
    ...(approvals.data?.asked || location.pathname.startsWith('/approvals')
      ? [
          {
            label: 'Approvals',
            to: '/approvals',
            icon: Stamp,
            count: approvals.data?.pending,
          },
        ]
      : []),
    ...navigation[userRole].filter((item) => item.to !== '/work/team' || inTeam),
    { label: 'Help center', to: '/help', icon: BookOpen },
  ]
  const viewLabel =
    userRole === 'EMPLOYEE'
      ? 'Employee workspace'
      : userRole === 'ADMIN' || userRole === 'SUPER_ADMIN'
        ? 'Administration'
        : 'Support workspace'
  const operationalTicketId =
    /^\/(?:work|admin)\/tickets\/(\d+)$/.exec(location.pathname)?.[1]
  const employeeTicketId = /^\/tickets\/(\d+)$/.exec(location.pathname)?.[1]
  const subtaskId = /^\/work\/subtasks\/(\d+)$/.exec(location.pathname)?.[1]
  const teamId =
    /^\/admin\/organization\/teams\/(\d+)$/.exec(location.pathname)?.[1]
  const teamName = usePageName(location.pathname)
  const ticketDetail = operationalTicketId !== undefined
  const origin = workOrigin(location.state)
  const ticketOrigin =
    origin ?? (userRole === 'ADMIN' || userRole === 'SUPER_ADMIN' ? 'admin' : 'mine')
  const ticketOriginPath = workPaths[ticketOrigin]
  const pageLabel = ticketDetail ? workLabels[ticketOrigin] : location.pathname.startsWith('/profile') || location.pathname.startsWith('/settings')
    ? 'Account settings'
    : adminPages[location.pathname] ?? ([...userNavigation]
        .reverse()
        .find(
          (item) =>
            location.pathname === item.to ||
            location.pathname.startsWith(`${item.to}/`),
        )?.label ?? (location.pathname === '/notifications' ? 'Notifications' : location.pathname === '/dashboard' ? 'Dashboard' : 'Page unavailable'))
  const contextLabel = location.pathname.startsWith('/tickets') || location.pathname.startsWith('/approvals') ? 'Personal' : viewLabel
  const contextPath = userRole === 'ADMIN' || userRole === 'SUPER_ADMIN' ? '/admin' : '/dashboard'
  const breadcrumbs: Breadcrumb[] = []
  if (ticketDetail) {
    breadcrumbs.push(
      { label: contextLabel, to: contextPath },
      { label: workLabels[ticketOrigin], to: ticketOriginPath },
      { label: `Ticket #${operationalTicketId}` },
    )
  } else if (employeeTicketId) {
    breadcrumbs.push(
      { label: contextLabel, to: contextPath },
      { label: 'My Requests', to: '/tickets' },
      { label: `Ticket #${employeeTicketId}` },
    )
  } else if (subtaskId) {
    breadcrumbs.push(
      { label: contextLabel, to: contextPath },
      { label: 'Subtasks', to: '/work/subtasks' },
      { label: `Subtask #${subtaskId}` },
    )
  } else if (teamId) {
    breadcrumbs.push(
      { label: contextLabel, to: contextPath },
      { label: 'Organization', to: '/admin/organization' },
      { label: teamName ?? `Team #${teamId}` },
    )
  } else if (location.pathname === '/tickets/new') {
    breadcrumbs.push(
      { label: 'My Requests', to: '/tickets' },
      { label: 'New request' },
    )
  } else {
    if (contextLabel !== pageLabel) {
      breadcrumbs.push({ label: contextLabel, to: contextPath })
    }
    breadcrumbs.push({ label: pageLabel })
  }

  const identity = user?.displayName?.trim() || 'Account'
  const theme = useTheme()
  const admin = userRole === 'ADMIN' || userRole === 'SUPER_ADMIN'
  const itemClass = (active: boolean, mobile: boolean) =>
    cn(
      'flex items-center gap-2.5 rounded-md px-2.5 py-[7px] text-small text-muted-foreground no-underline transition-colors outline-none hover:bg-surface-2 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4 [&_svg]:shrink-0',
      mobile && 'min-h-11',
      active && 'bg-surface-3 font-medium text-foreground hover:bg-surface-3 [&_svg]:text-primary',
    )
  const renderNavigation = (mobile = false) => (
    <div className="flex h-full min-h-0 flex-col">
      <div className="sidebar-brand flex items-center justify-between gap-2 px-2.5 pb-2">
        <BrandMark />
        {mobile && (
          <Button variant="ghost" size="icon-touch" onClick={closeNavigation} aria-label="Close navigation">
            <X />
          </Button>
        )}
      </div>
      <nav className="sidebar-nav min-h-0 flex-1 overflow-y-auto" aria-label="Main navigation">
        {navigationGroups(userNavigation, admin).map((group) => (
          <div key={group.label} className="grid gap-0.5">
            <p className="m-0 px-2.5 pt-5 pb-2 text-overline text-subtle-foreground uppercase">{group.label}</p>
            {group.items.map(({ label, to, icon: Icon, count }) => {
              const badge = !!count && (
                <span
                  className="ml-auto min-w-5 rounded-full bg-primary px-1.5 text-center text-caption font-semibold text-primary-foreground"
                  aria-label={`${count} waiting`}
                >
                  {count}
                </span>
              )
              return ticketDetail ? (
                <Link
                  key={to}
                  to={to}
                  onClick={closeNavigation}
                  aria-current={to === ticketOriginPath ? 'page' : undefined}
                  className={itemClass(to === ticketOriginPath, mobile)}
                >
                  <Icon aria-hidden="true" />
                  {label}
                  {badge}
                </Link>
              ) : (
                <NavLink key={to} end={to === '/admin'} to={to} onClick={closeNavigation} className={({ isActive }) => itemClass(isActive, mobile)}>
                  <Icon aria-hidden="true" />
                  {label}
                  {badge}
                </NavLink>
              )
            })}
          </div>
        ))}
      </nav>
      {mobile && (
        <label className="mt-3 flex min-h-11 cursor-pointer items-center justify-between border-t border-border px-2.5 pt-3 text-small text-foreground sm:hidden">
          Dark theme
          <Switch aria-label="Dark theme" checked={theme === 'dark'} onCheckedChange={(on) => setTheme(on ? 'dark' : 'light')} />
        </label>
      )}
      <div className="sidebar-account mt-3 flex items-center gap-1 rounded-lg bg-surface-2 p-1">
        <NavLink
          to="/profile"
          state={{ profileReturnTo: location.pathname + location.search }}
          onClick={closeNavigation}
          className={({ isActive }) =>
            cn(
              'account-link flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-md px-1.5 text-foreground no-underline outline-none hover:bg-surface-3 focus-visible:ring-2 focus-visible:ring-ring',
              isActive && 'bg-surface-3',
            )
          }
          title={identity}
        >
          <Avatar displayName={identity} size={28} />
          <span className="account-identity min-w-0 flex-1">
            <strong className="block truncate text-small font-medium">{identity}</strong>
            <span className="sr-only">, account settings</span>
          </span>
        </NavLink>
        <Button
          variant="ghost"
          size="icon-touch"
          className="sign-out"
          title="Sign out"
          onClick={() => void logout()}
        >
          <LogOut aria-hidden="true" />
          <span className="sr-only">Sign out</span>
        </Button>
      </div>
    </div>
  )
  return (
    <div className="app-shell min-h-svh bg-background">
      <a
        href="#main-content"
        className="skip-link fixed -top-20 left-4 z-[100] rounded-md bg-primary px-3 py-3 text-label text-primary-foreground focus:top-2"
      >
        Skip to content
      </a>
      <aside
        className="desktop-sidebar fixed inset-y-0 left-0 z-20 hidden w-[248px] flex-col border-r border-border bg-card px-3 pt-5 pb-3 lg:flex"
        aria-label="Sidebar"
      >
        {renderNavigation()}
      </aside>
      {sidebarOpen && (
        <dialog
          ref={drawer}
          className="navigation-drawer fixed inset-y-0 left-0 m-0 h-svh max-h-none w-[304px] max-w-[calc(100vw-48px)] flex-col border-0 border-r border-border bg-card px-3 pt-5 pb-3 text-foreground open:flex backdrop:bg-background/70"
          aria-label="Navigation"
          onCancel={(event) => {
            event.preventDefault()
            closeNavigation()
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Tab') return
            const controls = event.currentTarget.querySelectorAll<HTMLElement>(
              'a[href], button:not(:disabled)',
            )
            const first = controls[0],
              last = controls[controls.length - 1]
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault()
              last?.focus()
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault()
              first?.focus()
            }
          }}
          onClick={(event) => {
            if (
              event.target === event.currentTarget &&
              event.clientX > event.currentTarget.getBoundingClientRect().right
            )
              closeNavigation()
          }}
        >
          {sidebarOpen && renderNavigation(true)}
        </dialog>
      )}
      <div className="app-body lg:ml-[248px]">
        <header className="app-topbar sticky top-0 z-10 flex h-14 items-center gap-3 border-b border-border bg-background px-4 lg:px-10">
          <Button
            ref={navigationTrigger}
            variant="ghost"
            size="icon-touch"
            className="navigation-trigger -ml-2 lg:hidden"
            onClick={() => setSidebarOpen(true)}
            aria-label="Open navigation"
            aria-expanded={sidebarOpen}
          >
            <Menu />
          </Button>
          <span className="min-w-0 flex-1 truncate text-body font-medium min-[601px]:hidden">{breadcrumbs.at(-1)?.label}</span>
          <nav className="workspace-context min-w-0 flex-1 overflow-hidden max-[600px]:hidden" aria-label="Breadcrumb">
            <ol className="m-0 flex list-none items-center gap-1.5 p-0 text-small whitespace-nowrap">
              {breadcrumbs.map(({ label, to }, index) => (
                <li key={`${label}-${index}`} className="flex min-w-0 items-center gap-1.5">
                  {index > 0 && <ChevronRight className="size-3.5 shrink-0 text-subtle-foreground" aria-hidden="true" />}
                  {to ? (
                    <Link
                      to={to}
                      className="truncate rounded-sm text-muted-foreground no-underline outline-none hover:text-foreground hover:underline hover:underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {label}
                    </Link>
                  ) : (
                    <span aria-current="page" className="truncate font-medium text-foreground">{label}</span>
                  )}
                </li>
              ))}
            </ol>
          </nav>
          <div className="topbar-account ml-auto flex shrink-0 items-center">
            {assistantOn && <AssistantLauncher key={`assistant-${user!.id}`} />}
            <NotificationBell key={`bell-${user!.id}`} role={userRole} />
            {userRole === 'SUPER_ADMIN' && (
              <CompanyKnowledgeReadyNotifier key={`knowledge-${user!.id}`} />
            )}
            <ThemeToggle className="max-sm:hidden" />
            <NavLink
              to="/profile"
              state={{ profileReturnTo: location.pathname + location.search }}
              className={cn(buttonVariants({ variant: 'ghost', size: 'icon-touch' }), 'max-sm:hidden')}
              aria-label="Account settings"
              title="Account settings"
            >
              <Settings aria-hidden="true" />
            </NavLink>
          </div>
        </header>
        <AnnouncementBanner key={user!.id} />
        <main id="main-content" tabIndex={-1} className="app-content mx-auto max-w-[1500px] px-3.5 py-5 outline-none sm:px-5 lg:px-10 lg:pt-8 lg:pb-10">
          <Suspense fallback={<SkeletonState variant="page" label="Loading workspace..." />}><Outlet /></Suspense>
        </main>
      </div>
    </div>
  )
}
