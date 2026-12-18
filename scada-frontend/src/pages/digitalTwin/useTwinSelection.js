import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { fetchTwinLayouts, fetchTwinLines } from '@/api/digitalTwin'
import { parseLayoutParam, parseLineParam } from './twinLinks'

/**
 * Which line and scene a sub-page shows: the ones named in the query string (`?line=&layout=`)
 * when they exist, otherwise the first line and its first scene. The 3D page writes the same
 * parameters, so the sub-pages and the scene always agree.
 */
export default function useTwinSelection() {
  const [searchParams] = useSearchParams()
  const search = searchParams.toString()
  const lineParam = parseLineParam(search)
  const layoutParam = parseLayoutParam(search)

  const linesQuery = useQuery({ queryKey: ['twin-lines'], queryFn: fetchTwinLines, retry: false })
  const lines = linesQuery.data ?? []
  const line = lines.find((l) => l.code === lineParam) ?? lines[0] ?? null

  const layoutsQuery = useQuery({
    queryKey: ['twin-layouts', line?.code],
    queryFn: () => fetchTwinLayouts(line.code),
    enabled: !!line,
  })
  const layouts = layoutsQuery.data ?? []
  const layoutId = layouts.some((l) => l.id === layoutParam) ? layoutParam : (layouts[0]?.id ?? null)

  return {
    line,
    layouts,
    layoutId,
    isPending: linesQuery.isPending || (!!line && layoutsQuery.isPending),
    isError: linesQuery.isError || layoutsQuery.isError,
    error: linesQuery.error ?? layoutsQuery.error ?? null,
  }
}
