import { LoadingManager } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

// Accept only embedded resources. The sole network request is the catalogued GLB.
export class LocalLoader {
  load(url, onLoad, _onProgress, onError) {
    this.read(url).then(onLoad, onError)
  }

  async read(url) {
    // An uploaded file's name is never used again, so the browser's own copy is always right.
    const cache = url.includes('/digital-twin/uploads/') ? 'default' : 'no-cache'
    const response = await fetch(url, { cache, redirect: 'error' })
    if (!response.ok) throw new Error(`Model request returned ${response.status}`)
    return this.parse(await response.arrayBuffer())
  }

  async parse(data) {
    if (data.byteLength < 12 || new DataView(data).getUint32(0, true) !== 0x46546c67) {
      throw new Error('Expected a binary GLB file')
    }
    const manager = new LoadingManager()
    manager.setURLModifier(resource => {
      if (/^(blob:|data:)/.test(resource)) return resource
      throw new Error('Expected embedded GLB resources')
    })
    return new GLTFLoader(manager).parseAsync(data, '')
  }
}
