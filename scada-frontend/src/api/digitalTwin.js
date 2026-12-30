import { apiClient } from './client'
import { createLatestBatcher } from './latestBatcher'

/**
 * Digital-twin API — mirrors scada-mml-backend/digi_twin/routers (read + admin).
 *
 * The twin lives in its own schema and its own router, so none of this goes
 * through the datasource header selection. Reads are open to any signed-in user
 * (with a valid licence); layout writes are admin-only and revision-checked: a
 * save carries the revision it loaded and a stale one is a 409.
 */

export async function fetchTwinLines() {
  const { data } = await apiClient.get('/digital-twin/lines')
  return data.lines // [{ id, code, name, active_sku_id }]
}

export async function fetchTwinLayouts(line) {
  const { data } = await apiClient.get(`/digital-twin/lines/${encodeURIComponent(line)}/layouts`)
  return data.layouts // [{ id, name, revision, updated_by, updated_at }]
}

export async function fetchTwinLayout(id) {
  const { data } = await apiClient.get(`/digital-twin/layouts/${id}`)
  return data // { id, line_id, name, doc, revision, updated_by, updated_at }
}

export async function createTwinLayout(line, { name, doc }) {
  const { data } = await apiClient.post(
    `/digital-twin/lines/${encodeURIComponent(line)}/layouts`, { name, doc },
  )
  return data
}

/** 409 when `revision` is no longer the stored one: reload, never overwrite. */
export async function saveTwinLayout(id, { revision, doc, name }) {
  const body = { revision, doc }
  if (name) body.name = name
  const { data } = await apiClient.put(`/digital-twin/layouts/${id}`, body)
  return data
}

export async function fetchTwinOverview(line) {
  const { data } = await apiClient.get('/digital-twin/overview', {
    params: { line: line ?? undefined },
  })
  return data // { line, kpi, devices: [...v_device_live + online], yield_trend, events }
}

/** Admin: create a production line. 409 when the code is taken, 422 for a bad code. */
export async function createTwinLine(line) {
  const { data } = await apiClient.post('/digital-twin/lines', line) // { code, name, branch_id? }
  return data // { id, code, name, active_sku_id, branch_id }
}

export async function renameTwinLine(code, name) {
  const { data } = await apiClient.patch(`/digital-twin/lines/${encodeURIComponent(code)}`, { name })
  return data
}

/** Admin: 409 while the line has scenes or devices. */
export async function deleteTwinLine(code) {
  await apiClient.delete(`/digital-twin/lines/${encodeURIComponent(code)}`)
}

// --- plant groups: region > factory > branch, with the lines and scenes in them
export async function fetchPlants() {
  const { data } = await apiClient.get('/digital-twin/plants')
  return data // { groups: [{ id, parent_id, level, name }], lines: [{ id, code, name, branch_id, devices }], scenes: [{ id, line_id, name }] }
}

/** The same tree for the Live stations page: every scene brings its cameras and machine cards. */
export async function fetchStations() {
  const { data } = await apiClient.get('/digital-twin/stations')
  return data // { groups, lines, scenes: [{ id, line_id, name, objects: [scene object] }] }
}

/** Admin: the level follows from the parent (none makes a region). 409 when a sibling has the name. */
export async function createPlantGroup({ name, parent_id }) {
  const { data } = await apiClient.post('/digital-twin/plant-groups', { name, parent_id })
  return data
}

export async function renamePlantGroup(id, name) {
  const { data } = await apiClient.patch(`/digital-twin/plant-groups/${id}`, { name })
  return data
}

/** 409 unless the group is empty. */
export async function deletePlantGroup(id) {
  await apiClient.delete(`/digital-twin/plant-groups/${id}`)
}

/** Move lines (by code) to a branch, or out of any with null. All of them or none. */
export async function assignTwinLines(lines, branchId) {
  await apiClient.post('/digital-twin/plant-groups/assign-lines', { lines, branch_id: branchId })
}

export async function deleteTwinLayout(id) {
  await apiClient.delete(`/digital-twin/layouts/${id}`)
}

// --- camera image folders (read-only; a camera's pictures live in a folder under the image root)
const folderPath = (folder) => `/digital-twin/image-folders/${encodeURIComponent(folder)}`

/** Admin: the folder names the editor offers for a camera's image source. */
export async function fetchImageFolders() {
  const { data } = await apiClient.get('/digital-twin/image-folders')
  return data.folders
}

