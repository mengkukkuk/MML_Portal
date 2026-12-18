import styles from '../MonitorPage.module.css'

/**
 * The editor workspace: a collapsible rail on each side of a centre column
 * (heading, toolbar, canvas, command bar). It owns the layout and the rail
 * toggles only; what goes in each slot is the caller's. Monitor fills them with
 * the 2D drawing, the digital twin with its 3D scene.
 *
 * This whole element is what goes full screen (`stageRef`), and `inert` while a
 * save is in flight so nothing can be edited under it.
 *
 * `chrome` is `useEditorChrome`'s result; only its rail state is used here.
 */
export default function EditorShell({
  stageRef, saving, chrome, head, toolbar, canvas, commandBar, palette, inspector,
  paletteTitle = 'Symbols', inspectorTitle = 'Inspector',
}) {
  return (
    <div
      className={`${styles.editorWorkspace} ${saving ? styles.editorWorkspaceSaving : ''}`}
      aria-busy={saving}
      inert={saving ? true : undefined}
      ref={stageRef}
    >
      <aside className={`${styles.editorPaletteRail} ${chrome.paletteOpen ? '' : styles.editorRailClosed}`}>
        <button
          type="button"
          className={styles.editorRailToggle}
          aria-expanded={chrome.paletteOpen}
          onClick={chrome.togglePalette}
        >
          {chrome.paletteOpen ? `Hide ${paletteTitle.toLowerCase()}` : paletteTitle}
        </button>
        {chrome.paletteOpen && <div className={styles.editorRailBody}>{palette}</div>}
      </aside>

      <main className={styles.editorCenter}>
        {head}
        {toolbar}
        <div className={styles.editorCanvas}>{canvas}</div>
        {commandBar}
      </main>

      <aside className={`${styles.editorInspectorRail} ${chrome.inspectorOpen ? '' : styles.editorRailClosed}`}>
        <button
          type="button"
          className={styles.editorRailToggle}
          aria-expanded={chrome.inspectorOpen}
          onClick={chrome.toggleInspector}
        >
          {chrome.inspectorOpen ? `Hide ${inspectorTitle.toLowerCase()}` : inspectorTitle}
        </button>
        {chrome.inspectorOpen && <div className={styles.editorRailBody}>{inspector}</div>}
      </aside>
    </div>
  )
}
