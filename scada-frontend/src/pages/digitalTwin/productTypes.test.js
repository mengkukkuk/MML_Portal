import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_TYPE_CHARS, longestProduct, productModels, readRunningName, typeRows, typedProduct, typesForColumn, typesFrom,
} from './productTypes.js'
import { modelLibrary } from './modelLibrary.js'

const library = modelLibrary({ categories: [{
  name: 'Snacks', type: 'product',
  models: [{ id: 'chips', name: 'Chips bag', size: [0.3, 0.4, 0.1], file: 'chips.glb' }],
}] })
const models = productModels(library.categories)

test('every product design can be chosen, and nothing else', () => {
  for (const key of ['product', 'bottle', 'cig-pack', 'glb:chips']) assert.ok(models.has(key), key)
  for (const key of ['conveyor', 'camera', 'machine', 'tower']) assert.ok(!models.has(key), key)
  assert.deepEqual(models.get('product').size, [0.4, 0.3, 0.3])
  assert.equal(models.get('cig-pack').line, 'Cigarette')
  assert.equal(models.get('bottle').line, 'Beverage')
  assert.equal(models.get('glb:chips').line, 'Snacks')
})

test('a type shows its mapped model, anything else the fallback', () => {
  const wf = { types: [{ value: 'KS-20', model: 'cig-pack' }, { value: 'OLD', model: 'glb:gone' }], otherModel: 'can' }
  const pick = (value) => {
    const { template, mapped } = typedProduct(wf, value, models)
    return [template.options.variant, mapped]
  }
  assert.deepEqual(pick('KS-20'), ['cig-pack', true])
  assert.deepEqual(pick('ks-20'), ['can', false])
  assert.deepEqual(pick(''), ['can', false])
  assert.deepEqual(pick('OLD'), ['can', false])
})

test('with no fallback chosen, or a removed one, the standard box comes out', () => {
  for (const otherModel of [undefined, 'glb:gone']) {
    const { template } = typedProduct({ types: [], otherModel }, 'X', models)
    assert.deepEqual([template.type, template.options, template.size], ['product', {}, [0.4, 0.3, 0.3]])
  }
})

test('the end-of-belt warning uses the longest model that can come out', () => {
  const types = [{ value: 'S', model: 'cig-stick' }, { value: 'C', model: 'cig-carton' }]
  assert.equal(longestProduct({ types }, models).options.variant, 'cig-carton')
  assert.equal(longestProduct({ types: [], otherModel: 'paper-reel' }, models).options.variant, 'paper-reel')
})

test('mapping rows: values in the data first, then ones added by hand', () => {
  const saved = [{ value: 'A', model: 'can' }, { value: 'NEW', model: 'tablet' }]
  const rows = typeRows(['B', ' A ', 'A', '', 'x'.repeat(MAX_TYPE_CHARS + 1)], saved)
  assert.deepEqual(rows, [{ value: 'B', model: '' }, { value: 'A', model: 'can' }, { value: 'NEW', model: 'tablet' }])
  assert.deepEqual(typesFrom(rows), saved)
})

test('a mapping belongs to the column it was made for', () => {
  const types = [{ value: 'A', model: 'can' }]
  assert.deepEqual(typesForColumn({ typeCol: 'sku', types }, 'sku'), types)
  assert.deepEqual(typesForColumn({ typeCol: 'sku', types }, 'batch'), [])
  // no saved column means the table changed: the values may well be the same ones
  assert.deepEqual(typesForColumn({ types }, 'sku'), types)
  assert.deepEqual(typesForColumn({}, 'sku'), [])
})

test('two types can share a model and differ by colour', () => {
  const wf = {
    types: [
      { value: 'RED', model: 'cig-pack', color: '#aa0000' }, { value: 'BLUE', model: 'cig-pack', color: '#0000aa' },
      { value: 'PLAIN', model: 'cig-pack' }, { value: 'OLD', model: 'glb:gone', color: '#111111' },
    ],
    otherModel: 'can', otherColor: '#222222',
  }
  const colour = (value) => typedProduct(wf, value, models).template.color
  assert.equal(colour('RED'), '#aa0000')
  assert.equal(colour('BLUE'), '#0000aa')
  assert.ok(!('color' in typedProduct(wf, 'PLAIN', models).template))
  // the "any other value" colour goes with its model, including for a type whose own model was removed
  assert.equal(colour('?'), '#222222')
  assert.equal(colour('OLD'), '#222222')
})

test('a chosen colour survives the mapping rows, and none is stored when unset', () => {
  const saved = [{ value: 'A', model: 'can', color: '#aa0000' }, { value: 'B', model: 'can' }]
  assert.deepEqual(typesFrom(typeRows(['A', 'B'], saved)), saved)
  assert.deepEqual(typesFrom([{ value: 'C', model: 'can', color: undefined }]), [{ value: 'C', model: 'can' }])
})

test('every built-in design has a colour to start from; an uploaded model cannot be recoloured', () => {
  for (const [key, model] of models) {
    assert.equal(/^#[0-9a-f]{6}$/.test(model.color ?? ''), !key.startsWith('glb:'), key)
  }
})

test('the running name is the newest row of the mapping table, read with its filter', async () => {
  const asked = []
  const read = async (args) => { asked.push(args); return { rows: [{ sku_name: ' Cola ' }] } }
  const source = { datasource_id: 679, table: 'staging_trigger', ts_col: 'update_at', filter_col: 'merge_filter', filter_val: 'L1' }
  assert.equal(await readRunningName(read, source, 'sku_name'), 'Cola')
  await readRunningName(read, { datasource_id: null, table: 't', ts_col: 'ts', filter_col: null, filter_val: null }, 'sku_name')
  assert.deepEqual(asked, [
    { table: 'staging_trigger', columns: ['sku_name'], tsCol: 'update_at', filterCol: 'merge_filter', filterVal: 'L1', datasourceId: 679, limit: 1 },
    { table: 't', columns: ['sku_name'], tsCol: 'ts', filterCol: undefined, filterVal: undefined, datasourceId: undefined, limit: 1 },
  ])
})

test('no row names nothing; a table that did not answer is not a name', async () => {
  const source = { table: 't', ts_col: 'ts' }
  assert.equal(await readRunningName(async () => ({ rows: [] }), source, 'sku'), '')
  assert.equal(await readRunningName(async () => null, source, 'sku'), null)
})