/** A 404 is an answer, not an error: `folderMissing` says whether the folder itself is gone (vs. simply empty). */
async function frameAnswer(reading) {
  try {
    return { frame: await reading, folderMissing: false }
  } catch (e) {
    if (e?.response?.status === 404) {
      return { frame: null, folderMissing: e.response.data?.detail === 'Image folder not found' }
    }
    throw e
  }
}

/** The newest image of a folder: `{ frame, folderMissing }`, with `frame` null when there is none. */
export function fetchLatestFrame(folder) {
  return frameAnswer(apiClient.get(`${folderPath(folder)}/latest`).then(({ data }) => data))
}

const frameBatch = createLatestBatcher(async (folders) => {
  const { data } = await apiClient.post('/digital-twin/image-folders/latest', { folders })
  return data.results
}, { pick: (r) => r.frame })

/** `fetchLatestFrame` for a page of many cameras: folders asked for together leave as one request. */
export const fetchSharedFrame = (folder) => frameAnswer(frameBatch(folder))

export async function fetchImageDays(folder) {
  const { data } = await apiClient.get(`${folderPath(folder)}/days`)
  return data.days // [{ day: '20261218' | 'flat', count }]
}

export async function fetchImageFrames(folder, { day, limit = 24, offset = 0 }) {
  const { data } = await apiClient.get(`${folderPath(folder)}/images`, { params: { day, limit, offset } })
  return data // { images: [{ name, day, size, taken_at, mtime_ns, url, thumb_url }], total }
}

/**
 * Image bytes as a blob URL. An <img src> cannot send the Bearer header, so the bytes
 * come through the API client (same reason as components/mimic/useAssetUrl.js). The
 * caller owns the URL and revokes it.
 */
export async function fetchImageBlobUrl(url) {
  const { data } = await apiClient.get(url, { responseType: 'blob' })
  return URL.createObjectURL(data)
}

// --- Engineering setup: parameter values of one camera for one SKU
/** Definitions plus the value in force for `sku` (the line's active SKU when omitted). */
export async function fetchParameters(code, sku) {
  const { data } = await apiClient.get(`/digital-twin/devices/${encodeURIComponent(code)}/parameters`, {
    params: { sku: sku ?? undefined },
  })
  return data // { device, sku, config_version, parameters: [{ key, label, unit, min_value, max_value, step_value, default_value, value, overridden }] }
}

/** Admin. 409 when `expectedVersion` is no longer the camera's config version. */
export async function applyParameters(code, { sku, values, expectedVersion }) {
  const { data } = await apiClient.put(`/digital-twin/devices/${encodeURIComponent(code)}/parameters`, {
    sku, values, expected_version: expectedVersion ?? undefined,
  })
  return data // { config_version }
}

/** Admin: back to the definitions' defaults for one SKU. */
export async function resetParameters(code, { sku, expectedVersion }) {
  const { data } = await apiClient.post(
    `/digital-twin/devices/${encodeURIComponent(code)}/parameters/reset`, null,
    { params: { sku, expected_version: expectedVersion ?? undefined } },
  )
  return data // { config_version }
}

export async function fetchRecipes(code) {
  const { data } = await apiClient.get(`/digital-twin/devices/${encodeURIComponent(code)}/recipes`)
  return data.recipes // [{ sku, recipe_id, recipe_label }]
}

// --- Config & setup: SKUs, camera connection, recipes, parameter definitions (admin writes)
const dev = (code) => `/digital-twin/devices/${encodeURIComponent(code)}`

export async function fetchSkus() {
  const { data } = await apiClient.get('/digital-twin/skus')
  return data.skus // [{ id, code, name, description, active }]
}

export async function createSku({ code, name, description }) {
  const { data } = await apiClient.post('/digital-twin/skus', { code, name, description: description || null })
  return data
}

export async function patchSku(code, changes) {
  const { data } = await apiClient.patch(`/digital-twin/skus/${encodeURIComponent(code)}`, changes)
  return data
}

export async function deleteSku(code) {
  await apiClient.delete(`/digital-twin/skus/${encodeURIComponent(code)}`)
}

/** Admin: the SKU every camera of the line runs (null clears it). Bumps each camera's config version. */
export async function setActiveSku(line, sku) {
  const { data } = await apiClient.put(`/digital-twin/lines/${encodeURIComponent(line)}/active-sku`, { sku: sku ?? null })
  return data
}

export async function setRecipe(code, sku, { recipe_id: recipeId, recipe_label: recipeLabel }) {
  const { data } = await apiClient.put(`${dev(code)}/recipes/${encodeURIComponent(sku)}`, {
    recipe_id: recipeId, recipe_label: recipeLabel || null,
  })
  return data
}

