/**
 * UploadedModels - admin list of the uploaded 3D models: how big each is, and a switch between
 * its light version and its original. A scene stores a model's id, so every scene using it
 * follows at its next page load.
 */
import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from '@/i18n'
import { apiErrorMessage } from '@/api/client'
import { fetchUploadedModels, restoreOriginalModel, saveLightModel } from '@/api/digitalTwin'
import { libraryKey } from './ModelLibraryProvider'
import { modelLibrary } from './modelLibrary'
import { NO_LIGHT, fileSize, shrinkModel } from './shrinkModel'
import styles from './ConfigSetup.module.css'

export const uploadedKey = ['twin-uploaded-models']

export default function UploadedModels() {
  const t = useTranslation()
  const client = useQueryClient()
  const query = useQuery({ queryKey: uploadedKey, queryFn: fetchUploadedModels })
  const [working, setWorking] = useState(null) // the id of the model being changed
  const [note, setNote] = useState(null) // { id, text }: what happened to the last one
  const models = query.data ?? []

  const run = async (model, action) => {
    setWorking(model.id)
    setNote(null)
    try {
      const catalog = await action()
      if (!catalog) return
      await client.cancelQueries({ queryKey: libraryKey })
      client.setQueryData(libraryKey, modelLibrary(catalog))
    } catch (e) {
      setNote({ id: model.id, text: apiErrorMessage(e, t('Could not change this model. Try again.')) })
    } finally {
      // Also after a refusal: someone else may have changed it first.
      await client.invalidateQueries({ queryKey: uploadedKey })
      setWorking(null)
    }
  }

  const lighten = model => run(model, async () => {
    const response = await fetch(`${import.meta.env.BASE_URL}digital-twin/${model.file}`)
    if (!response.ok) {
      setNote({ id: model.id, text: t('File not found') })
      return null
    }
    const { data, reason } = await shrinkModel(await response.blob())
    if (data) return saveLightModel(model.id, new Blob([data]))
    setNote({ id: model.id, text: t(NO_LIGHT[reason]) })
    return null
  })

  if (query.isError) {
    return <p role="alert" className={styles.error}>{apiErrorMessage(query.error, t('Could not load the uploaded models.'))}</p>
  }
  if (!models.length) return null
  return (
    <div className={styles.part}>
      <h4>{t('Uploaded models')}</h4>
      <ul className={styles.modelRows}>
        {models.map(model => {
          const { light } = model
          return (
            <li key={model.id} className={styles.modelRow}>
              <span className={styles.modelName}>{model.name} <span className={styles.hint}>{t(model.category)}</span></span>
              <span className={styles.version}>
                {model.bytes === null ? t('File not found')
                  : light && model.original_bytes !== null ? t('{size}, was {original}', { size: fileSize(model.bytes), original: fileSize(model.original_bytes) })
                    : fileSize(model.bytes)}
              </span>
              {(light || model.bytes !== null) && (
                <button type="button" className={styles.button} disabled={working !== null}
                  aria-label={`${light ? t('Use original') : t('Make lighter')}: ${model.name}`}
                  onClick={() => light ? run(model, () => restoreOriginalModel(model.id)) : lighten(model)}>
                  {working === model.id
                    ? (light ? t('Switching…') : t('Making a light version…'))
                    : (light ? t('Use original') : t('Make lighter'))}
                </button>
              )}
              {note?.id === model.id && <p role="status" className={styles.modelNote}>{note.text}</p>}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
