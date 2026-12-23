// Dimensions in the symbol's unit box. Shoulder pivot (-.33, -.16, 0),
// carton tops at .11, wrist to gripper underside .15.
export const UPPER = 0.53
export const FOREARM = 0.45

function ease(t) {
  const u = Math.max(0, Math.min(1, t))
  return u * u * (3 - 2 * u)
}

export function palletizerPose(phase) {
  // Swing above the cartons before descending. Reverse the path after a short dwell.
  const t = Math.min(phase, 1 - phase)
  const swing = ease(t / 0.29)
  const lower = ease((t - 0.29) / 0.17)
  const radius = 0.43 + 0.13 * swing
  const rise = 0.57 - 0.15 * lower
  // Solve the two rigid links in the turntable's vertical plane, elbow up.
  const elbow = -Math.acos((radius ** 2 + rise ** 2 - UPPER ** 2 - FOREARM ** 2) / (2 * UPPER * FOREARM))
  const shoulder = Math.atan2(rise, radius) - Math.atan2(FOREARM * Math.sin(elbow), UPPER + FOREARM * Math.cos(elbow))
  return { yaw: 1.15 * (1 - swing), shoulder, elbow, wrist: -shoulder - elbow }
}
