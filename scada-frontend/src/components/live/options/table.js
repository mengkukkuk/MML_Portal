import { fmtValue } from './shared'

/**
 * Table — not an ECharts option; returns the plain row-model LivePanel.jsx
 * renders as an MUI Table (one value column per series, most recent readings
 * first). Mirrors the `tableRows` computed in LivePanel.vue.
 */
export default function buildTableRows(seriesList, opts = {}) {
  const max = Math.max(1, Number(opts.maxRows ?? 10))
  // Each series' readings newest first, as [time, printed text]. A NULL row is
  // never a plotted point, so when the panel prints a word for NULL
  // (options.null_display) that word is put on top as the newest reading.
  const cols = seriesList.map((s) => {
    const list = s.points.map(([t, v]) => [t, fmtValue(v, opts.decimals, s.labels)]).reverse()
    if (s.nullText != null) list.unshift([new Date(s.latest?.ts ?? Date.now()).getTime(), s.nullText])
    return list
  })
  const longest = cols.reduce((m, list) => Math.max(m, list.length), 0)
  const rows = []
  for (let k = 0; k < Math.min(max, longest); k++) {
    const cells = cols.map((list) => (list[k] ? list[k][1] : '—'))
    const first = cols.find((list) => list[k])
    rows.push({ t: new Date(first[k][0]).toLocaleTimeString(), cells })
  }
  return rows
}
