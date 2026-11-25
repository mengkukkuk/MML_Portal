import ExcelJS from 'exceljs'
import { fetchBatchProduction, fetchReportLogs } from '@/api/reports'
import { exportColumns, exportRows, filterByLocation } from '@/components/report/batchProduction'
import { fmtPeriod, isMultiSource } from '@/components/report/reportFormat'
import { describeRange, resolveRange } from '@/components/report/reportRange'
import { groupDigits } from '@/utils/numberFormat'

/**
 * Builds the xlsx export: Summary, Defect Reasons, Defects Over Time, Quality
 * Exceptions, Batch Production Summary, Batch Matrix, Camera x Defect, Defect
 * Batch Log — each sheet only when the report carried that projection (the
 * batch summary: when the template has the block).
 *
 * Headers and sheet names follow the viewer's interface language (`tr`);
 * data — camera names, defect labels — is written exactly as the plant stores
 * it.
 *
 * Every sheet is topped with the same provenance banner — window and
 * generation time. Once a spreadsheet leaves the app it loses all the context
 * the UI provided, so the banner is the only thing that travels with it.
 *
 * Times are written as text in server-local form rather than as Excel date
 * serials, because Excel would reinterpret them in the reader's own timezone —
 * the exact confusion the naive-local decision exists to avoid.
 */

const EXPORT_ROW_CAP = 100_000

const TITLE_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF111A2C' } }
const HEADER_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F2C48' } }

function fmtTs(value) {
  if (!value) return ''
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return String(value)
  const pad = (n) => String(n).padStart(2, '0')
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  )
}

const pct = (value) => (value == null ? null : Number(value.toFixed(2)))

/** Excel refuses these in a sheet name, and caps it at 31 characters. */
function sheetName(name) {
  return name.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31)
}

/** Banner + column headers. Returns the row index the data should start on. */
function startSheet(sheet, columns, meta) {
  sheet.mergeCells(1, 1, 1, columns.length)
  const title = sheet.getCell(1, 1)
  title.value = `${meta.templateName} — ${meta.rangeLabel}`
  title.font = { bold: true, size: 13, color: { argb: 'FFE6EDF7' } }
  title.fill = TITLE_FILL

  sheet.mergeCells(2, 1, 2, columns.length)
  const note = sheet.getCell(2, 1)
  note.value = meta.tr('Generated {at} (plant server local time) · {count} cameras', {
    at: fmtTs(meta.generatedAt), count: meta.cameraCount,
  })
  note.font = { size: 9, italic: true, color: { argb: 'FF8A99B3' } }
  note.fill = TITLE_FILL
  note.alignment = { wrapText: true }
  sheet.getRow(2).height = 26

  const headerRow = sheet.getRow(4)
  headerRow.values = columns.map((c) => meta.tr(c.header))
  headerRow.font = { bold: true, color: { argb: 'FFE6EDF7' } }
  headerRow.eachCell((cell) => {
    cell.fill = HEADER_FILL
  })
  sheet.columns = columns.map((c) => ({ key: c.key, width: c.width ?? 16 }))
  sheet.views = [{ state: 'frozen', ySplit: 4 }]
  return 5
}

function addRows(sheet, startRow, columns, rows) {
  rows.forEach((row, i) => {
    const r = sheet.getRow(startRow + i)
    r.values = columns.map((c) => row[c.key] ?? null)
  })
}

