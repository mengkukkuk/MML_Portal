import { useMemo } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { fetchSchemaLatest, fromPrimarySource } from '@/api/schema'
import { useDatasourceSelectionStore } from '@/stores/datasourceSelection'
import { bindingKey, collectBindings } from './speed'

/**
 * Latest value of every data column the scene is bound to.
 *
 * Reads go through the same /schema/latest path Monitor symbols use (the batcher in
 * api/latestBatcher.js turns the burst into one POST), so a binding here is exactly
 * a Monitor binding. One failing binding yields `{value: null}` for that key alone:
 * its belt shows "no data" and the rest of the scene keeps moving.
 *
 * Timestamps are compared with this browser's clock (speed.js), so the plant PC and
 * the server need clocks within the stale window - true when both are the same host.
 */
const toNumber = (v) => {
  if (typeof v === 'boolean') return v ? 1 : 0
  const n = typeof v === 'number' ? v : Number(v)
  return v != null && v !== '' && Number.isFinite(n) ? n : null
}

export default function useTwinReadings({ scene, intervalMs = 2000, enabled = true }) {
  const selectionKey = useDatasourceSelectionStore((s) => s.selectionKey)
  const bindings = useMemo(() => collectBindings(scene), [scene])
  const signature = bindings.map(bindingKey).join('|')

  const query = useQuery({
    queryKey: ['twin-readings', signature, selectionKey],
    queryFn: async () => {
      const settled = await Promise.allSettled(bindings.map((b) => fetchSchemaLatest({
        table: b.table,
        valueCol: b.value_col,
        filterCol: b.filter_col || undefined,
        filterVal: b.filter_val ?? undefined,
        tsCol: b.ts_col || undefined,
        datasourceId: b.datasource_id ?? undefined,
      })))
      const out = new Map()
      settled.forEach((res, i) => {
        const row = res.status === 'fulfilled' ? fromPrimarySource(res.value.readings, res.value.sources) : null
        const ts = row?.ts ? Date.parse(row.ts) : null
        out.set(bindingKey(bindings[i]), {
          raw: row?.value,
          value: toNumber(row?.value),
          ts: Number.isFinite(ts) ? ts : null,
        })
      })
      return out
    },
    enabled: enabled && bindings.length > 0,
    refetchInterval: intervalMs,
    placeholderData: keepPreviousData,
    retry: false,
  })

  return { readings: query.data ?? new Map(), error: query.error, fetchedAt: query.dataUpdatedAt }
}
