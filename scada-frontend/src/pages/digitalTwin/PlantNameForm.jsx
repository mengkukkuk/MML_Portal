import { useTranslation } from '@/i18n'
import { useState } from 'react'
import Button from '@mui/material/Button'
import { isLineCode, lineCodeFromName } from './lineCode'
import styles from './PlantGroups.module.css'

const NAME_TEXT = { region: 'Region name', factory: 'Factory name', branch: 'Branch name', line: 'Line name' }

/** One name, typed in place. A new line also needs the code its devices will use. */
export default function PlantNameForm({ kind, initial = '', withCode, busy, onSubmit, onCancel }) {
  const t = useTranslation()
  const [name, setName] = useState(initial)
  const [typedCode, setTypedCode] = useState(null)
  const code = typedCode ?? lineCodeFromName(name)
  const ready = !busy && name.trim() !== '' && (!withCode || isLineCode(code))
  return (
    <form className={styles.form} onSubmit={(e) => { e.preventDefault(); if (ready) onSubmit(name.trim(), code) }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel() } }}>
      <input autoFocus maxLength={128} value={name} placeholder={t(NAME_TEXT[kind])} aria-label={t(NAME_TEXT[kind])} onChange={(e) => setName(e.target.value)} />
      {withCode && (
        <input maxLength={64} value={code} placeholder={t('Code')} aria-label={t('Code')} aria-invalid={code !== '' && !isLineCode(code)}
          title={t('What devices and the API call this line. Letters, digits, - _ and . only.')} onChange={(e) => setTypedCode(e.target.value)} />
      )}
      <Button size="small" type="submit" variant="contained" disabled={!ready}>{t('Save')}</Button>
      <Button size="small" onClick={onCancel}>{t('Cancel')}</Button>
    </form>
  )
}