function buildSummary(wb, result, meta) {
  const sheet = wb.addWorksheet(sheetName(meta.tr('Summary')))
  // A spreadsheet has no tooltip to fall back on: with two plants selected,
  // `Line 1 / CAM01` appears twice with different numbers and nothing on the
  // row says which is which. The column only appears when it is needed, so
  // single-plant exports keep the layout people already have macros against.
  const multi = isMultiSource(result.cameras ?? [])
  const columns = [
    ...(multi ? [{ header: 'Source', key: 'datasource_name', width: 20 }] : []),
    { header: 'Line', key: 'location', width: 16 },
    { header: 'Camera', key: 'name', width: 20 },
    { header: 'Inspected', key: 'inspected', width: 14 },
    { header: 'Defects', key: 'defects', width: 12 },
    { header: 'Defect rate (%)', key: 'defect_rate', width: 16 },
    { header: 'Batches', key: 'batches', width: 12 },
    { header: 'Defects / batch', key: 'per_batch', width: 16 },
    { header: 'Worst defect', key: 'worst_defect', width: 24 },
    { header: 'Last seen', key: 'last_seen', width: 20 },
    { header: 'Status', key: 'status', width: 14 },
  ]
  const start = startSheet(sheet, columns, meta)

  const toRow = (c) => ({
    datasource_name: c.datasource_name ?? '',
    location: c.location ?? '',
    name: c.name ?? c.code ?? '',
    // Blank, not 0, when the source has no inspected count.
    inspected: c.inspected ?? null,
    defects: c.defects ?? 0,
    defect_rate: pct(c.defect_rate_pct),
    batches: c.batches ?? 0,
    per_batch: c.defects_per_batch == null ? null : Number(c.defects_per_batch.toFixed(2)),
    worst_defect: c.worst_defect ?? '',
    last_seen: fmtTs(c.last_seen),
    status: c.status ?? '',
  })

  const rows = (result.cameras ?? []).map(toRow)
  const t = result.totals
  if (t) {
    rows.push({
      ...toRow(t),
      datasource_name: '',
      location: meta.tr('ALL'),
      name: meta.tr('{count} cameras', { count: t.camera_count }),
      worst_defect: t.top_defect ?? '',
      last_seen: '',
      status: '',
    })
  }
  addRows(sheet, start, columns, rows)

  if (t) {
    const totalRow = sheet.getRow(start + rows.length - 1)
    totalRow.font = { bold: true }
  }
}

function buildPareto(wb, result, meta) {
  const rows = result.defect_reasons ?? []
  if (!rows.length) return
  const sheet = wb.addWorksheet(sheetName(meta.tr('Defect Reasons')))
  const columns = [
    { header: 'Rank', key: 'rank', width: 8 },
    { header: 'Defect', key: 'defect', width: 46 },
    { header: 'Count', key: 'count', width: 14 },
    { header: 'Batches', key: 'batches', width: 14 },
    { header: 'Cumulative (%)', key: 'cumulative', width: 16 },
  ]
  const start = startSheet(sheet, columns, meta)
  addRows(
    sheet, start, columns,
    rows.map((r, i) => ({
      rank: i + 1,
      defect: r.defect === 'Other' ? meta.tr('Other') : r.defect,
      count: r.count,
      batches: r.batches,
      cumulative: r.cumulative_pct == null ? null : Number(r.cumulative_pct.toFixed(2)),
    })),
  )
}

function buildExceptions(wb, result, meta) {
  const exceptions = result.quality_exceptions
  if (!exceptions) return
  const sheet = wb.addWorksheet(sheetName(meta.tr('Quality Exceptions')))
  const columns = [
    { header: 'Camera', key: 'camera', width: 40 },
    { header: 'Severity', key: 'severity', width: 14 },
    { header: 'Defect rate (%)', key: 'rate', width: 16 },
  ]
  const start = startSheet(sheet, columns, meta)

  const rows = [
    ...Object.entries(exceptions.by_severity ?? {}).map(([severity, count]) => ({
      camera: `— all ${severity} cameras —`,
      severity,
      rate: count,
    })),
    ...(exceptions.top ?? []).map((c) => ({
      camera: `${c.location ?? '—'} / ${c.name ?? c.code ?? '—'}`,
      severity: c.severity,
      rate: pct(c.defect_rate_pct),
    })),
  ]
  addRows(sheet, start, columns, rows)
}

