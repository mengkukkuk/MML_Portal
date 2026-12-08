import { useEffect, useMemo, useRef } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import ArrowBackIcon from '@mui/icons-material/ArrowBack'
import {
  fetchArchiveCameras, fetchArchiveDates, fetchArchiveSummary,
} from '@/api/cameraArchive'
import { useCameraLabels } from '@/utils/useCameraLabels'
import ArchiveGrid from './ArchiveGrid'
import { pickDate, pickSlot, pickVerdict } from './archiveModel'
import styles from './PreviousImagesPage.module.css'

const T = {
  title: 'View previous images - ดูรูปภาพย้อนหลัง',
  back: 'กลับหน้า Monitor',
  cameras: 'กล้อง',
  dates: 'วันที่',
  verdict: 'ผลตรวจ',
  slots: 'ชนิดของเสีย',
  ng: 'NG (ของเสีย)',
  ok: 'OK (ผ่าน)',
  loading: 'กำลังโหลด…',
  noCameras: 'ไม่พบโฟลเดอร์กล้องในที่เก็บภาพ',
  noDates: 'กล้องนี้ยังไม่มีภาพย้อนหลัง',
  noSlots: 'วันนี้ไม่มีภาพของเสียในหมวดนี้',
  listError: 'โหลดข้อมูลไม่สำเร็จ',
  defect: (n) => `defect_${n}`,
}

// Folder listings only change when the vision system writes a new day.
const LIST_STALE_MS = 60_000

function dayLabel(iso) {
  // 2026-10-30 -> 30/10/2026: unambiguous for the plant, no locale surprises.
  const [y, m, d] = iso.split('-')
  return `${d}/${m}/${y}`
}

/**
 * Previous days' inspection images, browsed camera → day → verdict → defect slot.
 * Every list comes straight from the folders on the image share, so a day the
 * vision system skipped is absent rather than shown empty. The selection lives
 * in the URL (cam, date, v, slot) so a view can be bookmarked or shared.
 */
