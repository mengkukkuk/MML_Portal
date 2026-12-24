import { useTranslation } from '@/i18n'
import { useLocation, useNavigate } from 'react-router-dom'
import List from '@mui/material/List'
import ListItemButton from '@mui/material/ListItemButton'
import ListItemIcon from '@mui/material/ListItemIcon'
import ListItemText from '@mui/material/ListItemText'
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
import DashboardOutlined from '@mui/icons-material/DashboardOutlined'
import ViewInArOutlined from '@mui/icons-material/ViewInArOutlined'
import { useAuthStore } from '@/stores/auth'
import { useLicenseStore } from '@/stores/license'
import MmlLogo from '@/components/MmlLogo/MmlLogo.jsx'
import SidebarHeading from './SidebarHeading.jsx'
import SidebarAccount from './SidebarAccount.jsx'
import { useAlarmStatus } from './useAlarmStatus.js'
import styles from './AppSidebar.module.css'

// External web app opened in a new tab. Baked in at build time; the entry is
// left out when VITE_OVERVIEW_URL is empty.
const OVERVIEW_URL = (import.meta.env.VITE_OVERVIEW_URL || '').trim()
const EXTERNAL_ITEMS = OVERVIEW_URL
  ? [{ path: '/overview', title: 'Overview', Icon: DashboardOutlined, href: OVERVIEW_URL }]
  : []

// Nav items ported 1:1 from AppSidebar.vue's `items` computed
const BASE_ITEMS = [
  ...EXTERNAL_ITEMS,
  { path: '/monitor', title: 'Monitor', Icon: AccountTreeOutlined },
  { path: '/live', title: 'Live', Icon: PlayCircleOutlined },
  { path: '/digital-twin', title: 'Digital Twin', Icon: ViewInArOutlined },
  { path: '/analysis', title: 'Analysis', Icon: InsightsOutlined },
  { path: '/reports', title: 'Reports', Icon: AssessmentOutlined },
  //{ path: '/ap', title: 'A&P', Icon: SpeedOutlined },
  { path: '/events', title: 'Events', Icon: ListAltOutlined },
  { path: '/alarms', title: 'Alarms', Icon: WarningRounded },
  //{ path: '/devices', title: 'Devices', Icon: MemoryOutlined },
  { path: '/settings', title: 'Settings', Icon: SettingsOutlined },
]

const ADMIN_ONLY = ['/overview', '/settings']

/**
 * AppSidebar — collapsible left navigation rendered inside AppShell, and the
 * only app chrome: there is no header bar. Top to bottom it carries the page
 * heading (collapse toggle, page title, clock), the navigation, the account
 * button (data sources, language, refresh, password, sign out — see
 * SidebarAccount) and the "Powered by" mark.
 * Navigation items are role-aware: the Overview, Settings and Accounts links
 * are only shown to admin users. While any selected source has a tag in alarm,
 * the Alarms entry carries a red "!" badge. Props: collapsed (Boolean) — when
 * true, hides text labels; onToggle() — requests collapse/expand from AppShell.
 */
export default function AppSidebar({ collapsed, onToggle }) {
  const tr = useTranslation()
  const location = useLocation()
  const navigate = useNavigate()
  const role = useAuthStore((s) => s.user?.role ?? null)
  // Not a security boundary — the backend gate (require_entitlement("reports"))
  // is authoritative. This just avoids showing a nav entry that would 403.
  const hasReports = useLicenseStore((s) => s.hasFeature('reports'))
  const hasAlarm = useAlarmStatus()

  const activeIndex = '/' + (location.pathname.split('/')[1] || '')

  const visibleItems = BASE_ITEMS.filter((i) => (
    (i.path !== '/reports' || hasReports) && (role === 'admin' || !ADMIN_ONLY.includes(i.path))
  ))

  const items =
    role === 'admin'
      ? [
          ...visibleItems,
          { path: '/accounts', title: 'Accounts', Icon: PersonOutlined },
        ]
      : visibleItems

  return (
    <div className={styles.sidebar}>
      <SidebarHeading collapsed={collapsed} onToggle={onToggle} />
      <List className={styles.menu} disablePadding>
        {items.map((item) => {
          const active = activeIndex === item.path
          const alarming = hasAlarm && item.path === '/alarms'
          const label = alarming
            ? `${tr(item.title)} — ${tr('Active alarm')}`
            : tr(item.title)
          const badge = alarming && (
            <span className={styles.alarmBadge} aria-hidden="true">!</span>
          )
          return (
            <ListItemButton
              key={item.path}
              className={`${styles.menuItem} ${active ? styles.menuItemActive : ''}`}
              selected={active}
              aria-label={label}
              title={collapsed ? label : alarming ? tr('Active alarm') : undefined}
              {...(item.href
                ? { component: 'a', href: item.href, target: '_blank', rel: 'noopener noreferrer' }
                : { onClick: () => navigate(item.path) })}
            >
              <ListItemIcon className={styles.menuIcon}>
                <span className={styles.menuGlyph}>
                  <item.Icon fontSize="small" />
                  {collapsed && badge}
                </span>
              </ListItemIcon>
              {!collapsed && (
                <ListItemText
                  primary={
                    <span className={styles.menuLabel}>
                      {tr(item.title)}
                      {badge}
                    </span>
                  }
                />
              )}
            </ListItemButton>
          )
        })}
      </List>
      <div className={styles.accountSlot}>
        <SidebarAccount collapsed={collapsed} />
      </div>
      <div
        className={`${styles.poweredBy} ${collapsed ? styles.poweredByCollapsed : ''}`}
        title={tr("Powered by Engineering Off-Site")}
        aria-label={collapsed ? tr("Powered by Engineering Off-Site") : undefined}
      >
        <MmlLogo className={styles.poweredLogo} orbitClassName={styles.poweredOrbit} />
        {!collapsed && (
          <div className={styles.poweredCopy}>
            <span className={styles.poweredCaption}>{tr("Powered by")}</span>
            <span className={styles.poweredName}>Engineering Off-Site</span>
          </div>
        )}
      </div>
    </div>
  )
}
