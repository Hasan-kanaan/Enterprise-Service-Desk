import { Navigate, Route, Routes } from 'react-router-dom'
import { lazy, type ComponentType } from 'react'
import { AppLayout } from '@/layouts/AppLayout'
import { PublicLayout } from '@/layouts/PublicLayout'
import { ProtectedRoute } from '@/routes/ProtectedRoute'
import { DashboardPage } from '@/pages/DashboardPage'
import { NotFoundPage } from '@/pages/NotFoundPage'
import { useAppSelector } from '@/hooks/storeHooks'

/**
 * Every page except the dashboard loads on first visit, so people download
 * only the screens their role can open.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function page<P = any>(load: () => Promise<Record<string, unknown>>, name: string) {
  return lazy(async () => ({
    default: (await load())[name] as ComponentType<P>,
  }))
}

const ReplyTemplatesPage = page(() => import('@/pages/ReplyTemplatesPage'), 'ReplyTemplatesPage')
const ApprovalsPage = page(() => import('@/pages/ApprovalsPage'), 'ApprovalsPage')
const ApprovalPage = page(() => import('@/pages/ApprovalsPage'), 'ApprovalPage')
const LoginPage = page(() => import('@/pages/LoginPage'), 'LoginPage')
const SetupPage = page(() => import('@/pages/SetupPage'), 'SetupPage')
const AccountSecurityPage = page(() => import('@/pages/AccountSecurityPage'), 'AccountSecurityPage')
const UnsubscribePage = page(() => import('@/pages/UnsubscribePage'), 'UnsubscribePage')
const EmployeeTicketPage = page(() => import('@/pages/EmployeeTicketPage'), 'EmployeeTicketPage')
const CreateTicketPage = page(() => import('@/pages/CreateTicketPage'), 'CreateTicketPage')
const EmployeeTicketsPage = page(() => import('@/pages/EmployeeTicketsPage'), 'EmployeeTicketsPage')
const UsersPage = page(() => import('@/pages/UsersPage'), 'UsersPage')
const OperationalTicketPage = page(() => import('@/pages/OperationalTicketPage'), 'OperationalTicketPage')
const OperationalWorkspacePage = page(() => import('@/pages/OperationalWorkspacePage'), 'OperationalWorkspacePage')
const SubtaskPage = page(() => import('@/pages/SubtaskPage'), 'SubtaskPage')
const WorkHistoryPage = page(() => import('@/pages/WorkHistoryPage'), 'WorkHistoryPage')
const AdministrationPage = page(() => import('@/pages/AdministrationPage'), 'AdministrationPage')
const TicketConfigurationPage = page(() => import('@/pages/TicketConfigurationPage'), 'TicketConfigurationPage')
const AnnouncementsPage = page(() => import('@/pages/AnnouncementsPage'), 'AnnouncementsPage')
const OrganizationPage = page(() => import('@/pages/OrganizationPage'), 'OrganizationPage')
const AuditLogPage = page(() => import('@/pages/AuditLogPage'), 'AuditLogPage')
const AdminApprovalsPage = page(() => import('@/pages/AdminApprovalsPage'), 'AdminApprovalsPage')
const SystemHealthPage = page(() => import('@/pages/SystemHealthPage'), 'SystemHealthPage')
const SystemSettingsPage = page(() => import('@/pages/SystemSettingsPage'), 'SystemSettingsPage')
const TicketRoutingPage = page(() => import('@/pages/TicketRoutingPage'), 'TicketRoutingPage')
const CompanyKnowledgePage = page(() => import('@/pages/CompanyKnowledgePage'), 'CompanyKnowledgePage')
const CompanyKnowledgeReviewPage = page(() => import('@/pages/CompanyKnowledgeReviewPage'), 'CompanyKnowledgeReviewPage')
const AnalyticsPage = page(() => import('@/pages/AnalyticsPage'), 'AnalyticsPage')
const ProfilePage = page(() => import('@/pages/ProfilePage'), 'ProfilePage')
const HelpCenterPage = page(() => import('@/pages/HelpCenterPage'), 'HelpCenterPage')
const HelpArticlePage = page(() => import('@/pages/HelpArticlePage'), 'HelpArticlePage')
const HelpArticleEditorPage = page(() => import('@/pages/HelpArticleEditorPage'), 'HelpArticleEditorPage')
const NotificationsPage = page(() => import('@/pages/NotificationsPage'), 'NotificationsPage')
const TwoStepSetupPage = page(() => import('@/pages/TwoStepSetupPage'), 'TwoStepSetupPage')
const PrivacyPage = page(() => import('@/pages/PrivacyPage'), 'PrivacyPage')
const DataProtectionPage = page(() => import('@/pages/DataProtectionPage'), 'DataProtectionPage')

export function AppRoutes() {
  const user = useAppSelector((state) => state.auth.user)
  const inApp = !!user && !user.passwordChangeRequired && !user.mfaSetupRequired
  return (
      <Routes>
        <Route element={<PublicLayout />}>
          {(['activate', 'reset-password', 'forgot-password', 'resend-activation'] as const).map(action => <Route key={action} path={`/${action}`} element={<AccountSecurityPage key={action} action={action} />} />)}
          <Route path="/login" element={<LoginPage />} />
          <Route path="/setup" element={<SetupPage />} />
          <Route path="/unsubscribe" element={<UnsubscribePage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
        </Route>
        <Route element={<ProtectedRoute />}>
          {/* Outside the workspace: nothing else answers until setup is done. */}
          <Route element={<PublicLayout />}>
            <Route path="/two-step-setup" element={<TwoStepSetupPage />} />
          </Route>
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
              <Route path="/admin/settings" element={<SystemSettingsPage />} />
              <Route
                path="/admin/ticket-routing"
                element={<TicketRoutingPage />}
              />
              <Route
                path="/admin/company-knowledge"
                element={<CompanyKnowledgePage />}
              />
              <Route path="/admin/audit-log" element={<AuditLogPage />} />
              <Route path="/admin/approvals" element={<AdminApprovalsPage />} />
              {/* Read-only: admins read every ticket but change none. */}
              <Route
                path="/admin/tickets"
                element={<OperationalWorkspacePage key="admin-all" view="all" />}
              />
              <Route
                path="/admin/tickets/:ticketId"
                element={<OperationalTicketPage />}
              />
              <Route element={<ProtectedRoute roles={['SUPER_ADMIN']} />}>
                <Route
                  path="/admin/company-knowledge/versions/:versionId/review"
                  element={<CompanyKnowledgeReviewPage />}
                />
                <Route path="/admin/system-health" element={<SystemHealthPage />} />
                <Route path="/admin/data-protection" element={<DataProtectionPage />} />
              </Route>
            </Route>
            <Route path="/profile/:section?" element={<ProfilePage />} />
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
              <Route path="/help/from-ticket/:ticketId" element={<HelpArticleEditorPage />} />
              <Route path="/help/:articleId/edit" element={<HelpArticleEditorPage />} />
              <Route path="/work-history" element={<WorkHistoryPage />} />
              <Route path="/work/templates" element={<ReplyTemplatesPage />} />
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
                element={<OperationalWorkspacePage key="team" view="team" />}
              />
              <Route
                path="/work/unassigned"
                element={<OperationalWorkspacePage key="unassigned" view="unassigned" />}
              />
              <Route path="/work/intake" element={<Navigate to="/work/unassigned" replace />} />
              <Route
                path="/work/subtasks"
                element={<OperationalWorkspacePage view="subtasks" />}
              />
              <Route
                path="/work/all"
                element={<OperationalWorkspacePage key="all" view="all" />}
              />
              <Route
                path="/work/subtasks/:subtaskId"
                element={<SubtaskPage />}
              />
            </Route>
            <Route element={<ProtectedRoute roles={['MANAGER', 'SUPER_ADMIN']} />}>
              <Route path="/analytics" element={<AnalyticsPage />} />
            </Route>
            <Route path="/notifications" element={<NotificationsPage />} />
            <Route path="/approvals" element={<ApprovalsPage />} />
            <Route path="/approvals/:ticketId" element={<ApprovalPage />} />
            <Route path="/settings" element={<Navigate to="/profile" replace />} />
          </Route>
        </Route>
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route element={inApp ? <AppLayout /> : <PublicLayout />}>
          <Route path="*" element={<NotFoundPage signedIn={!!user} />} />
        </Route>
      </Routes>
  )
}
