// Whether the Analysis page's "Ask the AI" panel is open or minimised to the right-edge rail.
// A per-viewer convenience kept in localStorage; blocked storage just means "open".
export const ASK_OPEN_KEY = 'mml.analysis.askOpen'

export function readAskOpen() {
  try {
    return globalThis.localStorage?.getItem(ASK_OPEN_KEY) !== '0'
  } catch {
    return true
  }
}

export function saveAskOpen(open) {
  try {
    globalThis.localStorage?.setItem(ASK_OPEN_KEY, open ? '1' : '0')
  } catch {
    // The panel still toggles when browser storage is unavailable.
  }
}
