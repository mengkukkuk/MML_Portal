import { useTranslation } from '@/i18n'
import { useModelLibrary } from './ModelLibraryProvider'
import { useEffect, useRef, useState } from 'react'
import styles from './DigitalTwin.module.css'
import { Canvas, useThree } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import { MOUSE, Plane, Raycaster, TOUCH, Vector2, Vector3 } from 'three'
import { GlbContext } from './objects/LibraryModel'
import { OutlineContext } from './objects/parts'
import SceneCompass from './SceneCompass'
import TwinViewBar from './TwinViewBar'
import useCameraFlight from './useCameraFlight'
import { HOME_POSITION, MAX_DISTANCE, MAX_POLAR, MIN_DISTANCE } from './viewCamera'
import FloorGrid from './FloorGrid.jsx'
import { signalFor } from './signals'
import Signal3D from './objects/Signal3D'
import Camera3D from './objects/Camera3D'
import Conveyor3D from './objects/Conveyor3D'
import Machine3D from './objects/Machine3D'
import Product3D from './objects/Product3D'
import ReleasedProducts from './objects/ReleasedProducts'
import { isTemplate } from './workflow'
import { network } from './beltLinks'

const FLOOR = new Plane(new Vector3(0, 1, 0), 0)

// What a drag does. With the hand, one finger (or the left button) moves the view and two turn
// it; without, the other way round. Pinching zooms either way.
const TURN = {
  mouseButtons: { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN },
  touches: { ONE: TOUCH.ROTATE, TWO: TOUCH.DOLLY_PAN },
}
const HAND = {
  mouseButtons: { LEFT: MOUSE.PAN, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.ROTATE },
  touches: { ONE: TOUCH.PAN, TWO: TOUCH.DOLLY_ROTATE },
}
// Drawing a belt looks straight down and cannot turn, so every drag moves the view.
const PLAN = {
  mouseButtons: { LEFT: MOUSE.PAN, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN },
  touches: { ONE: TOUCH.PAN, TWO: TOUCH.DOLLY_PAN },
}

/**
 * Lets code outside the canvas ask "where on the floor is this screen point?":
 * `probeRef.current(clientX, clientY)` -> [x, z] in metres, or null when the ray misses
 * the floor (above the horizon). Editing uses it for drag-and-drop and dragging.
 */
function FloorProbe({ probeRef }) {
  const { camera, gl } = useThree()
  useEffect(() => {
    const ray = new Raycaster()
    const ndc = new Vector2()
    const hit = new Vector3()
    probeRef.current = (clientX, clientY) => {
      const r = gl.domElement.getBoundingClientRect()
      ndc.set(((clientX - r.left) / r.width) * 2 - 1, -(((clientY - r.top) / r.height) * 2 - 1))
      ray.setFromCamera(ndc, camera)
      return ray.ray.intersectPlane(FLOOR, hit) ? [hit.x, hit.z] : null
    }
    return () => { probeRef.current = null }
  }, [camera, gl, probeRef])
  return null
}

function useViewToggle(name, fallback) {
  const key = 'digitalTwin.' + name
  const [value, setValue] = useState(() => {
    try {
      const saved = localStorage.getItem(key)
      return saved == null ? fallback : saved === 'true'
    } catch {
      return fallback
    }
  })
  return [value, event => {
    const checked = event.target.checked
    setValue(checked)
    try {
      localStorage.setItem(key, String(checked))
    } catch {
      // Scene controls also work when storage is disabled.
    }
  }]
}

/**
 * The 3D scene: floor, lights, orbit camera and the scene's objects.
 *
 * `speeds` / `tones` are Map<objectId, ...> resolved by useTwinLive; this component
 * only draws them. `animate` false freezes products at their stored position (the
 * editor, so a moving product cannot slip out from under the cursor). `children`
 * are extra scene nodes. `workflow` (live view only) is useWorkflow's result: released
 * products are drawn and templates hidden. `probeRef` receives the floor probe (see FloorProbe).
 * A press on an object (`onObjectDown`) stops the orbit camera at once, so dragging
 * an object never also swings the view; `controlsEnabled` brings it back. `planLocked` keeps the
 * view from above while a belt is drawn; `fullscreen` (useTwinFullscreen's result) offers full screen.
 * `hand` / `onHand` are the hand tool's state, a useState pair. `outline` false leaves out the
 * selected object's outline, for a caller that draws its own.
 */