function buildTrend(wb, result, meta) {
  const rows = result.defect_trend ?? []
  if (!rows.length) return
  const sheet = wb.addWorksheet(sheetName(meta.tr('Defects Over Time')))
  const bucket = result.window?.bucket
  const columns = [
    { header: 'Period', key: 'period', width: 20 },
    { header: 'Defect', key: 'defect', width: 40 },
    { header: 'Count', key: 'count', width: 12 },
  ]
  const start = startSheet(sheet, columns, meta)
  addRows(sheet, start, columns, rows.map((r) => ({
    period: fmtPeriod(r.period, bucket),
    defect: r.defect,
    count: r.count,
  })))
}

/** `filters` are the block's own window and locations, not the report's. */
async function buildBatchProduction(wb, meta, filters) {
  const [start, end] = resolveRange(filters)
  if (!start?.isValid() || !end?.isValid()) return

  const data = await fetchBatchProduction({ start, end })
  const rows = filterByLocation(data.rows ?? [], filters.locations)
  const sheet = wb.addWorksheet(sheetName(meta.tr('Batch Production Summary')))
  const columns = exportColumns(rows)
  const rangeLabel = [
    describeRange(start, end),
    filters.locations.join(', ') || meta.tr('All locations'),
  ].join(' · ')
  const first = startSheet(sheet, columns, { ...meta, rangeLabel })
  // The shared banner counts the report's cameras, which this sheet ignores.
  sheet.getCell(2, 1).value = meta.tr('Generated {at} (plant server local time) · {count} batches', {
    at: fmtTs(meta.generatedAt), count: rows.length,
  })
  addRows(sheet, first, columns, exportRows(rows, fmtTs))

  if (data.truncated) {
    const warn = sheet.getRow(first + rows.length + 1)
    warn.getCell(1).value = meta.tr('Showing the newest batches only. Narrow the window to see older ones.')
    warn.getCell(1).font = { bold: true, color: { argb: 'FFEF4444' } }
  }
}

function buildBatchMatrix(wb, result, meta) {
  const matrix = result.batch_matrix
  if (!matrix?.batches?.length) return
  const sheet = wb.addWorksheet(sheetName(meta.tr('Batch Matrix')))
  const multi = new Set(matrix.batches.map((b) => b.datasource_id ?? null)).size > 1
  const columns = [
    { header: 'Batch', key: 'batch_id', width: 10 },
    ...(multi ? [{ header: 'Source', key: 'datasource_name', width: 20 }] : []),
    { header: 'Started', key: 'created_at', width: 20 },
    { header: 'Last update', key: 'updated_at', width: 20 },
    ...matrix.cameras.map((c) => ({ header: c.name ?? c.key, key: `cam:${c.key}`, width: 14 })),
    { header: 'Total', key: 'total', width: 12 },
    { header: 'Defects by type', key: 'detail', width: 60 },
  ]
  const start = startSheet(sheet, columns, meta)
  addRows(sheet, start, columns, matrix.batches.map((b) => ({
    batch_id: b.batch_id,
    datasource_name: b.datasource_name ?? '',
    created_at: fmtTs(b.created_at),
    updated_at: fmtTs(b.updated_at),
    ...Object.fromEntries(matrix.cameras.map((c) => [`cam:${c.key}`, b.cells[c.key]?.total ?? null])),
    total: b.total,
    detail: matrix.cameras
      .filter((c) => b.cells[c.key]?.slots?.length)
      .map((c) => `${c.name ?? c.key}: ${b.cells[c.key].slots.map((x) => `${x.defect} ${x.count}`).join(', ')}`)
      .join(' | '),
  })))
}

function buildDefectGrid(wb, result, meta) {
  const cameras = (result.cameras ?? []).filter((c) => c.slots?.length)
  if (!cameras.length) return
  const sheet = wb.addWorksheet(sheetName(meta.tr('Camera x Defect Type')))
  const multi = isMultiSource(cameras)
  // Long format — one row per camera slot — so it pivots in Excel either way.
  const columns = [
    ...(multi ? [{ header: 'Source', key: 'datasource_name', width: 20 }] : []),
    { header: 'Line', key: 'location', width: 16 },
    { header: 'Camera', key: 'name', width: 20 },
    { header: 'Slot', key: 'slot', width: 8 },
    { header: 'Defect', key: 'defect', width: 36 },
    { header: 'Count', key: 'count', width: 12 },
    { header: 'Batches', key: 'batches', width: 12 },
  ]
  const start = startSheet(sheet, columns, meta)
  addRows(sheet, start, columns, cameras.flatMap((c) => c.slots.map((x) => ({
    datasource_name: c.datasource_name ?? '',
    location: c.location ?? '',
    name: c.name ?? c.code ?? '',
    slot: x.slot,
    defect: x.defect,
    count: x.count,
    batches: x.batches,
  }))))
}

