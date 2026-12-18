/**
 * Distance along a belt after one frame, wrapping from the end back to the start.
 * Anything that is not a sane step (negative or NaN time, a stopped or NaN speed, a
 * zero-length belt) leaves the product where it is; a very long frame - a background
 * tab throttled for a minute - still lands on the belt rather than far past its end.
 */
export function advance(s, mps, dt, length) {
  if (!(length > 0) || !Number.isFinite(mps) || !Number.isFinite(dt) || mps <= 0 || dt <= 0) return s
  const next = (s + mps * dt) % length
  return next < 0 ? next + length : next
}
