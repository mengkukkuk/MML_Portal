import { useCallback, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'

import { fetchCameraLinkOptions } from '@/api/cameras'
import { buildDefectLabelsByCode, resolveTagLabel } from '@/utils/defectLabels'

/**
 * Camera-source defect labels, shared by every screen that prints tag or column
 * names (Reports, Events, Alarms, the Live panel editor, the binding dialogs).
 *
 * One query key (`camera-link-options`), so they all share a single cache entry
 * with the Monitor camera rail. An unconfigured or errored camera source just
 * yields an empty map, and every name keeps its raw `defect_n` form.
 *
 * `labelFor(name)` is `resolveTagLabel` without a location, for callers that
 * label bare column or device names.
 */
export function useCameraLabels({ enabled = true } = {}) {
  const camerasQuery = useQuery({
    queryKey: ['camera-link-options'],
    queryFn: fetchCameraLinkOptions,
    enabled,
    staleTime: 60_000,
    retry: false,
  })
  const labelsByCode = useMemo(
    () => buildDefectLabelsByCode(camerasQuery.data?.cameras),
    [camerasQuery.data],
  )
  const labelFor = useCallback(
    (name) => resolveTagLabel(name, null, labelsByCode),
    [labelsByCode],
  )
  return { camerasQuery, labelsByCode, labelFor }
}
