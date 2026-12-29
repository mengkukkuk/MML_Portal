/** Runs glbShrink off the page's main thread: one message in (the file's bytes), one result out. */
import { shrinkGlb } from './glbShrink.js'

self.onmessage = async ({ data }) => {
  const result = await shrinkGlb(data)
  self.postMessage(result, result.data ? [result.data.buffer] : [])
}
