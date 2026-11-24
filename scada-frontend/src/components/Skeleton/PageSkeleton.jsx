import { Bone, BoneLines, BonePanel, SkeletonRegion } from './Skeleton.jsx'
import styles from './PageSkeleton.module.css'

function Heading() {
  return (
    <div className={styles.head}>
      <div className={styles.headText}>
        <Bone w={150} h={20} />
        <Bone w={230} h={11} />
      </div>
      <Bone w={72} h={28} r="var(--radius-sm)" />
    </div>
  )
}

function Dashboard() {
  return (
    <>
      <Heading />
      <div className={styles.grid}>
        {[0, 1, 2, 3].map((i) => (
          <BonePanel key={i}>
            <Bone w="40%" h={14} />
            <BoneLines lines={i % 2 ? 4 : 3} />
          </BonePanel>
        ))}
      </div>
    </>
  )
}

function Table() {
  return (
    <>
      <Heading />
      <BonePanel className={styles.table}>
        <div className={styles.toolbar}>
          <Bone w={220} h={32} />
          <Bone w={110} h={32} />
        </div>
        <div className={styles.row}>
          {[18, 26, 14, 20, 12].map((w, i) => <Bone key={i} w={`${w}%`} h={10} />)}
        </div>
        {Array.from({ length: 8 }, (_, r) => (
          <div key={r} className={styles.row}>
            {[18, 26, 14, 20, 12].map((w, i) => <Bone key={i} w={`${w - (r % 3) * 2}%`} h={12} />)}
          </div>
        ))}
      </BonePanel>
    </>
  )
}

function Canvas() {
  return (
    <>
      <Heading />
      <BonePanel className={styles.canvas}>
        <Bone w="100%" h="100%" r="var(--radius-sm)" />
      </BonePanel>
    </>
  )
}

const VARIANTS = { dashboard: Dashboard, table: Table, canvas: Canvas }

/**
 * PageSkeleton — the placeholder shown inside the app shell while a page's code loads.
 * `variant` picks the closest silhouette: 'dashboard' (default), 'table' or 'canvas'.
 */
export default function PageSkeleton({ variant = 'dashboard', bare = false }) {
  const Layout = VARIANTS[variant] ?? Dashboard
  const className = `${styles.page} ${variant === 'canvas' ? styles.pageFill : ''}`
  // `bare`: no announcement of its own, for callers that already sit inside a SkeletonRegion.
  if (bare) return <div className={`${className} ${styles.bare}`}><Layout /></div>
  return (
    <SkeletonRegion delayed className={className}>
      <Layout />
    </SkeletonRegion>
  )
}
