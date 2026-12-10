import { nullTextFor } from '../mimic/nullText.js'

/**
 * "Show text when the value is NULL" for Live panels — the same opt-in the
 * Monitor bindings use (options.null_display / options.null_text, see
 * mimic/nullText.js), applied per panel to every value column it binds.
 *
 * A NULL row is normally skipped, so the tile keeps the last value. Opted in,
 * it becomes a reading of its own: `{ value: null, isNull: true, ts }`. It goes
 * into `latest` only, never into the plotted points, so every chart keeps
 * drawing the numbers it has and only the printed value turns into the word.
 */

/** Reading to store for a NULL `raw`, or null when it should be skipped. */
export function nullReadingFor(options, raw, ts) {
  if (raw != null || nullTextFor(options) == null) return null
  return { value: null, isNull: true, ts }
}

