import { useTranslation } from '@/i18n'
import FullscreenExitOutlined from '@mui/icons-material/FullscreenExitOutlined'
import FullscreenOutlined from '@mui/icons-material/FullscreenOutlined'
import { Link } from 'react-router-dom'
import { useAuthStore } from '@/stores/auth'
import useTwinFullscreen from './useTwinFullscreen'
import { twinPath } from './twinLinks'
import styles from './DigitalTwin.module.css'

export const SUB_PAGES = [
  { id: 'stations', label: 'Live Stations' },
  { id: 'alerts', label: 'Alerts' },
  { id: 'setup', label: 'Config & setup' },
]

/**
 * The frame of a twin sub-page: a way back to the 3D line, the title, and the three
 * sections side by side (the open one marked). Carries the scene so back and forth keep it.
 * `wall` also offers full screen, for a page meant to stay on a control-room screen.
 */
export default function TwinSubShell({ title, active, layoutId, lineCode, wall = false, children }) {
  const t = useTranslation()
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin')
  const { fullscreen, toggleFullscreen } = useTwinFullscreen()
  return (
    <div className={styles.page}>
      <div className={styles.bar}>
        <Link className={styles.button} to={twinPath('line', layoutId, lineCode)}>{t('← 3D line')}</Link>
        <h2 className={styles.subTitle}>{t(title)}</h2>
        <span className={styles.spacer} />
        <nav className={styles.pageLinks} aria-label={t('Digital twin pages')}>
          {SUB_PAGES.map((p) => (p.id === 'setup' && !isAdmin ? (
            <button key={p.id} type="button" className={styles.button} disabled title={t('Admins only')}>{t(p.label)}</button>
          ) : (
            <Link
              key={p.id}
              className={`${styles.button} ${p.id === active ? styles.buttonOn : ''}`}
              to={twinPath(p.id, layoutId, lineCode)}
              aria-current={p.id === active ? 'page' : undefined}
            >
              {t(p.label)}
            </Link>
          )))}
        </nav>
        {(fullscreen || (wall && document.fullscreenEnabled)) && (
          <button type="button" className={styles.iconButton} onClick={toggleFullscreen}
            title={t(fullscreen ? 'Leave full screen (Esc)' : 'Full screen')} aria-label={t(fullscreen ? 'Leave full screen (Esc)' : 'Full screen')}>
            {fullscreen ? <FullscreenExitOutlined fontSize="small" /> : <FullscreenOutlined fontSize="small" />}
          </button>
        )}
      </div>
      <div className={styles.subBody}>{children}</div>
    </div>
  )
}
