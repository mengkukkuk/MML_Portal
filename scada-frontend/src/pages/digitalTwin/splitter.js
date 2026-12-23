/**
 * splitter — which lane a product takes at a splitter.
 *
 * `options.split` is either a ratio (`{mode: 'ratio', left, right}`: that many left, then
 * that many right) or a condition (`{mode: 'condition', main, when, …}`: the main lane,
 * and the other one while the condition holds). The condition reads a data column
 * (`when: 'data'` with `binding`, `op`, `value`) or the arriving product's PASS/FAIL
 * (`when: 'result'` with `result`). With nothing set the two lanes take turns.
 *
 * Pure; exercised by `node --test`.
 */
import { shapeOf } from './beltPath.js'
import { verdict } from './verdict.js'

export const SPLIT_OPS = ['=', '!=', '>', '>=', '<', '<=']
export const MAX_RATIO = 99

const count = (v) => Number.isInteger(v) && v >= 0 && v <= MAX_RATIO
const other = (lane) => (lane === 'left' ? 'right' : 'left')

/** The splitter's rule with every setting filled in. */
export function splitRule(obj) {
  const set = obj?.options?.split ?? {}
  const usable = count(set.left) && count(set.right) && set.left + set.right > 0
  return {
    mode: set.mode === 'condition' ? 'condition' : 'ratio',
    left: usable ? set.left : 1,
    right: usable ? set.right : 1,
    main: set.main === 'right' ? 'right' : 'left',
    when: set.when === 'result' ? 'result' : 'data',
    op: SPLIT_OPS.includes(set.op) ? set.op : '=',
    value: String(set.value ?? '1'),
    result: set.result === 'pass' ? 'pass' : 'fail',
    binding: set.binding ?? null,
  }
}

/** The data column this splitter has to have read, or null. */
export function splitBinding(obj) {
  if (obj.type !== 'conveyor' || shapeOf(obj) !== 'splitter') return null
  const rule = splitRule(obj)
  return rule.mode === 'condition' && rule.when === 'data' ? rule.binding : null
}

const text = (v) => String(v ?? '').trim().toLowerCase()
function number(v) {
  const t = text(v)
  if (t === 'true') return 1
  if (t === 'false') return 0
  return t && Number.isFinite(Number(t)) ? Number(t) : null
}

/** Does the latest reading meet a data condition? A column that is not reporting never does. */
export function conditionMet(rule, reading) {
  if (text(reading?.raw) === '') return false
  const have = number(reading.raw)
  const want = number(rule.value)
  const numeric = have !== null && want !== null
  if (rule.op === '=' || rule.op === '!=') {
    const same = numeric ? have === want : text(reading.raw) === text(rule.value)
    return rule.op === '=' ? same : !same
  }
  if (!numeric) return false
  if (rule.op === '>') return have > want
  if (rule.op === '>=') return have >= want
  return rule.op === '<' ? have < want : have <= want
}

/** The lane used where no product and no reading decides: a line is traced along it. */
export function mainLane(obj) {
  const rule = splitRule(obj)
  if (rule.mode === 'condition') return rule.main
  return rule.left > 0 ? 'left' : 'right'
}

/**
 * The lane for the next product. `turns` is the caller's count per piece (ratio mode moves
 * it on); `diverts` holds the ids of splitters whose data condition is met right now.
 */
export function splitLane(obj, item, turns, diverts) {
  const rule = splitRule(obj)
  if (rule.mode === 'ratio') {
    const n = turns.get(obj.id) ?? 0
    turns.set(obj.id, n + 1)
    return n % (rule.left + rule.right) < rule.left ? 'left' : 'right'
  }
  // A numbered result is the product's own count, not a verdict.
  const met = rule.when === 'data'
    ? !!diverts?.has(obj.id)
    : !item.numberedResult && verdict(item.result) === rule.result
  return met ? other(rule.main) : rule.main
}
