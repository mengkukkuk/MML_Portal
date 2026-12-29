/**
 * shrinkModel - a lighter copy of a GLB file, made in a worker so the page stays usable.
 * Resolves to shrinkGlb's result; never rejects.
 */
const TIMEOUT_MS = 120_000 // the largest upload takes a few seconds; a stuck worker must not lock the dialog

export async function shrinkModel(blob) {
  const failed = { data: null, reason: 'failed', before: { bytes: blob.size, triangles: 0 }, after: null }
  let worker
  let timer
  try {
    const buffer = await blob.arrayBuffer()
    worker = new Worker(new URL('./glbShrink.worker.js', import.meta.url), { type: 'module' })
    return await new Promise(resolve => {
      timer = setTimeout(() => resolve(failed), TIMEOUT_MS)
      worker.onmessage = event => resolve(event.data)
      worker.onerror = () => resolve(failed)
      worker.onmessageerror = () => resolve(failed)
      worker.postMessage(buffer, [buffer])
    })
  } catch {
    return failed
  } finally {
    clearTimeout(timer)
    worker?.terminate()
  }
}

/** Why there is no light version, in the reader's words (a messages.js key). */
export const NO_LIGHT = {
  small: 'This model is already light. The original will be used.',
  shape: 'Could not make a light version. The original will be used.',
  failed: 'Could not make a light version. The original will be used.',
}

export const fileSize = bytes => bytes < 100_000
  ? `${Math.max(1, Math.round(bytes / 1000))} KB`
  : `${(bytes / 1_000_000).toFixed(1)} MB`
