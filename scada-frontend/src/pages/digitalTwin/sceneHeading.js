const bearings = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
export const compassPoints = ['North', 'East', 'South', 'West']

// Interpolate the shortest arc, including crossings of the north/south seams.
export function compassTurn(start, index, progress) {
  const delta = -index * Math.PI / 2 - start
  const arc = Math.atan2(Math.sin(delta), Math.cos(delta))
  return start + arc * progress * progress * (3 - 2 * progress)
}

// OrbitControls measures the camera position from +Z. The camera looks
// back at its target, so the clockwise bearing from north (-Z) is opposite.
export function sceneHeading(azimuth) {
  const degrees = (Math.round(-azimuth * 180 / Math.PI) % 360 + 360) % 360
  return { degrees, bearing: bearings[Math.round(degrees / 45) % 8] }
}
