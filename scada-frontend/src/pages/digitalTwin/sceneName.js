/** Why this scene name cannot be used on a line, or '' when it can. */
export function sceneNameProblem(name, layouts, exceptId = null) {
  const n = String(name ?? '').trim()
  if (!n) return 'Enter a name for the scene.'
  if (n.length > 128) return 'Use at most 128 characters.'
  const clash = layouts.some((l) => l.id !== exceptId && l.name.trim().toLowerCase() === n.toLowerCase())
  return clash ? `A scene called “${n}” already exists on this line.` : ''
}
