import { TYPES, VARIANTS } from './twinDoc.js'

const builtins = [
  ['conveyor', 'Conveyor', '#d9902f', 'Conveyor'],
  ['machine', 'Machine', '#566a8f', 'Standard machine'],
  ['camera', 'Camera', '#2f6fbd', 'Downward camera'],
  ['product', 'Product', '#2e9d5b', 'Standard product'],
]

const text = value => typeof value === 'string' && value.trim()
const safeFile = file => text(file) && /[.]glb$/i.test(file) &&
  file.split('/').every(part => /^[a-z0-9_-][a-z0-9_. -]*$/i.test(part))

/**
 * A category's designs split by their `group` (the production line a product belongs to).
 * Ungrouped ones, uploaded GLBs included, lead so none trails under another line's heading.
 */
export function groupTiles(tiles) {
  const groups = new Map([['', []]])
  for (const tile of tiles) {
    const name = tile.group ?? ''
    if (!groups.has(name)) groups.set(name, [])
    groups.get(name).push(tile)
  }
  return [...groups].filter(([, list]) => list.length).map(([name, list]) => ({ name, tiles: list }))
}

// Only the stable key goes into a layout. Always resolve the file from the local library.
export function modelLibrary(manifest) {
  const categories = builtins.map(([type, title, color, label]) => ({
    type, title, color, tiles: [{ key: type, label }, ...VARIANTS.filter(v => v.type === type && !v.category)],
  }))
  for (const [title, color] of [['Utilities', '#c47a13'], ['Display', '#07877b']]) {
    categories.push({ title, color, type: 'machine', tiles: VARIANTS.filter(v => v.category === title) })
  }
  const models = new Map()
  const warnings = []
  if (!Array.isArray(manifest?.categories)) warnings.push('Expected a categories array in models.json.')
  else for (const [index, group] of manifest.categories.entries()) {
    if (!text(group?.name) || !TYPES.includes(group.type) || !Array.isArray(group.models)) {
      warnings.push(`Invalid category #${index + 1} in models.json. Provide a name, models array and type (machine, camera, product or conveyor).`)
      continue
    }
    const title = group.name.trim()
    const type = group.type
    const existing = categories.find(c => c.title.toLowerCase() === title.toLowerCase())
    if (existing && existing.type !== type) {
      warnings.push(`Conflicting type for ${title}.`)
      continue
    }
    const category = existing ?? { title, type, color: categories.find(c => c.type === type).color, tiles: [] }
    for (const [i, entry] of group.models.entries()) {
      const { id, name, size, file } = entry ?? {}
      const key = `glb:${id}`
      if (!text(id) || !/^[a-z0-9_-]+$/i.test(id) || models.has(key) || !text(name) ||
          !safeFile(file) || !Array.isArray(size) || size.length !== 3 ||
          !size.every(n => Number.isFinite(n) && n > 0)) {
        warnings.push(`Invalid or duplicate model #${i + 1} in ${title}.`)
        continue
      }
      const model = { key, type, label: name.trim(), size, file }
      models.set(key, model)
      category.tiles.push(model)
    }
    if (!existing) categories.push(category)
  }
  return { categories, models, warnings }
}
