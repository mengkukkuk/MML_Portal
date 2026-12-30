import { useTranslation } from '@/i18n'
import UndoOutlined from '@mui/icons-material/UndoOutlined'
import RedoOutlined from '@mui/icons-material/RedoOutlined'
import RotateRightOutlined from '@mui/icons-material/RotateRightOutlined'
import OpenInFullOutlined from '@mui/icons-material/OpenInFullOutlined'
import ContentCopyOutlined from '@mui/icons-material/ContentCopyOutlined'
import DeleteOutlineOutlined from '@mui/icons-material/DeleteOutlineOutlined'
import RestartAltOutlined from '@mui/icons-material/RestartAltOutlined'
import FileUploadOutlined from '@mui/icons-material/FileUploadOutlined'
import FileDownloadOutlined from '@mui/icons-material/FileDownloadOutlined'
import SaveOutlined from '@mui/icons-material/SaveOutlined'
import styles from './EditorChrome.module.css'

function Command({ label, icon, ...props }) {
  return <button type="button" className={styles.command} {...props}>{icon}<span>{label}</span></button>
}

export default function MimicCommandBar({
  canUndo, canRedo, hasSelection, canRotate, canDuplicate, onDuplicate, dirty, saving,
  transformOn, canTransform, onTransform,
  onUndo, onRedo, onRotate, onDelete, onReset, onImport, onExport, onCancel, onSave,
}) {
  const t = useTranslation()
  return (
    <div className={styles.commandBar} role="toolbar" aria-label={t('Layout commands')}>
      <div className={styles.commandCluster}>
        <Command label={t('Undo')} icon={<UndoOutlined fontSize="small" />} disabled={saving || !canUndo} onClick={onUndo} />
        <Command label={t('Redo')} icon={<RedoOutlined fontSize="small" />} disabled={saving || !canRedo} onClick={onRedo} />
        <Command label={t('Rotate 90°')} icon={<RotateRightOutlined fontSize="small" />} disabled={saving || !canRotate} onClick={onRotate} />
        {onTransform && (
          <Command label={t('Transform')} icon={<OpenInFullOutlined fontSize="small" />} disabled={saving || !canTransform}
            title={t('Model transformation: pull a model’s edge to resize it (T)')} aria-pressed={transformOn} aria-keyshortcuts="t"
            onClick={onTransform} />
        )}
        {onDuplicate && <Command label={t('Duplicate')} icon={<ContentCopyOutlined fontSize="small" />} disabled={saving || !canDuplicate} onClick={onDuplicate} />}
        <Command label={t('Delete')} icon={<DeleteOutlineOutlined fontSize="small" />} disabled={saving || !hasSelection} onClick={onDelete} />
        <Command label={t('Reset')} icon={<RestartAltOutlined fontSize="small" />} disabled={saving} onClick={onReset} />
        {onImport && <Command label={t('Import')} icon={<FileUploadOutlined fontSize="small" />} disabled={saving} onClick={onImport} />}
        {onExport && <Command label={t('Export')} icon={<FileDownloadOutlined fontSize="small" />} disabled={saving} onClick={onExport} />}
      </div>
      <div className={styles.saveCluster}>
        <span className={`${styles.dirtyState} ${dirty ? styles.dirtyStateOn : ''}`}>
          <span aria-hidden="true" />{dirty ? t('Unsaved changes') : t('No changes')}
        </span>
        <button type="button" className={styles.cancelButton} disabled={saving} onClick={onCancel}>{t('Cancel')}</button>
        <button type="button" className={styles.saveButton} disabled={!dirty || saving} onClick={onSave}>
          <SaveOutlined fontSize="small" />{saving ? t('Saving…') : t('Save layout')}
        </button>
      </div>
    </div>
  )
}
