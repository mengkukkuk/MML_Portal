import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import TwinSubShell from './TwinSubShell'
import alertsFixture from './alertsFixture'
import { alertRows, inspectTarget } from './alertsModel'
import useTwinSelection from './useTwinSelection'
import styles from './AlertsMock.module.css'

/**
 * Alerts (/digital-twin/alerts) — a MOCK, laid out like the MERLIC alert list so the shape can be
 * judged before the real thing is built. It shows sample rows from a local file: nothing here
 * reads or writes the API. Live alarms stay on the Alarms page.
 */
export default function AlertsMockPage() {
  const sel = useTwinSelection()
  const rows = useMemo(() => alertRows(alertsFixture, Date.parse('2026-12-18T10:00:00+07:00')), [])
  return (
    <TwinSubShell title="Alerts" active="alerts" layoutId={sel.layoutId} lineCode={sel.line?.code}>
      <div className={styles.banner} role="note">
        <strong>Preview — sample data.</strong> These rows are not real alerts.{' '}
        <Link to="/alarms">Open live alarms</Link>
      </div>
      <div className={styles.wrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Alert</th><th scope="col">Station</th><th scope="col">Time</th>
              <th scope="col">Level</th><th scope="col">Device</th><th scope="col">Status</th><th scope="col"><span className={styles.sr}>Action</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td><strong>{r.title}</strong><span className={styles.detail}>{r.detail}</span></td>
                <td>{r.station} · {r.stationName}</td>
                <td className={styles.num}>{r.timeLabel}<span className={styles.detail}>{r.agoLabel}</span></td>
                <td><span className={`${styles.level} ${r.level === 'critical' ? styles.crit : styles.warn}`}>{r.levelLabel}</span></td>
                <td>{r.deviceLabel}</td>
                <td>{r.statusLabel}</td>
                <td>
                  <Link className={styles.inspect} to={inspectTarget(r, sel.layoutId, sel.line?.code)}>Inspect 3D</Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </TwinSubShell>
  )
}