export default function TwinScene({
  scene, speeds, diverts, tones, signals, readings, inspection, selectedId, onSelect, onObjectDown, animate = true,
  controlsEnabled = true, planLocked = false, probeRef, workflow, fullscreen, hand, onHand, outline = true, children,
}) {
  const { models } = useModelLibrary()
  const [white, changeBackground] = useViewToggle('whiteBackground', false)
  const [grid, changeGrid] = useViewToggle('gridVisible', true)
  const [numbers, changeNumbers] = useViewToggle('gridNumbers', false)
  const t = useTranslation()
  const [controls, setControls] = useState(null)
  const fly = useCameraFlight(controls, planLocked)
  const enabledRef = useRef(controlsEnabled)
  enabledRef.current = controlsEnabled
  // With the hand a press moves the view, even when it lands on an object.
  const down = onObjectDown && !hand && ((o, e) => {
    // Orbit's own pointerdown has already run (the canvas sees it before the
    // scene does); switching it off here stops it rotating on the moves that follow.
    if (controls) controls.enabled = false
    // However the press ends - even if the caller declines to start a drag - the camera
    // gets its say again, so a refused press can never leave the view locked.
    window.addEventListener('pointerup', () => {
      if (controls) controls.enabled = enabledRef.current
    }, { once: true })
    onObjectDown(o, e)
  })
  const byId = new Map(scene.objects.map((o) => [o.id, o]))
  const net = network(scene)
  // Whose turn it is at each junction and splitter: one count for released and hand-placed products.
  const [ownTurns] = useState(() => new Map())
  const turns = workflow?.run.turns ?? ownTurns
  const common = (o) => ({
    model: models.get(o.options?.variant),
    obj: o, selected: o.id === selectedId, onSelect, onObjectDown: down || undefined, animate,
  })
  return (
    <>
      <Canvas
        camera={{ position: HOME_POSITION, fov: 45 }}
        dpr={[1, 2]}
        onPointerMissed={() => onSelect?.(null)}
      >
        <color attach="background" args={[white ? '#ffffff' : '#0b1220']} />
        <ambientLight intensity={0.7} />
        <directionalLight position={[8, 14, 6]} intensity={1.2} />
        {grid && <FloorGrid white={white} numbers={numbers} />}
        <OrbitControls ref={setControls} makeDefault enabled={controlsEnabled}
          maxPolarAngle={MAX_POLAR} minDistance={MIN_DISTANCE} maxDistance={MAX_DISTANCE}
          {...(planLocked ? PLAN : hand ? HAND : TURN)} />
        <OutlineContext.Provider value={outline}>
        <GlbContext.Provider value={{ readings, inspection, clipReleases: workflow?.run.clipReleases }}>
          {scene.objects.map((o) => {
            // In the live view a template is only seen as the copies machines release.
            if (workflow && isTemplate(o)) return null
            if (signalFor(o)) return <Signal3D key={o.id} {...common(o)} signal={signals?.get(o.id)} />
            if (o.type === 'conveyor') return <Conveyor3D key={o.id} {...common(o)} net={net} speed={speeds.get(o.id)} />
            if (o.type === 'machine') return <Machine3D key={o.id} {...common(o)} tone={tones.get(o.id)} note={workflow?.notes.get(o.id)} cycles={workflow?.run.cycles} />
            if (o.type === 'camera') return <Camera3D key={o.id} {...common(o)} tone={tones.get(o.id)} />
            return (
              <Product3D
                key={o.id}
                {...common(o)}
                belt={byId.get(o.options?.conveyorId) ?? null}
                net={net}
                turns={turns}
                diverts={diverts}
                speed={speeds.get(o.id)}
              />
            )
          })}
          {workflow && (
            <ReleasedProducts
              run={workflow.run} scene={scene} net={net} speeds={speeds} diverts={diverts} models={models}
              selectedId={selectedId} onSelect={onSelect} onChange={workflow.changed}
            />
          )}
        </GlbContext.Provider>
        </OutlineContext.Provider>
        {probeRef && <FloorProbe probeRef={probeRef} />}
        {children}
      </Canvas>
      {/* The panels beside this take their light or dark colours from it. */}
      <div className={styles.viewCorner} data-twin-background={white ? 'white' : 'dark'}>
        <SceneCompass controls={controls} fly={fly} white={white} />
        <div className={styles.viewControls} role="group" aria-label={t('Scene view')}>
          <label><input type="checkbox" checked={white} onChange={changeBackground} />{t('White background')}</label>
          <div>
            <label><input type="checkbox" checked={grid} onChange={changeGrid} />{t('Grid')}</label>
            {grid && <span>1 m × 1 m</span>}
          </div>
          <label><input type="checkbox" checked={grid && numbers} disabled={!grid} onChange={changeNumbers} />{t('Numbers (m)')}</label>
        </div>
      </div>
      <TwinViewBar controls={controls} fly={fly} scene={scene} white={white} hand={hand} onHand={onHand}
        planLocked={planLocked} selectedId={selectedId} fullscreen={fullscreen} />
    </>
  )
}
