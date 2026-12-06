import { TicketConfigurationPage } from '@/pages/TicketConfigurationPage'
import { AnnouncementsPage } from '@/pages/AnnouncementsPage'
import { AnalyticsPage } from '@/pages/AnalyticsPage'
import { AccountSecurityPage } from '@/pages/AccountSecurityPage'
import { WorkHistoryPage } from '@/pages/WorkHistoryPage'
import { OperationalWorkspacePage } from '@/pages/OperationalWorkspacePage'
import { Navigate, Route, Routes } from 'react-router-dom'
import { lazy } from 'react'
import { AppLayout } from '@/layouts/AppLayout'
import { PublicLayout } from '@/layouts/PublicLayout'
import { ProtectedRoute } from '@/routes/ProtectedRoute'
import { DashboardPage } from '@/pages/DashboardPage'
import { NotFoundPage } from '@/pages/NotFoundPage'
import { NotificationsPage } from '@/pages/NotificationsPage'
import { UnsubscribePage } from '@/pages/UnsubscribePage'
import { ProfilePage } from '@/pages/ProfilePage'
import { EmployeeTicketsPage } from '@/pages/EmployeeTicketsPage'
import { HelpCenterPage } from '@/pages/HelpCenterPage'
import { SystemSettingsPage } from '@/pages/SystemSettingsPage'
import { HelpArticlePage } from '@/pages/HelpArticlePage'
import { HelpArticleEditorPage } from '@/pages/HelpArticleEditorPage'

const LoginPage = lazy(() =>
  import('@/pages/LoginPage').then((module) => ({ default: module.LoginPage })),
)
const SetupPage = lazy(() =>
  import('@/pages/SetupPage').then((module) => ({ default: module.SetupPage })),
)
const EmployeeTicketPage = lazy(() =>
  import('@/pages/EmployeeTicketPage').then((module) => ({
    default: module.EmployeeTicketPage,
  })),
)
const CreateTicketPage = lazy(() =>
  import('@/pages/CreateTicketPage').then((module) => ({
    default: module.CreateTicketPage,
  })),
)
const UsersPage = lazy(() =>
  import('@/pages/UsersPage').then((module) => ({ default: module.UsersPage })),
)

const OperationalTicketPage = lazy(() =>
  import('@/pages/OperationalTicketPage').then((module) => ({
    default: module.OperationalTicketPage,
  })),
)
const SubtaskPage = lazy(() =>
  import('@/pages/SubtaskPage').then((module) => ({
    default: module.SubtaskPage,
  })),
)

const AdministrationPage = lazy(() =>
  import('@/pages/AdministrationPage').then((module) => ({
    default: module.AdministrationPage,
  })),
)
const TicketRoutingPage = lazy(() =>
  import('@/pages/TicketRoutingPage').then((module) => ({
    default: module.TicketRoutingPage,
  })),
)
const CompanyKnowledgeReviewPage = lazy(() =>
  import('@/pages/CompanyKnowledgeReviewPage').then((module) => ({
    default: module.CompanyKnowledgeReviewPage,
  })),
)
const CompanyKnowledgePage = lazy(() =>
  import('@/pages/CompanyKnowledgePage').then((module) => ({
    default: module.CompanyKnowledgePage,
  })),
)
const OrganizationPage = lazy(() =>
  import('@/pages/OrganizationPage').then((module) => ({
    default: module.OrganizationPage,
  })),
)

export function AppRoutes() {
  return (
      <Routes>
        <Route element={<PublicLayout />}>
          {(['activate', 'reset-password', 'forgot-password', 'resend-activation'] as const).map(action => <Route key={action} path={`/${action}`} element={<AccountSecurityPage key={action} action={action} />} />)}
          <Route path="/login" element={<LoginPage />} />
          <Route path="/setup" element={<SetupPage />} />
          <Route path="/unsubscribe" element={<UnsubscribePage />} />
        </Route>
        <Route element={<ProtectedRoute />}>
          <Route element={<AppLayout />}>
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route
              element={<ProtectedRoute roles={['ADMIN', 'SUPER_ADMIN']} />}
            >
              <Route
                path="/users"
                element={<Navigate to="/admin/accounts" replace />}
              />
              <Route path="/admin" element={<AdministrationPage />} />
              <Route
                path="/admin/ticket-configuration"
                element={<TicketConfigurationPage />}
              />
              <Route path="/admin/accounts" element={<UsersPage />} />
              <Route
                path="/admin/announcements"
                element={<AnnouncementsPage />}
              />
              <Route
                path="/admin/organization"
                element={<OrganizationPage />}
              />
              <Route
                path="/admin/organization/teams/:teamId"
                element={<OrganizationPage />}
              />
              <Route element={<ProtectedRoute roles={['SUPER_ADMIN']} />}>
                <Route path="/admin/settings" element={<SystemSettingsPage />} />
                <Route
                  path="/admin/ticket-routing"
                  element={<TicketRoutingPage />}
                />
                <Route
                  path="/admin/company-knowledge"
                  element={<CompanyKnowledgePage />}
                />
                <Route
                  path="/admin/company-knowledge/versions/:versionId/review"
                  element={<CompanyKnowledgeReviewPage />}
                />
              </Route>
            </Route>
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="/help" element={<HelpCenterPage />} />
            <Route path="/help/:articleId" element={<HelpArticlePage />} />
            <Route element={<ProtectedRoute />}>
              <Route path="/tickets" element={<EmployeeTicketsPage />} />
              <Route path="/tickets/new" element={<CreateTicketPage />} />
              <Route
                path="/tickets/:ticketId"
                element={<EmployeeTicketPage />}
              />
            </Route>
            <Route element={<ProtectedRoute roles={['MANAGER', 'AGENT']} />}>
              <Route path="/help/new" element={<HelpArticleEditorPage />} />
              <Route path="/help/:articleId/edit" element={<HelpArticleEditorPage />} />
              <Route path="/work-history" element={<WorkHistoryPage />} />
              <Route
                path="/work/tickets"
                element={<OperationalWorkspacePage />}
              />
              <Route
                path="/work/tickets/:ticketId"
                element={<OperationalTicketPage />}
              />
              <Route
                path="/work/team"
                element={<OperationalWorkspacePage view="team" />}
              />
              <Route
                path="/work/subtasks"
                element={<OperationalWorkspacePage view="subtasks" />}
              />
              <Route
                path="/work/subtasks/:subtaskId"
                element={<SubtaskPage />}
              />
            </Route>
            <Route element={<ProtectedRoute roles={['MANAGER']} />}>
              <Route path="/analytics" element={<AnalyticsPage />} />
              <Route
                path="/work/intake"
                element={<OperationalWorkspacePage view="intake" />}
              />
            </Route>
            <Route path="/notifications" element={<NotificationsPage />} />
            <Route path="/settings" element={<Navigate to="/profile" replace />} />
          </Route>
        </Route>
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
  )
}
