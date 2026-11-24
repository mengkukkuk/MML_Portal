import { Bone, BoneLines, BonePanel, SkeletonRegion } from '@/components/Skeleton/Skeleton.jsx'
import { KPI_PAGE_SIZE } from './overviewModel.js'
import { readAskOpen } from './askState.js'
import styles from './AnalysisPage.module.css'

function KpiBoneCard() {
  return (
    <div className={styles.kpi} style={{ animation: 'none' }}>
      <div className={styles.kpiLabel}>
        <Bone w="78%" h={10} style={{ marginTop: 3 }} />
        <Bone w="46%" h={10} style={{ marginTop: 6 }} />
      </div>
      <div className={styles.kpiBody}>
        <Bone w="58%" h={20} />
        <Bone w="82%" h={9} />
      </div>
    </div>
  )
}

/** The KPI slide (3 x 5 two-tone cards), the brief and the triage panels, as placeholders. */
export function AnalysisMainSkeleton() {
  return (
    <SkeletonRegion className={styles.overview}>
      <BonePanel>
        <div className={styles.panelHead}>
          <Bone w={52} h={14} />
          <Bone w={110} h={10} />
        </div>
        <div className={styles.viewport}>
          <div className={styles.slide}>
            {Array.from({ length: KPI_PAGE_SIZE }, (_, i) => <KpiBoneCard key={i} />)}
          </div>
        </div>
      </BonePanel>
      <BonePanel>
        <Bone w={120} h={14} />
        <Bone w="34%" h={12} />
        <BoneLines lines={3} />
      </BonePanel>
      <BonePanel>
        <Bone w={70} h={14} />
        <BoneLines lines={2} />
      </BonePanel>
    </SkeletonRegion>
  )
}

/**
 * AnalysisSkeleton — the whole Analysis page as placeholders (title, KPI slide, panels and the
 * Ask panel or its rail), shown while the page's code loads. The data wait that follows shows
 * AnalysisMainSkeleton in the same place, so the two read as one continuous loading state.
 */
export default function AnalysisSkeleton() {
  const askOpen = readAskOpen()
  return (
    <div className={styles.page}>
      <div className={styles.head}>
        <div className={styles.skelHead}>
          <Bone w={110} h={20} />
          <Bone w={210} h={11} />
        </div>
        <Bone w={64} h={24} />
      </div>
      <div className={`${styles.layout} ${askOpen ? '' : styles.layoutClosed}`}>
        <div className={styles.main}>
          <AnalysisMainSkeleton />
        </div>
        <aside className={`${styles.side} ${askOpen ? '' : styles.sideClosed}`}>
          {askOpen ? (
            <BonePanel>
              <Bone w={90} h={14} />
              <Bone h={84} />
              <div className={styles.askRow}>
                <Bone w={140} h={36} />
                <Bone w={72} h={36} />
              </div>
            </BonePanel>
          ) : (
            <Bone w="100%" h={148} r="var(--radius)" />
          )}
        </aside>
      </div>
    </div>
  )
}
