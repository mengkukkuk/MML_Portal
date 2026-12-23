import { translate } from '../../i18n/translate.js'

const english = (text, params) => translate('en', text, params)

/** Why this scene name cannot be used on a line, or '' when it can. */
export function sceneNameProblem(name, layouts, exceptId = null, t = english) {
  const n = String(name ?? '').trim()
  if (!n) return t('Enter a name for the scene.')
  if (n.length > 128) return t('Use at most 128 characters.')
  const clash = layouts.some((l) => l.id !== exceptId && l.name.trim().toLowerCase() === n.toLowerCase())
  return clash ? t('A scene called “{name}” already exists on this line.', { name: n }) : ''
}