export async function updateDevice(code, changes) {
  const { data } = await apiClient.patch(dev(code), changes)
  return data
}

export async function putParamDefs(code, defs) {
  const { data } = await apiClient.put(`${dev(code)}/parameters/defs`, { defs })
  return data
}

/** Admin: the device and everything it ever sent. */
export async function deleteTwinDevice(code) {
  await apiClient.delete(dev(code))
}

/** Every device of a line (or all) with its live state: [{ code, name, device_type, ip_address, port, enabled, config_version, ... }]. */
export async function fetchDevices(line) {
  const { data } = await apiClient.get('/digital-twin/devices', { params: { line: line ?? undefined } })
  return data.devices
}

// --- Config & setup: write a camera's values into one row of a data-source table (admin)
export async function fetchPlantTables(dsId) {
  const { data } = await apiClient.get(`/digital-twin/datasources/${dsId}/tables`)
  return data.tables // [name]
}

export async function fetchPlantColumns(dsId, table) {
  const { data } = await apiClient.get(`/digital-twin/datasources/${dsId}/tables/${encodeURIComponent(table)}/columns`)
  return data.columns // [{ name, data_type, numeric }]
}

export async function fetchSetupTarget(code) {
  const { data } = await apiClient.get(`${dev(code)}/setup-target`)
  return data // { target, writes: [...last 10], source_missing }
}

export async function saveSetupTarget(code, target) {
  const { data } = await apiClient.put(`${dev(code)}/setup-target`, target)
  return data
}

export async function deleteSetupTarget(code) {
  await apiClient.delete(`${dev(code)}/setup-target`)
}

/** What a write would change. Read-only on the server. */
export async function previewSetupWrite(code, sku) {
  const { data } = await apiClient.post(`${dev(code)}/setup-target/preview`, { sku })
  return data // { table, key_col, key_val, matched, changes: [{ column, old, new }], warnings }
}

/**
 * Writes the stored values of `sku` into the mapped row. The server takes nothing else from the client.
 * `_noRetry`: the client's blind retry of a 502 would send a refused write twice (and log it twice).
 */
export async function runSetupWrite(code, sku) {
  const { data } = await apiClient.post(`${dev(code)}/setup-target/write`, { sku }, { _noRetry: true })
  return data // { written: true, old, new }
}

/** Admin writes return the updated shared catalog. */
export async function saveTwinModel({ category, kind, file, name, size }) {
  const form = new FormData()
  form.append('category', category)
  form.append('kind', kind)
  if (file) {
    form.append('file', file)
    form.append('name', name)
    size.forEach(value => form.append('size', value))
  }
  const route = file ? 'models' : 'model-categories'
  const { data } = await apiClient.post(`/digital-twin/${route}`, form, { timeout: 90000 })
  return data
}

export async function fetchUploadedModels() {
  const { data } = await apiClient.get('/digital-twin/models')
  return data.models // [{ id, name, category, file, bytes, light, original_bytes }]; bytes: null = file missing
}

/** Scenes load `blob` from now on; the server keeps the original. */
export async function saveLightModel(id, blob) {
  const form = new FormData()
  form.append('file', blob, 'light.glb')
  const { data } = await apiClient.put(`/digital-twin/models/${encodeURIComponent(id)}/light`, form, { timeout: 90000 })
  return data // the whole models.json
}

export async function restoreOriginalModel(id) {
  const { data } = await apiClient.delete(`/digital-twin/models/${encodeURIComponent(id)}/light`)
  return data // the whole models.json
}

// --- Camera parameters: chosen columns of the one plant row a camera's binding matches
/** Admin picker: every column of the table and what the rule's row holds now. */
export async function probeCameraParams({ datasource_id, table, rows }) {
  const { data } = await apiClient.post('/digital-twin/camera-params/probe', { datasource_id, table, rows })
  return data // { table, matched, row_key, sku, columns: [{ name, data_type, kind, nullable, max_length, value, locked, missing }] }
}

const paramsPath = (layoutId, objectId) =>
  `/digital-twin/layouts/${layoutId}/objects/${encodeURIComponent(objectId)}/params`

export async function fetchCameraParams(layoutId, objectId) {
  const { data } = await apiClient.get(paramsPath(layoutId, objectId))
  return data // same shape as the probe, bound columns only
}

/** Never retried: a lost answer must not write twice. */
export async function writeCameraParams(layoutId, objectId, body) {
  const { data } = await apiClient.put(paramsPath(layoutId, objectId), body, { _noRetry: true })
  return data // { written: true, old, new }
}
