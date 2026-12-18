import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiErrorMessage } from '@/api/client'
import {
  applyParameters, fetchParameters, fetchRecipes, putParamDefs, setRecipe, updateDevice,
} from '@/api/digitalTwin'
import DataSourceSection from './DataSourceSection'
import ParamDefsEditor from './ParamDefsEditor'
import ParameterRow from './ParameterRow'
import { changedValues, pullStatus } from './setupForm'
import { defRows, defsPayload, validateConnection, validateDefs } from './setupModel'
import styles from './ConfigSetup.module.css'

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/**
 * Everything configurable about one camera: connection, the recipe it runs for the chosen SKU,
 * its parameter definitions, and the values for that SKU. Each part has its own Save so one
 * mistake never blocks or drags along the others.
 */
export default function CameraConfigCard({ device, sku, canEdit, notify }) {
  const code = device.code
  const queryClient = useQueryClient()
  const [conn, setConn] = useState(null)
  const [recipeForm, setRecipeForm] = useState(null)
  const [defs, setDefs] = useState(null)
  const [edited, setEdited] = useState({})
  const [baseVersion, setBaseVersion] = useState(null)

  const params = useQuery({ queryKey: ['twin-params', code, sku], queryFn: () => fetchParameters(code, sku), refetchInterval: 8000 })
  const recipes = useQuery({ queryKey: ['twin-recipes', code], queryFn: () => fetchRecipes(code) })
  const serverParams = params.data?.parameters ?? []
  const version = params.data?.config_version ?? device.config_version

  // A different SKU is a different set of values and a different recipe: drop unsaved edits.
  useEffect(() => { setEdited({}); setBaseVersion(null); setRecipeForm(null) }, [sku])

  const baseConn = { name: device.name, ip_address: device.ip_address ?? '', port: device.port == null ? '' : String(device.port), enabled: device.enabled }
  const connForm = conn ?? baseConn
  const connError = validateConnection(connForm)
  const connDirty = conn != null && !same(conn, baseConn)

  const recipe = (recipes.data ?? []).find((r) => r.sku === sku)
  const baseRecipe = { recipe_id: recipe ? String(recipe.recipe_id) : '', recipe_label: recipe?.recipe_label ?? '' }
  const recForm = recipeForm ?? baseRecipe
  const recError = !/^\d+$/.test(recForm.recipe_id.trim()) ? 'Recipe id must be a whole number (0 or more).' : null
  const recDirty = recipeForm != null && !same(recipeForm, baseRecipe)

  const defRowsNow = defs ?? defRows(serverParams)
  const defsError = Object.keys(validateDefs(defRowsNow).errors).length > 0
  const defsDirty = defs != null && !same(defs, defRows(serverParams))

  const merged = Object.fromEntries(serverParams.map((p) => [p.key, p.key in edited ? edited[p.key] : p.value]))
  const changes = changedValues(serverParams, merged)
  const valuesDirty = Object.keys(changes).length > 0
  const stale = valuesDirty && baseVersion != null && params.data && params.data.config_version !== baseVersion

  const invalidate = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ['twin-params', code] }),
    queryClient.invalidateQueries({ queryKey: ['twin-recipes', code] }),
    queryClient.invalidateQueries({ queryKey: ['twin-devices'] }),
    queryClient.invalidateQueries({ queryKey: ['twin-overview'] }),
  ])
  const save = useMutation({
    mutationFn: (job) => job.run(),
    onSuccess: async (_r, job) => { job.after?.(); await invalidate(); notify('success', job.done) },
    onError: (e, job) => notify('error', e?.response?.status === 409 && job.conflict
      ? job.conflict : apiErrorMessage(e, `Could not ${job.what}.`)),
  })

  // Used by "Save & write": the values are stored first, then the preview shows what would be written.
  const saveValuesNow = async () => {
    await applyParameters(code, { sku, values: changes, expectedVersion: baseVersion ?? params.data.config_version })
    setEdited({}); setBaseVersion(null)
    await invalidate()
  }

  const status = pullStatus({ ...device, config_version: version }, Date.now())
  const ro = !canEdit
  const set = (setter, cur) => (field, value) => setter({ ...cur, [field]: value })

  return (
    <article className={styles.card} aria-label={`Camera ${code}`}>
      <header className={styles.cardHead}>
        <span className={styles.code}>{code}</span>
        <h3>{device.name}</h3>
        <span className={`${styles.pull} ${styles[`pull_${status.state}`]}`} role="status">{status.text}</span>
        <span className={styles.version}>v{version}</span>
      </header>
      {ro && <p className={styles.hint}>Only an administrator can change this.</p>}

      <section className={styles.part} aria-label={`${code} connection`}>
        <h4>Connection</h4>
        <div className={styles.fields}>
          <label className={`${styles.field} ${styles.fieldWide}`}><span>Name</span>
            <input value={connForm.name} disabled={ro} onChange={(e) => set(setConn, connForm)('name', e.target.value)} /></label>
          <label className={styles.field}><span>IP address</span>
            <input value={connForm.ip_address} disabled={ro} placeholder="10.0.0.5" onChange={(e) => set(setConn, connForm)('ip_address', e.target.value)} /></label>
          <label className={styles.field}><span>Port</span>
            <input value={connForm.port} disabled={ro} inputMode="numeric" onChange={(e) => set(setConn, connForm)('port', e.target.value)} /></label>
          <label className={styles.check}><input type="checkbox" checked={connForm.enabled} disabled={ro}
            onChange={(e) => set(setConn, connForm)('enabled', e.target.checked)} /> Enabled</label>
        </div>
        <p className={styles.hint}>These describe the camera for people and for the device itself. The portal does not call the camera.</p>
        {connDirty && connError && <p className={styles.error} role="alert">{connError}</p>}
        {canEdit && (
          <button type="button" className={`${styles.button} ${styles.primary}`} disabled={!connDirty || !!connError || save.isPending}
            onClick={() => save.mutate({
              what: 'save the connection', done: `${code} connection saved`, after: () => setConn(null),
              run: () => updateDevice(code, {
                name: connForm.name.trim(), ip_address: connForm.ip_address.trim() || null,
                port: connForm.port.trim() === '' ? null : Number(connForm.port), enabled: connForm.enabled,
              }),
            })}>Save connection</button>
        )}
      </section>

      <section className={styles.part} aria-label={`${code} recipe`}>
        <h4>Recipe{sku ? ` for ${sku}` : ''}</h4>
        {!sku ? <p className={styles.hint}>Choose or create a SKU first.</p> : (
          <>
            <div className={styles.fields}>
              <label className={styles.field}><span>Recipe id</span>
                <input value={recForm.recipe_id} disabled={ro} inputMode="numeric" onChange={(e) => set(setRecipeForm, recForm)('recipe_id', e.target.value)} /></label>
              <label className={`${styles.field} ${styles.fieldWide}`}><span>Recipe label</span>
                <input value={recForm.recipe_label} disabled={ro} placeholder="ST-01_demo.mvapp" onChange={(e) => set(setRecipeForm, recForm)('recipe_label', e.target.value)} /></label>
            </div>
            {recDirty && recError && <p className={styles.error} role="alert">{recError}</p>}
            {canEdit && (
              <button type="button" className={`${styles.button} ${styles.primary}`} disabled={!recDirty || !!recError || save.isPending}
                onClick={() => save.mutate({
                  what: 'save the recipe', done: `${code} recipe saved`, after: () => setRecipeForm(null),
                  run: () => setRecipe(code, sku, { recipe_id: Number(recForm.recipe_id), recipe_label: recForm.recipe_label.trim() }),
                })}>Save recipe</button>
            )}
          </>
        )}
      </section>

      <section className={styles.part} aria-label={`${code} parameter definitions`}>
        <h4>Parameter definitions</h4>
        <p className={styles.hint}>What can be tuned on this camera, and its allowed range. Applies to every SKU.</p>
        <ParamDefsEditor rows={defRowsNow} onChange={setDefs} disabled={ro} idPrefix={`${code}-def`} />
        {canEdit && (
          <button type="button" className={`${styles.button} ${styles.primary}`} disabled={!defsDirty || defsError || save.isPending}
            onClick={() => save.mutate({
              what: 'save the definitions', done: `${code} definitions saved`, after: () => setDefs(null),
              run: () => putParamDefs(code, defsPayload(defRowsNow)),
            })}>Save definitions</button>
        )}
      </section>

      <section className={styles.part} aria-label={`${code} values`}>
        <h4>Values{sku ? ` for ${sku}` : ''}</h4>
        {!sku ? <p className={styles.hint}>Choose or create a SKU first.</p>
          : serverParams.length === 0 ? <p className={styles.hint}>No parameters defined yet.</p> : (
            <div className={styles.valueRows}>
              {serverParams.map((p) => (
                <ParameterRow key={p.key} param={p} value={merged[p.key]} disabled={ro}
                  onChange={(v) => { if (baseVersion == null) setBaseVersion(params.data.config_version); setEdited((e) => ({ ...e, [p.key]: v })) }} />
              ))}
            </div>
          )}
        {stale && (
          <p className={styles.error} role="alert">
            Someone else changed this camera&apos;s values.{' '}
            <button type="button" className={styles.button} onClick={() => { setEdited({}); setBaseVersion(null) }}>Reload values</button>
          </p>
        )}
        {canEdit && sku && serverParams.length > 0 && (
          <button type="button" className={`${styles.button} ${styles.primary}`} disabled={!valuesDirty || stale || save.isPending}
            onClick={() => save.mutate({
              what: 'save the values', done: `${code} values saved — the camera takes them on its next config pull`,
              conflict: "Someone else changed this camera's values. Reload them and try again.",
              after: () => { setEdited({}); setBaseVersion(null) },
              run: () => applyParameters(code, { sku, values: changes, expectedVersion: baseVersion ?? params.data.config_version }),
            })}>Save values</button>
        )}
      </section>
      <DataSourceSection code={code} sku={sku} params={serverParams} canEdit={canEdit} notify={notify}
        hasUnsavedValues={valuesDirty} saveValues={saveValuesNow} />
    </article>
  )
}
