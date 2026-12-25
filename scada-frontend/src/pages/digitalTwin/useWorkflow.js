/**
 * useWorkflow — polls each workflow machine's table and queues the products it
 * reports. Mounted by the live view only, so everything it holds (baselines, the
 * products on the belts) starts fresh each time that view opens.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueries } from '@tanstack/react-query'
import { fetchPrimaryRows } from '@/api/schema'
import { useDatasourceSelectionStore } from '@/stores/datasourceSelection'
import { createRun, dropMachine, enqueue } from './beltItems'
import { useModelLibrary } from './ModelLibraryProvider'
import { productModels, readRunningName } from './productTypes'
import {
  ROW_LIMIT, baselineKey, feedWorkflow, launchItems, machineNote, machineWorkflow, sourceColumns, workflowProblem,
} from './workflow'

const POLL_MS = 2000

export default function useWorkflow({ scene, now, diverts }) {
  const selectionKey = useDatasourceSelectionStore((s) => s.selectionKey)
  const { categories } = useModelLibrary()
  const [mountedAt] = useState(() => Date.now())
  const [run] = useState(createRun)
  const entries = useRef(new Map())
  const lastRelease = useRef(new Map())
  const [, setVersion] = useState(0)
  const changed = useCallback(() => setVersion((v) => v + 1), [])

  const machines = scene.objects.flatMap((machine) => {
    const wf = machineWorkflow(machine)
    return wf && !workflowProblem(wf, scene) ? [{ machine, wf, columns: sourceColumns(wf) }] : []
  })

  const results = useQueries({
    queries: machines.map(({ machine, wf, columns }) => ({
      queryKey: ['twin-workflow-rows', machine.id, wf.source, columns, wf.multi && [wf.typeCol, wf.typeSource], selectionKey],
      queryFn: async () => {
        const { source } = wf
        const count = await fetchPrimaryRows({
          table: source.table,
          columns,
          tsCol: source.ts_col,
          filterCol: source.filter_col || undefined,
          filterVal: source.filter_val ?? undefined,
          datasourceId: source.datasource_id ?? undefined,
          limit: ROW_LIMIT,
        })
        // null: the primary source did not answer.
        if (!count || !wf.multi) return count
        // Read after the count, so the name is no older than the rise it labels.
        const name = await readRunningName(fetchPrimaryRows, wf.typeSource, wf.typeCol)
        return name === null ? null : { ...count, name }
      },
      refetchInterval: POLL_MS,
      // A cached read from an earlier visit must never become the baseline.
      gcTime: 0,
      retry: false,
    })),
  })

  useEffect(() => {
    let moved = false
    const models = productModels(categories)
    machines.forEach(({ machine, wf }, i) => {
      const { data, dataUpdatedAt: readAt } = results[i]
      const key = baselineKey(wf, selectionKey)
      const { entry, releases, switched } = feedWorkflow(
        entries.current.get(machine.id) ?? null, wf,
        { rows: data?.rows, name: data?.name, sourceId: data?.sourceId, readAt, mountedAt, key },
      )
      if (entry) entries.current.set(machine.id, entry)
      // What is on the belts came from the connection that no longer answers.
      if (switched && dropMachine(run, machine.id)) moved = true
      if (!releases.length) return
      lastRelease.current.set(machine.id, readAt)
      const items = launchItems({ scene, machine, wf, releases, models, turns: run.turns, diverts })
      if (enqueue(run, items)) moved = true
    })
    if (moved) changed()
  })

  const notes = new Map(machines.map(({ machine, wf }, i) => {
    const { data, isError } = results[i]
    return [machine.id, machineNote({
      failed: isError || data === null,
      rows: data?.rows,
      lastReleaseAt: lastRelease.current.get(machine.id) ?? null,
      mountedAt,
      now,
      staleSeconds: wf.staleSeconds,
    })]
  }))

  return { run, notes, changed }
}
