import { useEffect, useMemo, useRef } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import ArrowBackIcon from '@mui/icons-material/ArrowBack'
import {
  fetchArchiveCameras, fetchArchiveDates, fetchArchiveSummary,
} from '@/api/cameraArchive'
import { useTranslation } from '@/i18n'
import { useCameraLabels } from '@/utils/useCameraLabels'
import ArchiveGrid from './ArchiveGrid'
import {
  NO_LOCATION, groupByLocation, pickDate, pickLocation, pickSlot, pickVerdict,
} from './archiveModel'
import styles from './PreviousImagesPage.module.css'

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
  const tr = useTranslation()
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
  const allCameras = camerasQ.data ?? []

  // Location = the trailing -NN of the folder name (CAM001-13 -> 13). The filter
  // narrows the camera row; the selected camera always belongs to it.
  const groups = useMemo(() => groupByLocation(allCameras), [allCameras])
  const loc = pickLocation(groups, params.get('loc'))
  const cameras = (loc === 'all' ? groups : groups.filter((g) => g.loc === loc)).flatMap((g) => g.cameras)
  const wantedCam = params.get('cam')
  const code = cameras.some((c) => c.code === wantedCam) ? wantedCam : cameras[0]?.code ?? null
  const locationName = (tag) => (tag === NO_LOCATION ? tr('No location tag') : tr('Location {tag}', { tag }))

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
    ? `${camLabel} · ${dayLabel(date)} · ${verdict === 'ng' ? `defect_${slot}` : 'OK'}`
    : ''

  let body
  if (camerasQ.isPending) body = <p className={styles.quiet}>{tr('Loading…')}</p>
  else if (camerasQ.isError) body = <p className={styles.quiet} role="alert">{tr('Could not load the data')}</p>
  else if (!cameras.length) body = <p className={styles.quiet}>{tr('No camera folders found in the image store')}</p>
  else if (datesQ.isPending) body = <p className={styles.quiet}>{tr('Loading…')}</p>
  else if (datesQ.isError) body = <p className={styles.quiet} role="alert">{tr('Could not load the data')}</p>
  else if (!dates.length) body = <p className={styles.quiet}>{tr('No previous images for this camera yet')}</p>
  else if (verdict === 'ng' && summaryQ.isSuccess && !slots.length) body = <p className={styles.quiet}>{tr('No defect images in this category on this day')}</p>
  else if (!scope) body = <p className={styles.quiet}>{tr('Loading…')}</p>
  else {
    body = <ArchiveGrid code={code} scope={scope} label={gridLabel} />
  }

  return (
    <div className={styles.page} ref={rootRef}>
      <header className={styles.head}>
        <Link to="/monitor" className={styles.back} title={tr('Back to Monitor')} aria-label={tr('Back to Monitor')}>
          <ArrowBackIcon fontSize="small" />
        </Link>
        <h1 className={styles.title}>View previous images - ดูรูปภาพย้อนหลัง</h1>
      </header>

      <section className={styles.filters} aria-label="filters">
        {groups.length > 0 && (
          <div className={styles.row}>
            <label className={styles.rowLabel} htmlFor="archive-location">{tr('Location')}</label>
            <select
              id="archive-location"
              className={styles.select}
              value={loc}
              onChange={(e) => patch({
                loc: e.target.value === 'all' ? null : e.target.value, cam: null, date: null, v: null, slot: null,
              })}
            >
              <option value="all">{tr('All locations')}</option>
              {groups.map((g) => (
                <option key={g.loc} value={g.loc}>{`${locationName(g.loc)} (${g.cameras.length})`}</option>
              ))}
            </select>
          </div>
        )}

        {cameras.length > 0 && (
          <div className={styles.row}>
            <span className={styles.rowLabel}>{tr('Camera')}</span>
            {/* Grouped under a heading per location only while several locations are on show. */}
            <div className={styles.groups} role="tablist" aria-label={tr('Camera')}>
              {(loc === 'all' ? groups : [{ loc, cameras }]).map((g) => (
                <div key={g.loc} className={styles.group}>
                  {loc === 'all' && groups.length > 1 && (
                    <span className={styles.groupLabel}>{locationName(g.loc)}</span>
                  )}
                  <div className={styles.chips}>
                    {g.cameras.map((c) => (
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
              ))}
            </div>
          </div>
        )}

        {dates.length > 0 && (
          <div className={styles.row}>
            <label className={styles.rowLabel} htmlFor="archive-date">{tr('Date')}</label>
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
            <span className={styles.hint}>{tr('{count} days', { count: dates.length })}</span>
          </div>
        )}

        {dateInfo && (
          <div className={styles.row}>
            <span className={styles.rowLabel}>{tr('Result')}</span>
            <div className={styles.chips}>
              {[['ng', tr('NG (defect)'), dateInfo.has_ng], ['ok', tr('OK (passed)'), dateInfo.has_ok]].map(([v, text, has]) => (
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
            <span className={styles.rowLabel}>{tr('Defect type')}</span>
            <div className={styles.chips}>
              {slots.map((s) => (
                <button
                  key={s.slot}
                  type="button"
                  aria-pressed={slot === s.slot}
                  className={`${styles.chip} ${slot === s.slot ? styles.chipOn : ''}`}
                  onClick={() => patch({ slot: s.slot })}
                >
                  {`defect_${s.slot}`}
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
