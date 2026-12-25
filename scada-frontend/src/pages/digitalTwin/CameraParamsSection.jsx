import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { fetchTwinLayout, saveTwinLayout } from '@/api/digitalTwin'
import { useTranslation } from '@/i18n'
import CameraParamsDialog from './CameraParamsDialog'
import { withCameraParams } from './cameraParams'
import { twinPath } from './twinLinks'
import styles from './CameraParams.module.css'

/**
 * The cameras drawn in the open scene, and which table columns each one is configured from.
 * The choice is saved on the camera object itself; saving goes on to Live Stations.
 */
export default function CameraParamsSection({ layoutId, sceneName, lineCode, lineName, cameras }) {
  const t = useTranslation()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [editing, setEditing] = useState(null)

  const save = async (config) => {
    // Onto the newest scene, so another admin's drawing is never put back to what we loaded.
    const latest = await fetchTwinLayout(layoutId)
    const doc = withCameraParams(latest.doc, editing.id, config)
    if (!doc) throw new Error(t('That camera is no longer in the scene.'))
    const row = await saveTwinLayout(layoutId, { revision: latest.revision, doc })
    queryClient.setQueryData(['twin-layout', layoutId], row)
    queryClient.invalidateQueries({ queryKey: ['twin-layouts'] })
    navigate(twinPath('stations', layoutId, lineCode))
  }

  return (
    <section className={styles.section} aria-labelledby="camera-params-title">
      <div className={styles.sectionHead}>
        <h3 id="camera-params-title">{t('Camera parameters')}</h3>
        <span className={styles.note}>{t('Scene: {name}', { name: sceneName })}</span>
      </div>

      {cameras.length === 0 ? (
        <p className={styles.note}>
          {t('No cameras in scene {name}.', { name: sceneName })}{' '}
          <Link to={twinPath('line', layoutId, lineCode)}>{t('Open the 3D line')}</Link>
        </p>
      ) : (
        <ul className={styles.cameraList}>
          {cameras.map((camera) => {
            const bound = camera.options?.cameraParams
            return (
              <li key={camera.id} className={styles.camera}>
                <strong>{camera.label}</strong>
                <span className={styles.binding}>
                  {bound
                    ? <><span className={styles.mono}>{bound.table}</span> · {t('{count} columns', { count: bound.columns.length })}</>
                    : t('No parameters chosen')}
                </span>
                <button type="button" className={`${styles.button} ${bound ? '' : styles.primary}`} onClick={() => setEditing(camera)}>
                  {bound ? t('Change parameters') : t('Choose parameters')}
                </button>
              </li>
            )
          })}
        </ul>
      )}

      {editing && (
        <CameraParamsDialog key={editing.id} camera={editing} lineName={lineName}
          onClose={() => setEditing(null)} onSave={save} />
      )}
    </section>
  )
}
