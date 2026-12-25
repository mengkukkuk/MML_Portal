/**
 * productTypes — which model each product type of a workflow machine comes out as.
 *
 * Pure. Relative imports only: this runs under `node --test`, which cannot resolve `@/`.
 */
import { DEFAULT_SIZE, lengthAlongBelt } from './twinDoc.js'

export const MAX_TYPES = 500 // the server's cap too
export const MAX_TYPE_CHARS = 200
export const STANDARD_MODEL = 'product'

/** Until a colour is chosen: what each design's `color` recolours. The models draw from this too. */
export const MODEL_COLORS = {
  product: '#2e9d5b', carton: '#c68c50', bottle: '#209776', can: '#be4341', glass: '#6dcade',
  'cig-stick': '#d08a3c', 'cig-pack': '#8f2436', 'cig-carton': '#8f2436',
  'paper-sheet': '#f7f5ef', 'paper-stack': '#f7f5ef', 'paper-reel': '#f7f5ef',
  tablet: '#e8825a', blister: '#e8825a', 'medicine-box': '#17847c',
}

/**
 * Every product design there is to choose from, by design key. `line` heads its group in a picker.
 * An uploaded model has no `color`: it keeps its own materials.
 */
export function productModels(categories) {
  return new Map(categories.filter((c) => c.type === 'product').flatMap((category) => category.tiles.map((tile) => [
    tile.key,
    {
      key: tile.key, label: tile.label, size: tile.size ?? DEFAULT_SIZE.product,
      line: tile.group ?? category.title, color: MODEL_COLORS[tile.key],
    },
  ])))
}

/**
 * What a release of type `value` is drawn from: its mapped model, else the machine's
 * "any other value" model, else the standard box. `mapped` is false for the last two.
 */
export function typedProduct(wf, value, models) {
  const entry = wf.types?.find((t) => t.value === value)
  const own = models.get(entry?.model)
  const model = own ?? models.get(wf.otherModel) ?? models.get(STANDARD_MODEL)
  // The colour goes with whichever choice supplied the model.
  const color = own ? entry.color : wf.otherColor
  return {
    mapped: !!own,
    template: {
      ...(color && { color }),
      id: `type:${model.key}`, type: 'product', label: model.label, position: [0, 0, 0],
      rotX: 0, rotY: 0, rotZ: 0, size: model.size,
      options: model.key === STANDARD_MODEL ? {} : { variant: model.key },
    },
  }
}

/** The longest of the models this machine can put on its belt. */
export function longestProduct(wf, models) {
  return ['', ...(wf.types ?? []).map((t) => t.value)]
    .map((value) => typedProduct(wf, value, models).template)
    .reduce((a, b) => (lengthAlongBelt(b) > lengthAlongBelt(a) ? b : a))
}

/** Rows of the mapping dialog: the values the column holds, then saved ones it does not (or not yet). */
export function typeRows(values, types = []) {
  const saved = new Map(types.map((t) => [t.value, t]))
  const listed = values.map((v) => String(v).trim()).filter((v) => v && v.length <= MAX_TYPE_CHARS)
  return [...new Set([...listed, ...saved.keys()])].map((value) => {
    const { model = '', color } = saved.get(value) ?? {}
    return { value, model, ...(color && { color }) }
  })
}

/** The mapping to start from under `typeCol`: a value means nothing under a different column. */
export function typesForColumn(wf, typeCol) {
  return !wf.typeCol || typeCol === wf.typeCol ? wf.types ?? [] : []
}

export const typesFrom = (rows) => rows.filter((r) => r.model)
  .map(({ value, model, color }) => ({ value, model, ...(color && { color }) }))

/**
 * The name in the newest row of the mapping's table: what is running now.
 * `read` answers `{rows}`, or null when that table did not; so does this.
 */
export async function readRunningName(read, { table, ts_col, filter_col, filter_val, datasource_id }, typeCol) {
  const answer = await read({
    table, columns: [typeCol], tsCol: ts_col,
    filterCol: filter_col || undefined, filterVal: filter_val ?? undefined,
    datasourceId: datasource_id ?? undefined, limit: 1,
  })
  return answer && String(answer.rows[0]?.[typeCol] ?? '').trim()
}
