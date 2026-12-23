import { useTranslation } from '@/i18n'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { apiErrorMessage } from '@/api/client'
import { fetchTwinLayout, saveTwinLayout } from '@/api/digitalTwin'
import useMimicEditorSession from '../monitor/useMimicEditorSession'
import { normalizeScene } from './twinDoc'

/**
 * The open 3D scene: loaded from the server, held in the same undoable editor
 * session Monitor uses, and saved back with the revision it was loaded at.
 *
 * `onConflict` runs when a save loses the revision race (409). The draft is left
 * exactly as it was: the caller offers "reload theirs" or "keep editing", and a
 * lost race never costs the admin their unsaved work.
 */
export default function useTwinDocument({ layoutId, notify, onConflict }) {
  const t = useTranslation()
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: ['twin-layout', layoutId],
    queryFn: () => fetchTwinLayout(layoutId),
    enabled: layoutId != null,
    // A background refetch must never replace a draft being edited.
    refetchOnWindowFocus: false,
    staleTime: Infinity,
  })
  const session = useMimicEditorSession()
  const { load, saved } = session
  const loadedFor = useRef(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (layoutId == null || !query.data || loadedFor.current === layoutId) return
    loadedFor.current = layoutId
    load(normalizeScene(query.data.doc), query.data.revision)
  }, [layoutId, query.data, load])

  // A different drawing starts from nothing: no leftover undo history.
  useEffect(() => {
    if (loadedFor.current !== null && loadedFor.current !== layoutId) {
      loadedFor.current = null
      load(null)
    }
  }, [layoutId, load])

  const draft = session.document
  const revision = session.session?.revision ?? null

  const save = useCallback(async () => {
    if (layoutId == null || !draft) return null
    setSaving(true)
    try {
      const row = await saveTwinLayout(layoutId, { revision, doc: draft })
      saved(draft, row.revision)
      queryClient.setQueryData(['twin-layout', layoutId], row)
      queryClient.invalidateQueries({ queryKey: ['twin-layouts'] })
      notify?.(t('Scene saved.'))
      return row
    } catch (e) {
      if (e?.response?.status === 409) {
        onConflict?.()
        return null
      }
      notify?.(apiErrorMessage(e, t('Failed to save the scene.')), 'error')
      return null
    } finally {
      setSaving(false)
    }
  }, [layoutId, draft, revision, saved, queryClient, notify, onConflict, t])

  /** Replace the draft with the server's current revision (after a 409). */
  const reload = useCallback(async () => {
    try {
      const result = await query.refetch({ throwOnError: true })
      load(normalizeScene(result.data.doc), result.data.revision)
    } catch (e) {
      notify?.(apiErrorMessage(e, t('The stored scene could not be loaded. Your draft is still intact.')), 'error')
    }
  }, [query, load, notify, t])

  return {
    scene: draft,
    revision,
    name: query.data?.name ?? null,
    loading: layoutId != null && (query.isPending || (!draft && !query.isError)),
    error: query.error,
    session: session.session,
    dirty: !!session.session?.dirty,
    saving,
    save,
    reload,
    preview: session.preview,
    commit: session.commit,
    beginGesture: session.beginGesture,
    endGesture: session.endGesture,
    abortGesture: session.abortGesture,
    undo: session.undo,
    redo: session.redo,
    cancel: session.cancel,
  }
}
