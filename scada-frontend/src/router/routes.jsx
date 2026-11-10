import { lazy, Suspense } from 'react'
import { createBrowserRouter, Navigate } from 'react-router-dom'
import RequireAuth from './RequireAuth.jsx'
import AppShell from '../layouts/AppShell.jsx'

// Icon mapping from the old Vue route `meta.icon` strings (Element Plus icon
// names) to MUI icons, per-path imported — a barrel import pulls ~11k
// modules through Vite's optimizer and makes cold start take 30-60s.
// Odometer → SpeedOutlined, Cpu → MemoryOutlined, WarningFilled → WarningRounded,
// VideoPlay → PlayCircleOutlined, List → ListAltOutlined, Setting → SettingsOutlined,
// User → PersonOutlined.
import SpeedOutlined from '@mui/icons-material/SpeedOutlined'
import MemoryOutlined from '@mui/icons-material/MemoryOutlined'
import WarningRounded from '@mui/icons-material/WarningRounded'
import PlayCircleOutlined from '@mui/icons-material/PlayCircleOutlined'
import ListAltOutlined from '@mui/icons-material/ListAltOutlined'
import SettingsOutlined from '@mui/icons-material/SettingsOutlined'
import PersonOutlined from '@mui/icons-material/PersonOutlined'
import AccountTreeOutlined from '@mui/icons-material/AccountTreeOutlined'
import AssessmentOutlined from '@mui/icons-material/AssessmentOutlined'
import InsightsOutlined from '@mui/icons-material/InsightsOutlined'

const LoginPage = lazy(() => import('../pages/LoginPage.jsx'))
const ResetPasswordPage = lazy(() => import('../pages/ResetPasswordPage.jsx'))
const APPage = lazy(() => import('../pages/ap/APPage.jsx'))
const DevicesPage = lazy(() => import('../pages/DevicesPage.jsx'))
const AlarmsPage = lazy(() => import('../pages/AlarmsPage.jsx'))
const LivePage = lazy(() => import('../pages/live/LivePage.jsx'))
const MonitorPage = lazy(() => import('../pages/monitor/MonitorPage.jsx'))
const EventPage = lazy(() => import('../pages/EventPage.jsx'))
const ReportPage = lazy(() => import('../pages/reports/ReportPage.jsx'))
const ReportBuilderPage = lazy(() => import('../pages/reports/ReportBuilderPage.jsx'))
const SettingsPage = lazy(() => import('../pages/SettingsPage.jsx'))
const AccountsPage = lazy(() => import('../pages/AccountsPage.jsx'))
const AnalysisPage = lazy(() => import('../pages/AnalysisPage.jsx'))
const NotFoundPage = lazy(() => import('../pages/NotFoundPage.jsx'))

// Wraps a lazily-loaded page component in a Suspense boundary. fallback is
// intentionally null (not a spinner) — page chunks are small and this keeps
// route transitions from flashing a loading state on a fast connection.
function page(Component) {
  return (
    <Suspense fallback={null}>
      <Component />
    </Suspense>
  )
}

export const router = createBrowserRouter(
  [
    {
      // Root guard — reproduces Vue's single global `router.beforeEach`.
      // See RequireAuth.jsx for the auth/role/login-redirect logic.
      element: <RequireAuth />,
      children: [
        { path: '/login', element: page(LoginPage), handle: { isLoginRoute: true } },
        { path: '/reset-password', element: page(ResetPasswordPage) },
        {
          path: '/',
          element: <AppShell />,
          handle: { requiresAuth: true },
          children: [
            {
              // Landing page — bare '/' now lands on Monitor instead of A&P.
              index: true,
              element: <Navigate to="monitor" replace />,
            },
            {
              path: 'ap',
              element: page(APPage),
              handle: { title: 'A&P', icon: SpeedOutlined },
            },
            {
              path: 'devices',
              element: page(DevicesPage),
              handle: { title: 'Devices', icon: MemoryOutlined },
            },
            {
              path: 'alarms',
              element: page(AlarmsPage),
              handle: { title: 'Alarms', icon: WarningRounded },
            },
            {
              path: 'live',
              element: page(LivePage),
              handle: { title: 'Live', icon: PlayCircleOutlined },
            },
            {
              path: 'monitor',
              element: page(MonitorPage),
              handle: { title: 'Monitor', icon: AccountTreeOutlined },
            },
            {
              path: 'analysis',
              element: page(AnalysisPage),
              handle: { title: 'Analysis', icon: InsightsOutlined },
            },
            {
              path: 'events',
              element: page(EventPage),
              handle: { title: 'Events', icon: ListAltOutlined },
            },
            // Bare /reports redirects to whichever template is flagged default;
            // the :templateId form is the canonical, shareable URL.
            {
              path: 'reports',
              element: page(ReportPage),
              handle: { title: 'Reports', icon: AssessmentOutlined },
            },
            {
              path: 'reports/new',
              element: page(ReportBuilderPage),
              handle: { title: 'New Report', requiresRole: 'admin' },
            },
            {
              path: 'reports/:templateId',
              element: page(ReportPage),
              handle: { title: 'Reports', icon: AssessmentOutlined },
            },
            {
              path: 'reports/:templateId/edit',
              element: page(ReportBuilderPage),
              handle: { title: 'Edit Report', requiresRole: 'admin' },
            },
            {
              path: 'settings',
              element: page(SettingsPage),
              handle: { title: 'Settings', icon: SettingsOutlined },
            },
            {
              path: 'accounts',
              element: page(AccountsPage),
              handle: { title: 'Accounts', icon: PersonOutlined, requiresRole: 'admin' },
            },
            // Network access now lives inside Accounts (toggle: Users / Access);
            // keep the old URL working for bookmarks.
            {
              path: 'access',
              element: <Navigate to="/accounts?view=access" replace />,
            },
          ],
        },
        // Catch-all — intentionally NOT nested under AppShell and carries no
        // requiresAuth handle, matching the old top-level
        // `/:pathMatch(.*)*` route (renders outside the authenticated shell,
        // reachable regardless of login state).
        { path: '*', element: page(NotFoundPage) },
      ],
    },
  ],
  { basename: import.meta.env.BASE_URL },
)
