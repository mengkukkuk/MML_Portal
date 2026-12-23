/**
 * useWorkflow — polls each workflow machine's table and queues the products it
 * reports. Mounted by the live view only, so everything it holds (baselines, the
 * products on the belts) starts fresh each time that view opens.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueries } from '@tanstack/react-query'
import { fetchSchemaRows, fromPrimarySource } from '@/api/schema'
import { useDatasourceSelectionStore } from '@/stores/datasourceSelection'
import { createRun, dropMachine, enqueue } from './beltItems'
import { beltEntry, lengthAlongBelt } from './twinDoc'
import { network, routeFrom } from './beltLinks'
import { shapeOf } from './beltPath'
import { ROW_LIMIT, feedWorkflow, machineNote, machineWorkflow, sourceColumns, workflowProblem } from './workflow'

const POLL_MS = 2000
// Tagged products come out further apart than their own length, so tags can be read.
const TAGGED_SPACE_M = 1.2

export default function useWorkflow({ scene, now, diverts }) {
  const selectionKey = useDatasourceSelectionStore((s) => s.selectionKey)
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
      queryKey: ['twin-workflow-rows', machine.id, wf.source, columns, selectionKey],
      queryFn: async () => {
        const { source } = wf
        const res = await fetchSchemaRows({
          table: source.table,
          columns,
          tsCol: source.ts_col,
          filterCol: source.filter_col || undefined,
          filterVal: source.filter_val ?? undefined,
          datasourceId: source.datasource_id ?? undefined,
          limit: ROW_LIMIT,
        })
        const answer = fromPrimarySource(res.tables, res.sources)
        // null: the primary source did not answer.
        return answer ? { rows: answer.rows, sourceId: answer.datasource_id ?? null } : null
      },
      refetchInterval: POLL_MS,
      // A cached read from an earlier visit must never become the baseline.
      gcTime: 0,
      retry: false,
    })),
  })

  useEffect(() => {
    let moved = false
    machines.forEach(({ machine, wf }, i) => {
      const { data, dataUpdatedAt: readAt } = results[i]
      const key = JSON.stringify([wf.source, wf.rule, wf.valueCol, wf.keyCols, wf.tags, wf.resultCol, selectionKey])
      const { entry, releases, switched } = feedWorkflow(
        entries.current.get(machine.id) ?? null, wf,
        { rows: data?.rows, sourceId: data?.sourceId, readAt, mountedAt, key },
      )
      if (entry) entries.current.set(machine.id, entry)
      // What is on the belts came from the connection that no longer answers.
      if (switched && dropMachine(run, machine.id)) moved = true
      if (!releases.length) return
      lastRelease.current.set(machine.id, readAt)
      const template = scene.objects.find((o) => o.id === wf.productId)
      const belt = scene.objects.find((o) => o.id === wf.conveyorId)
      const [x, , z] = machine.position
      const tagged = wf.tags.length > 0 || !!wf.resultCol
      const along = lengthAlongBelt(template)
      const at = beltEntry(belt, [x, z], template.size[1])
      // A splitter picks the lane by its own rule, however the product reached it.
      const startOn = (release) => ({
        entry: at.s,
        route: shapeOf(belt) === 'splitter' ? routeFrom(network(scene), belt, 'in', release, run.turns, diverts) : at.route,
      })
      if (enqueue(run, releases.map((release) => ({
        ...release,
        machineId: machine.id,
        machineVariant: machine.options.variant,
        conveyorId: belt.id,
        template,
        len: tagged ? Math.max(along, TAGGED_SPACE_M) : along,
        ...startOn(release),
      })))) moved = true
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
