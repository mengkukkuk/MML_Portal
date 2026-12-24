/**
 * useMachineRows — the newest rows behind one machine card. One read serves the
 * card's values and its batch history.
 */
import { useQuery } from '@tanstack/react-query'
import { fetchSchemaRows, fromPrimarySource } from '@/api/schema'
import { useDatasourceSelectionStore } from '@/stores/datasourceSelection'
import { cardColumns, cardProblem } from './machineCard'

export const CARD_ROW_LIMIT = 50
const POLL_MS = 2000

export default function useMachineRows(card, { enabled = true } = {}) {
  const selectionKey = useDatasourceSelectionStore((s) => s.selectionKey)
  const ready = !cardProblem(card)
  const columns = ready ? cardColumns(card) : []
  const source = card.source
  const query = useQuery({
    queryKey: ['twin-machine-rows', source, columns, selectionKey],
    queryFn: async () => {
      const res = await fetchSchemaRows({
        table: source.table,
        columns,
        tsCol: source.ts_col,
        filterCol: source.filter_col || undefined,
        filterVal: source.filter_val ?? undefined,
        datasourceId: source.datasource_id ?? undefined,
        limit: CARD_ROW_LIMIT,
      })
      // null: the primary source did not answer.
      return fromPrimarySource(res.tables, res.sources)?.rows ?? null
    },
    enabled: ready && enabled,
    refetchInterval: POLL_MS,
    retry: false,
  })
  let state = 'ready'
  if (!ready) state = 'unset'
  else if (query.isError || query.data === null) state = 'error'
  else if (query.isPending) state = 'loading'
  return { rows: state === 'ready' ? query.data : [], state }
}
