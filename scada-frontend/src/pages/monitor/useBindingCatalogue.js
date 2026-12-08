import { useQuery } from '@tanstack/react-query'

import { fetchDatasources } from '@/api/datasources'
import {
  fetchSchemaColumns,
  fetchSchemaLatest,
  fetchSchemaTables,
  fetchSchemaValues,
  fromPrimarySource,
} from '@/api/schema'
import { useDatasourceSelectionStore } from '@/stores/datasourceSelection'

/**
 * The schema pickers shared by the two Monitor binding dialogs (symbol and KPI
 * box): connection → table → columns → filter values.
 *
 * `form` needs `datasourceId`, `table` and `filterCol`. Returns `dsId` (the
 * picked connection, or undefined for "whatever the header points at") and
 * `selectionKey` so the caller can hand both to `useBindingPreview`.
 */
export function useBindingCatalogue({ open, form }) {
  const dsId = form.datasourceId === '' ? undefined : Number(form.datasourceId)
  const selectionKey = useDatasourceSelectionStore((s) => s.selectionKey)

  // Left empty, the connection means "whatever the header points at", which the
  // server resolves to the first selected source. That has to be in the cache
  // key or switching plants would keep offering the previous plant's tables.
  const catalogueKey = dsId ?? `header:${selectionKey}`

  const datasourcesQuery = useQuery({
    queryKey: ['datasources'], queryFn: fetchDatasources, enabled: open,
  })
  const tablesQuery = useQuery({
    queryKey: ['schema-tables', catalogueKey],
    queryFn: () => fetchSchemaTables(dsId),
    enabled: open,
  })
  const columnsQuery = useQuery({
    queryKey: ['schema-columns', catalogueKey, form.table],
    queryFn: () => fetchSchemaColumns(form.table, dsId),
    enabled: open && !!form.table,
  })
  const valuesQuery = useQuery({
    queryKey: ['schema-values', catalogueKey, form.table, form.filterCol],
    queryFn: () => fetchSchemaValues(form.table, form.filterCol, 500, dsId),
    enabled: open && !!form.table && !!form.filterCol,
  })

  return { dsId, selectionKey, datasourcesQuery, tablesQuery, columnsQuery, valuesQuery }
}

/**
 * Live "latest value" preview of whatever the dialog currently has picked.
 *
 * Passes the picked connection through rather than the header's primary: the
 * saved binding reads from that source at runtime, so previewing a different
 * plant's number here would make this preview a lie. `valid` gates the fetch;
 * `previewKey` namespaces the cache entry per dialog so the two never
 * overwrite each other's samples.
 */
export function useBindingPreview({ open, form, dsId, selectionKey, valid, previewKey }) {
  const previewArgs = valid ? {
    table: form.table,
    valueCol: form.valueCol,
    tsCol: form.tsCol || undefined,
    filterCol: form.filterCol || undefined,
    filterVal: form.filterVal || undefined,
    datasourceId: dsId,
  } : null

  return useQuery({
    queryKey: [...previewKey, selectionKey, previewArgs],
    queryFn: async () => {
      const res = await fetchSchemaLatest(previewArgs)
      return fromPrimarySource(res.readings, res.sources)
    },
    enabled: open && !!previewArgs,
    retry: false,
  })
}
