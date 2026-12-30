/**
 * useMachineRows — the newest rows behind one machine card. One read serves the
 * card's values and its batch history. The Live stations page asks for one row, through
 * the `read` that many cards share.
 */
import { useQuery } from '@tanstack/react-query'
import { fetchSchemaRows, fromPrimarySource } from '@/api/schema'
import { useDatasourceSelectionStore } from '@/stores/datasourceSelection'
import { cardColumns, cardProblem } from './machineCard'

export const CARD_ROW_LIMIT = 50
const POLL_MS = 2000

export default function useMachineRows(card, { enabled = true, limit = CARD_ROW_LIMIT, intervalMs = POLL_MS, read = fetchSchemaRows } = {}) {
  const selectionKey = useDatasourceSelectionStore((s) => s.selectionKey)
  const ready = !cardProblem(card)
  const columns = ready ? cardColumns(card) : []
  const source = card.source
  const query = useQuery({
    queryKey: ['twin-machine-rows', source, columns, limit, selectionKey],
    queryFn: async () => {
      const res = await read({
        table: source.table,
        columns,
        tsCol: source.ts_col,
        filterCol: source.filter_col || undefined,
        filterVal: source.filter_val ?? undefined,
        datasourceId: source.datasource_id ?? undefined,
        limit,
      })
      // null: the primary source did not answer.
      return fromPrimarySource(res.tables, res.sources)?.rows ?? null
    },
    enabled: ready && enabled,
    refetchInterval: intervalMs,
    retry: false,
  })
  let state = 'ready'
  if (!ready) state = 'unset'
  else if (query.isError || query.data === null) state = 'error'
  else if (query.isPending) state = 'loading'
  return { rows: state === 'ready' ? query.data : [], state }
}
