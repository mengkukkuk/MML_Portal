import { useTranslation } from '@/i18n'
import { useState } from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { fetchImageDays, fetchImageFrames } from '@/api/digitalTwin'
import useBlobUrl from './useBlobUrl'
import styles from './StationPanel.module.css'

const PAGE = 24

const dayLabel = (day, t) => (day === 'flat' ? t('Loose files') : `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`)

function Thumb({ frame, active, onPick }) {
  const src = useBlobUrl(frame.thumb_url)
  return (
    <button
      type="button"
      className={`${styles.thumb} ${active ? styles.thumbActive : ''}`}
      onClick={() => onPick(frame)}
      aria-label={`${frame.name}, ${new Date(frame.taken_at).toLocaleString()}`}
      aria-pressed={active}
    >
      {src ? <img src={src} alt="" /> : <span className={styles.thumbWait} />}
    </button>
  )
}

/** Earlier pictures of one camera folder, a day at a time. Nothing here can change or delete a file. */
export default function StationHistory({ folder, pickedKey, onPick }) {
  const t = useTranslation()
  const [chosenDay, setChosenDay] = useState(null)
  const days = useQuery({ queryKey: ['twin-days', folder], queryFn: () => fetchImageDays(folder), retry: false })
  const list = days.data ?? []
  const day = chosenDay ?? list[0]?.day ?? null

  const frames = useInfiniteQuery({
    queryKey: ['twin-frames', folder, day],
    queryFn: ({ pageParam }) => fetchImageFrames(folder, { day, limit: PAGE, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, all) => {
      const seen = all.reduce((n, p) => n + p.images.length, 0)
      return seen < last.total ? seen : undefined
    },
    enabled: !!day,
    retry: false,
  })
  const items = frames.data?.pages.flatMap((p) => p.images) ?? []

  if (days.isPending) return <p className={styles.note}>{t('Loading earlier images…')}</p>
  if (days.isError) return <p className={styles.note}>{t('Earlier images could not be loaded.')}</p>
  if (list.length === 0) return <p className={styles.note}>{t('No earlier images in {folder}.', { folder })}</p>
  return (
    <div className={styles.history}>
      <label className={styles.dayPick}>
        <span>{t('Day')}</span>
        <select value={day ?? ''} onChange={(e) => setChosenDay(e.target.value)}>
          {list.map((d) => <option key={d.day} value={d.day}>{dayLabel(d.day, t)} · {d.count}</option>)}
        </select>
      </label>
      <div className={styles.grid}>
        {items.map((f) => (
          <Thumb key={`${f.day}/${f.name}`} frame={f} active={pickedKey === `${f.day}/${f.name}`} onPick={onPick} />
        ))}
      </div>
      {frames.isError && <p className={styles.note}>{t('This day could not be loaded.')}</p>}
      {frames.hasNextPage && (
        <button type="button" className={styles.link} disabled={frames.isFetchingNextPage} onClick={() => frames.fetchNextPage()}>
          {frames.isFetchingNextPage ? t('Loading…') : t('Load more')}
        </button>
      )}
    </div>
  )
}
