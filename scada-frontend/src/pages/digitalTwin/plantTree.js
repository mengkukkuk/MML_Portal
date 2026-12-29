/**
 * plantTree - the Region > Factory > Branch > line > scene tree behind the scene picker.
 *
 * The API sends flat lists (`{ groups, lines, scenes }`); everything here derives from them.
 * A filter is one value: null (all plants), UNGROUPED, or the id of the chosen group.
 * Pure: exercised by `node --test`.
 */
export const UNGROUPED = 'none'
export const LEVELS = ['region', 'factory', 'branch']
const NEXT = { region: 'factory', factory: 'branch', branch: 'line', ungrouped: 'line', line: 'scene' }

const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) || a.id - b.id

/** The group and those above it, region first. Empty for an unknown id. */
export function groupPath(groups, id) {
  const path = []
  for (let g = groups.find((x) => x.id === id); g; g = groups.find((x) => x.id === g.parent_id)) path.unshift(g)
  return path
}

/** Where a line stands, as text: "Central / Factory A / Branch 1". Empty when ungrouped. */
export const branchLabel = (groups, branchId) => groupPath(groups, branchId).map((g) => g.name).join(' / ')

/** A remembered filter, or null once its group is gone. */
export const validFilter = (groups, filter) => (
  filter === UNGROUPED || groups.some((g) => g.id === filter) ? filter : null
)

/** The groups one level's list offers under the current filter, named from the first level not chosen. */
export function filterOptions(groups, filter, level) {
  const depth = LEVELS.indexOf(level)
  const above = groupPath(groups, filter).slice(0, depth)
  return groups
    .filter((g) => g.level === level)
    .map((g) => ({ id: g.id, path: groupPath(groups, g.id) }))
    .filter(({ path }) => above.every((a, i) => path[i]?.id === a.id))
    .map(({ id, path }) => ({ id, name: path.slice(above.length).map((g) => g.name).join(' / ') }))
    .sort(byName)
}

const parent = (kind, row, children, extra) => ({
  key: `${kind}-${row.id}`, kind, id: row.id, name: row.name, children,
  count: children.reduce((n, c) => n + (c.kind === 'scene' ? 1 : c.count), 0), ...extra,
})

/** Nodes `{ key, kind, id, name, children, count }`; `count` is how many scenes are under it. */
export function plantTree({ groups, lines, scenes }) {
  const lineNodes = (branchId) => lines
    .filter((l) => (l.branch_id ?? null) === branchId).sort(byName)
    .map((l) => parent('line', l, scenes.filter((s) => s.line_id === l.id)
      .map((s) => ({ key: `scene-${s.id}`, kind: 'scene', id: s.id, name: s.name, lineCode: l.code, children: [] })),
    { code: l.code, devices: l.devices ?? 0 }))
  const groupNodes = (parentId) => groups
    .filter((g) => (g.parent_id ?? null) === parentId).sort(byName)
    .map((g) => parent(g.level, g, g.level === 'branch' ? lineNodes(g.id) : groupNodes(g.id)))
  const loose = lineNodes(null)
  return [...groupNodes(null), ...(loose.length ? [parent('ungrouped', { id: 0, name: '' }, loose)] : [])]
}

/** The tree under the chosen group only, still inside its region and factory. */
export function filterTree(tree, groups, filter) {
  if (filter == null) return tree
  if (filter === UNGROUPED) return tree.filter((n) => n.kind === 'ungrouped')
  const narrow = (nodes, [id, ...rest]) => nodes.filter((n) => n.kind !== 'ungrouped' && n.id === id)
    .map((n) => (rest.length ? parent(n.kind, n, narrow(n.children, rest)) : n))
  return narrow(tree, groupPath(groups, filter).map((g) => g.id))
}

/** What matches every word of `query`, wherever in its path each word is ("factory a main"). */
export function searchTree(tree, query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return tree
  const search = (nodes, above) => nodes.flatMap((n) => {
    const text = `${above} ${n.name} ${n.code ?? ''}`.toLowerCase()
    if (!n.children.length) return words.every((w) => text.includes(w)) ? [n] : []
    const children = search(n.children, text)
    return children.length ? [parent(n.kind, n, children, { code: n.code })] : []
  })
  return search(tree, '')
}

/**
 * The tile view's rows, one per step down: `[{ kind, nodes, chosen, parent }]`. `picks` holds the
 * keys of the chosen tiles; `follow` also takes a step whose only tile is the sole match of a search.
 * A line's scenes get a row only when there is a choice to make: one scene opens with its line.
 */
export function tileRows(tree, picks, follow = false) {
  const rows = []
  let nodes = tree
  let above = null
  for (;;) {
    const chosen = nodes.find((n) => picks.includes(n.key))
      ?? (follow && nodes.length === 1 && nodes[0].kind !== 'line' ? nodes[0] : null)
    const kind = !above ? 'region' : NEXT[above.kind]
    rows.push({ kind, nodes, chosen: kind === 'scene' ? null : chosen, parent: above })
    if (!chosen || kind === 'scene' || (chosen.kind === 'line' && chosen.children.length < 2)) return rows
    above = chosen
    nodes = chosen.children
  }
}

/** Keys of the nodes to open so that `lineId`'s scenes show. */
export function pathKeys({ groups, lines }, lineId) {
  const line = lines.find((l) => l.id === lineId)
  if (!line) return []
  const path = groupPath(groups, line.branch_id)
  return [...(path.length ? path.map((g) => `${g.level}-${g.id}`) : ['ungrouped-0']), `line-${line.id}`]
}
