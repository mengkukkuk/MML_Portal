import { Bone, SkeletonRegion } from './Skeleton.jsx'
import PageSkeleton from './PageSkeleton.jsx'
import styles from './ShellSkeleton.module.css'

const NAV_WIDTHS = [58, 44, 66, 52, 60, 48, 64, 56]

/**
 * ShellSkeleton — the whole signed-in layout as placeholders (sidebar + page), shown while the
 * app opens and the saved session is being restored. Mirrors layouts/AppShell so the real
 * shell replaces it without the layout moving.
 */
export function ShellSkeleton() {
  return (
    <SkeletonRegion className={styles.shell}>
      <aside className={styles.aside} aria-hidden="true">
        <div className={styles.heading}>
          <Bone w={28} h={28} r="var(--radius-sm)" />
          <div className={styles.headingText}>
            <Bone w={84} h={13} />
            <Bone w={52} h={9} />
          </div>
        </div>
        <div className={styles.nav}>
          {NAV_WIDTHS.map((w, i) => (
            <div key={i} className={styles.navItem}>
              <Bone w={20} h={20} r="var(--radius-sm)" />
              <Bone w={`${w}%`} h={11} />
            </div>
          ))}
        </div>
        <div className={styles.account}>
          <Bone w={34} h={34} r="999px" />
          <div className={styles.headingText}>
            <Bone w={90} h={11} />
            <Bone w={60} h={9} />
          </div>
        </div>
      </aside>
      <div className={styles.content}>
        <PageSkeleton bare />
      </div>
    </SkeletonRegion>
  )
}

/** AuthSkeleton — the sign-in card as placeholders, for /login and /reset-password. */
export function AuthSkeleton() {
  return (
    <SkeletonRegion className={styles.auth}>
      <div className={styles.card} aria-hidden="true">
        <div className={styles.brand}>
          <Bone w={96} h={96} r="999px" />
          <Bone w={110} h={14} />
        </div>
        <div className={styles.form}>
          <Bone w={150} h={18} />
          <Bone h={44} />
          <Bone h={44} />
          <Bone h={40} />
        </div>
      </div>
    </SkeletonRegion>
  )
}
