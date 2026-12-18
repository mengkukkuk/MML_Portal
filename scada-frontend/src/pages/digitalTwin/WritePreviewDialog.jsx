import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import { previewBlocked, previewLines } from './targetForm'
import styles from './ConfigSetup.module.css'

/**
 * What a write would change, in the data source's own words. The confirm button is only
 * there for a write that is about to happen (`onConfirm`), and is disabled unless the key
 * matches exactly one row — the server refuses every other case anyway.
 */
export default function WritePreviewDialog({ open, preview, sourceName, busy, onClose, onConfirm }) {
  const blocked = previewBlocked(preview)
  const lines = preview ? previewLines(preview) : []
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby="preview-title">
      <DialogTitle id="preview-title">{onConfirm ? 'Write to' : 'Preview for'} {sourceName ?? 'the data source'}</DialogTitle>
      <DialogContent>
        <ul className={styles.previewList} aria-label="Changes">
          {lines.map((l, i) => <li key={i} className={i === 0 && preview?.matched !== 1 ? styles.error : undefined}>{l}</li>)}
        </ul>
        {onConfirm && !blocked && (
          <p className={styles.hint}>Exactly one row will be updated. Nothing else in the data source is touched.</p>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>{onConfirm ? 'Cancel' : 'Close'}</Button>
        {onConfirm && (
          <Button variant="contained" onClick={onConfirm} disabled={blocked || busy}>Write to data source</Button>
        )}
      </DialogActions>
    </Dialog>
  )
}
