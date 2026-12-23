// Smooth travel into position, hold, then retract over the mirrored interval.
function stroke(phase, start, end) {
  const t = Math.max(0, Math.min(1, (Math.min(phase, 1 - phase) - start) / (end - start)))
  return t * t * (3 - 2 * t)
}

export function fillerPose(phase) {
  return {
    lift: 0.13 - 0.14 * stroke(phase, 0, 0.27),
    fill: Math.max(0, Math.min(1, (phase - 0.27) / 0.46)),
  }
}

export function packerPose(phase) {
  return {
    jaw: 0.35 - 0.145 * stroke(phase, 0, 0.2),
    press: 0.30 - 0.12 * stroke(phase, 0.2, 0.42),
  }
}
