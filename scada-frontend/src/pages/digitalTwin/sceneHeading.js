const bearings = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']

// OrbitControls measures the camera position from +Z. The camera looks
// back at its target, so the clockwise bearing from north (-Z) is opposite.
export function sceneHeading(azimuth) {
  const degrees = (Math.round(-azimuth * 180 / Math.PI) % 360 + 360) % 360
  return { degrees, bearing: bearings[Math.round(degrees / 45) % 8] }
}