export default function PreviousImagesPage() {
  const [params, setParams] = useSearchParams()
  const rootRef = useRef(null)
  const { camerasQuery } = useCameraLabels()

  const patch = (changes) => setParams((prev) => {
    const next = new URLSearchParams(prev)
    Object.entries(changes).forEach(([k, v]) => {
      if (v == null || v === '') next.delete(k)
      else next.set(k, String(v))
    })
    return next
  }, { replace: true })

  // ---- camera ---------------------------------------------------------
  const camerasQ = useQuery({
    queryKey: ['camera-archive-cameras'],
    queryFn: fetchArchiveCameras,
    staleTime: LIST_STALE_MS,
  })
  const cameras = camerasQ.data ?? []
  const wantedCam = params.get('cam')
  const code = cameras.some((c) => c.code === wantedCam) ? wantedCam : cameras[0]?.code ?? null

  // Registry names are optional decoration: the folder code is the identity.
  const nameByCode = useMemo(() => {
    const map = new Map()
    camerasQuery.data?.cameras?.forEach((c) => { if (c?.code && c?.name) map.set(c.code, c.name) })
    return map
  }, [camerasQuery.data])

  // ---- date -----------------------------------------------------------
  const datesQ = useQuery({
    queryKey: ['camera-archive-dates', code],
    queryFn: () => fetchArchiveDates(code),
    enabled: !!code,
    staleTime: LIST_STALE_MS,
  })
  const dates = datesQ.data ?? []
  const date = pickDate(dates, params.get('date'))
  const dateInfo = dates.find((d) => d.date === date) ?? null

  // ---- verdict + slot -------------------------------------------------
  const verdict = pickVerdict(dateInfo, params.get('v'))
  const summaryQ = useQuery({
    queryKey: ['camera-archive-summary', code, date],
    queryFn: () => fetchArchiveSummary(code, date),
    enabled: !!code && !!date,
    staleTime: LIST_STALE_MS,
  })
  const slots = summaryQ.data?.slots ?? []
  const wantedSlot = params.get('slot') == null ? null : Number(params.get('slot'))
  const slot = verdict === 'ng' ? pickSlot(slots, wantedSlot) : null

  // Scroll back to the top whenever the list under the grid is swapped.
  useEffect(() => { rootRef.current?.scrollIntoView?.({ block: 'start' }) }, [code, date, verdict, slot])

  const scope = date && (verdict === 'ok' || slot != null) ? { date, verdict, slot } : null
  const camLabel = nameByCode.get(code) ? `${code} · ${nameByCode.get(code)}` : code
  const gridLabel = scope
    ? `${camLabel} · ${dayLabel(date)} · ${verdict === 'ng' ? T.defect(slot) : 'OK'}`
    : ''

  let body
  if (camerasQ.isPending) body = <p className={styles.quiet}>{T.loading}</p>
  else if (camerasQ.isError) body = <p className={styles.quiet} role="alert">{T.listError}</p>
  else if (!cameras.length) body = <p className={styles.quiet}>{T.noCameras}</p>
  else if (datesQ.isPending) body = <p className={styles.quiet}>{T.loading}</p>
  else if (datesQ.isError) body = <p className={styles.quiet} role="alert">{T.listError}</p>
  else if (!dates.length) body = <p className={styles.quiet}>{T.noDates}</p>
  else if (verdict === 'ng' && summaryQ.isSuccess && !slots.length) body = <p className={styles.quiet}>{T.noSlots}</p>
  else if (!scope) body = <p className={styles.quiet}>{T.loading}</p>
  else {
    body = <ArchiveGrid code={code} scope={scope} label={gridLabel} />
  }

  return (
    <div className={styles.page} ref={rootRef}>
      <header className={styles.head}>
        <Link to="/monitor" className={styles.back} title={T.back} aria-label={T.back}>
          <ArrowBackIcon fontSize="small" />
        </Link>
        <h1 className={styles.title}>{T.title}</h1>
      </header>

      <section className={styles.filters} aria-label="filters">
        {cameras.length > 0 && (
          <div className={styles.row}>
            <span className={styles.rowLabel}>{T.cameras}</span>
            <div className={styles.chips} role="tablist" aria-label={T.cameras}>
              {cameras.map((c) => (
                <button
                  key={c.code}
                  type="button"
                  role="tab"
                  aria-selected={c.code === code}
                  className={`${styles.chip} ${c.code === code ? styles.chipOn : ''}`}
                  title={nameByCode.get(c.code) ?? c.code}
                  onClick={() => patch({ cam: c.code, date: null, v: null, slot: null })}
                >
                  {c.code}
                </button>
              ))}
            </div>
          </div>
        )}

        {dates.length > 0 && (
          <div className={styles.row}>
            <label className={styles.rowLabel} htmlFor="archive-date">{T.dates}</label>
            <select
              id="archive-date"
              className={styles.select}
              value={date ?? ''}
              onChange={(e) => patch({ date: e.target.value, v: null, slot: null })}
            >
              {dates.map((d) => (
                <option key={d.date} value={d.date}>
                  {dayLabel(d.date)}
                  {d.has_ng ? ' · NG' : ''}
                  {d.has_ok ? ' · OK' : ''}
                </option>
              ))}
            </select>
            <span className={styles.hint}>{`${dates.length} วัน`}</span>
          </div>
        )}

        {dateInfo && (
          <div className={styles.row}>
            <span className={styles.rowLabel}>{T.verdict}</span>
            <div className={styles.chips}>
              {[['ng', T.ng, dateInfo.has_ng], ['ok', T.ok, dateInfo.has_ok]].map(([v, text, has]) => (
                <button
                  key={v}
                  type="button"
                  disabled={!has}
                  aria-pressed={verdict === v}
                  className={`${styles.chip} ${verdict === v ? styles.chipOn : ''}`}
                  onClick={() => patch({ v, slot: null })}
                >
                  {text}
                  {summaryQ.data && has ? (
                    <b className={styles.count}>
                      {(v === 'ng' ? summaryQ.data.ng_total : summaryQ.data.ok_total).toLocaleString('en-US')}
                    </b>
                  ) : null}
                </button>
              ))}
            </div>
          </div>
        )}

        {verdict === 'ng' && slots.length > 0 && (
          <div className={styles.row}>
            <span className={styles.rowLabel}>{T.slots}</span>
            <div className={styles.chips}>
              {slots.map((s) => (
                <button
                  key={s.slot}
                  type="button"
                  aria-pressed={slot === s.slot}
                  className={`${styles.chip} ${slot === s.slot ? styles.chipOn : ''}`}
                  onClick={() => patch({ slot: s.slot })}
                >
                  {T.defect(s.slot)}
                  <b className={styles.count}>{s.count.toLocaleString('en-US')}</b>
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      <div className={styles.body}>{body}</div>
    </div>
  )
}