async function buildBatchLog(wb, meta, filters) {
  const sheet = wb.addWorksheet(sheetName(meta.tr('Defect Batch Log')))

  // Fetched before the columns are laid out: only the rows can say whether more
  // than one plant answered, and the Source column depends on that.
  const page = await fetchReportLogs({
    start: filters.start,
    end: filters.end,
    locations: filters.locations,
    cameraCodes: filters.cameraCodes,
    limit: EXPORT_ROW_CAP,
    offset: 0,
  })

  const columns = [
    { header: 'Time', key: 'at', width: 22 },
    ...(isMultiSource(page.rows ?? [])
      ? [{ header: 'Source', key: 'datasource_name', width: 20 }]
      : []),
    { header: 'Line', key: 'location', width: 16 },
    { header: 'Camera', key: 'name', width: 20 },
    { header: 'Batch', key: 'batch_id', width: 20 },
    { header: 'Defects by type', key: 'detail', width: 48 },
    { header: 'Total defects', key: 'total_defects', width: 16 },
  ]
  const start = startSheet(sheet, columns, meta)

  addRows(
    sheet, start, columns,
    (page.rows ?? []).map((r) => ({
      at: fmtTs(r.created_at),
      datasource_name: r.datasource_name ?? '',
      location: r.location ?? '',
      name: r.name ?? r.code ?? '',
      batch_id: r.batch_id ?? '',
      detail: (r.defects ?? []).map((d) => `${d.defect} ${d.count}`).join(', '),
      total_defects: r.total_defects ?? (r.defect_array ?? []).reduce((a, b) => a + (b || 0), 0),
    })),
  )

  // A silently short file would look authoritative. Say so, in the sheet.
  if (page.truncated) {
    const warn = sheet.getRow(start + (page.rows?.length ?? 0) + 1)
    warn.getCell(1).value = meta.tr(
      'TRUNCATED — {total} rows matched, only the first {cap} are included. Narrow the window or the camera selection for a complete export.',
      { total: groupDigits(page.total), cap: groupDigits(EXPORT_ROW_CAP) },
    )
    warn.getCell(1).font = { bold: true, color: { argb: 'FFEF4444' } }
  }
}

/** Build the workbook and hand it to the browser as a download. */
export async function exportReportXlsx({
  result, filters, templateName, rangeLabel, tr = (t, _p) => t, batchProduction = null,
}) {
  const meta = {
    tr: (text, params) => tr(text, params),
    templateName: templateName || tr('Report'),
    rangeLabel: rangeLabel || describeRange(filters.start, filters.end),
    generatedAt: result?.window?.generated_at ?? new Date(),
    cameraCount: result?.totals?.camera_count ?? 0,
  }

  const wb = new ExcelJS.Workbook()
  wb.creator = 'MML Portal'
  wb.created = new Date()

  buildSummary(wb, result, meta)
  buildPareto(wb, result, meta)
  buildTrend(wb, result, meta)
  buildExceptions(wb, result, meta)
  if (batchProduction) await buildBatchProduction(wb, meta, batchProduction)
  buildBatchMatrix(wb, result, meta)
  buildDefectGrid(wb, result, meta)
  await buildBatchLog(wb, meta, filters)

  const buffer = await wb.xlsx.writeBuffer()
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })

  const safeName = meta.templateName.replace(/[^\w\-. ]+/g, '_').trim() || 'report'
  const stamp = fmtTs(new Date()).replace(/[: ]/g, '-')
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${safeName} ${stamp}.xlsx`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}
