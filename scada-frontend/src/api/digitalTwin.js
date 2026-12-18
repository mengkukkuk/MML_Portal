import { apiClient } from './client'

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
export async function createTwinLine({ code, name }) {
  const { data } = await apiClient.post('/digital-twin/lines', { code, name })
  return data // { id, code, name, active_sku_id }
}

export async function deleteTwinLayout(id) {
  await apiClient.delete(`/digital-twin/layouts/${id}`)
}
