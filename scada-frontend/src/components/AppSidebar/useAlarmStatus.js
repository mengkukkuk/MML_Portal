import { useQuery } from '@tanstack/react-query'
import { fetchAlarmStatus } from '@/api/alarms'
import { useDatasourceSelectionStore } from '@/stores/datasourceSelection'

const STATUS_POLL_MS = 5_000

/** True while any selected data source has a tag in alarm. */
export function useAlarmStatus() {
  const selectionKey = useDatasourceSelectionStore((s) => s.selectionKey)
  const { data } = useQuery({
    queryKey: ['alarms', 'status', selectionKey],
    queryFn: fetchAlarmStatus,
    refetchInterval: STATUS_POLL_MS,
    // A backgrounded wall-display tab keeps checking, as AlarmsPage does.
    refetchIntervalInBackground: true,
  })
  return data?.active === true
}
