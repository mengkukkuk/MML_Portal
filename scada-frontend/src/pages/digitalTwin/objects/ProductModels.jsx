/**
 * The products of the cigarette, printing and pharmaceutical lines, drawn in a unit cube
 * that obj.size stretches. A packaged level shows what it holds (20 sticks, 10 packs,
 * 10 tablets), and obj.color recolours the one thing that tells two SKUs apart.
 */
import { BoxGeometry, CylinderGeometry } from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { MODEL_COLORS } from '../productTypes'
import { Box, Round, dark } from './shapes'

// Counted parts are merged into one geometry each, shared by every product on the belts:
// a full line of packs would otherwise cost twenty draw calls apiece.
const repeat = (make, places) => mergeGeometries(places.map(at => make().translate(...at)))
const block = (w, h, d) => () => new BoxGeometry(w, h, d)
// `fx` and `fz` are separate so a disc stays round after the uneven stretch of obj.size.
const disc = (fx, h, fz) => () => new CylinderGeometry(0.5, 0.5, h, 16).scale(fx, 1, fz)
const spread = (count, pitch) => Array.from({ length: count }, (_, i) => (i - (count - 1) / 2) * pitch)

function Part({ geometry, color, ...material }) {
  return (
    <mesh geometry={geometry}>
      <meshStandardMaterial color={color} {...material} />
    </mesh>
  )
}

const cork = MODEL_COLORS['cig-stick']
const gold = '#c9a24a'
const livery = MODEL_COLORS['cig-pack']
const paper = MODEL_COLORS['paper-sheet']
const card = '#e9e4d8'
const ink = '#4b535c'
const cyan = '#00a7e1'
const CMYK = [cyan, '#e0218a', '#ffd400', '#1c1c1c']

function CigaretteStick({ color = cork, size }) {
  // As thick as it is tall, whatever the width of its (easier to click) bounding box.
  return (
    <group rotation-z={-Math.PI / 2} scale={[1, 1, Math.min(1, size[1] / size[2])]}>
      <Round y={-0.14} height={0.72} radius={0.5} color={paper} />
      <Round y={-0.502} height={0.01} radius={0.44} color="#7a4a24" />
      <Round y={0.22} height={0.025} radius={0.51} color={gold} />
      <Round y={0.36} height={0.28} radius={0.5} color={color} />
    </group>
  )
}

// A king-size pack is seven, six and seven filter tips deep.
const tips = repeat(disc(0.128, 0.12, 0.256), [[7, -0.28], [6, 0], [7, 0.28]]
  .flatMap(([count, z]) => spread(count, 0.135).map(x => [x, 0.38, z])))

function CigarettePack({ color = livery }) {
  return <>
    <Box at={[0, -0.11, 0]} size={[1, 0.78, 1]} color={color} />
    <Box at={[0, 0.25, 0]} size={[1.02, 0.05, 1.02]} color={gold} />
    <Box at={[0, 0.3, 0]} size={[0.96, 0.06, 0.92]} color="#d9d6ce" />
    {[-0.505, 0.505].map(z => <Box key={z} at={[0, -0.13, z]} size={[0.7, 0.34, 0.02]} color={paper} />)}
    <Part geometry={tips} color={cork} />
    {/* The flip-top lid, standing open at the back. */}
    <Box at={[0, 0.39, -0.47]} size={[1, 0.22, 0.06]} color={color} />
  </>
}

const packPlaces = y => [-0.235, 0.235].flatMap(z => spread(5, 0.196).map(x => [x, y, z]))
const cartonPacks = repeat(block(0.184, 0.48, 0.43), packPlaces(0.24))
const cartonTops = repeat(block(0.13, 0.03, 0.29), packPlaces(0.49))

/** Ten packs, five by two, standing in an open tray. */
function CigaretteCarton({ color = MODEL_COLORS['cig-carton'] }) {
  return <>
    <Box at={[0, -0.24, 0]} size={[1, 0.52, 1]} color={card} />
    <Box at={[0, -0.24, 0]} size={[1.004, 0.14, 1.012]} color={color} />
    <Part geometry={cartonPacks} color={color} />
    <Part geometry={cartonTops} color={paper} />
  </>
}

const textLines = repeat(block(0.36, 0.04, 0.05), spread(4, 0.15).map(z => [0.24, 0, z - 0.08]))

/** A printed face: picture, text and the CMYK control strip a press is checked by. */
function Print({ y }) {
  return (
    <group position-y={y}>
      <Box at={[-0.21, 0, -0.08]} size={[0.4, 0.04, 0.55]} color="#3b6ea5" />
      <Part geometry={textLines} color={ink} />
      {CMYK.map((c, i) => <Box key={c} at={[-0.36 + i * 0.085, 0, 0.37]} size={[0.085, 0.04, 0.09]} color={c} />)}
    </group>
  )
}

function PaperSheet({ color = paper }) {
  return <>
    <Box at={[0, -0.4, 0]} size={[1, 0.2, 1]} color={color} />
    <Print y={-0.29} />
  </>
}

const sheetEdges = repeat(block(1.006, 0.016, 1.006), spread(4, 0.2).map(y => [0, y, 0]))

function PaperStack({ color = MODEL_COLORS['paper-stack'] }) {
  return <>
    <Box size={[1, 1, 1]} color={color} />
    <Part geometry={sheetEdges} color="#b9b3a4" />
    <Print y={0.5} />
  </>
}

/** A web-press reel lying across the belt, core outwards. */
function PaperReel({ color = MODEL_COLORS['paper-reel'] }) {
  return (
    <group rotation-x={Math.PI / 2}>
      <Round y={0} height={1} radius={0.5} color={color} />
      <Round y={0} height={0.22} radius={0.505} color={cyan} />
      <Round y={0} height={1.008} radius={0.35} color={card} />
      <Round y={0} height={1.016} radius={0.33} color={color} />
      <Round y={0} height={1.03} radius={0.16} color="#a9773f" />
      <Round y={0} height={1.04} radius={0.09} color={dark} />
    </group>
  )
}

const coral = MODEL_COLORS.tablet

function Tablet({ color = coral }) {
  return <>
    <Round y={0} height={0.7} radius={0.5} color={color} />
    <Round y={0.425} height={0.15} radius={0.4} bottom={0.5} color={color} />
    <Round y={-0.425} height={0.15} radius={0.5} bottom={0.4} color={color} />
    <Box at={[0, 0.502, 0]} size={[0.66, 0.02, 0.09]} color="#8d4630" />
  </>
}

const pockets = y => [-0.24, 0.24].flatMap(z => spread(5, 0.19).map(x => [x, y, z]))
const stripTablets = repeat(disc(0.145, 0.4, 0.333), pockets(0.04))
const stripDomes = repeat(disc(0.17, 0.6, 0.39), pockets(0.14))

/** Ten tablets under clear pockets on a foil backing, as a vision station inspects them. */
function Blister({ color = MODEL_COLORS.blister }) {
  return <>
    <Box at={[0, -0.33, 0]} size={[1, 0.34, 1]} color="#c3ccd4" />
    <Box at={[0, -0.155, 0]} size={[0.96, 0.02, 0.02]} color="#7d8b99" />
    <Part geometry={stripTablets} color={color} />
    <Part geometry={stripDomes} color="#dff4fb" transparent opacity={0.3} depthWrite={false} />
  </>
}

// Uneven bars with even gaps, running across the front face from x = 0.18.
const barcode = mergeGeometries([0.012, 0.024, 0.008, 0.016, 0.03, 0.008, 0.02, 0.012]
  .map((width, i, all) => {
    const start = 0.18 + all.slice(0, i).reduce((sum, w) => sum + w + 0.012, 0)
    return new BoxGeometry(width, 0.34, 0.02).translate(start + width / 2, -0.1, 0.505)
  }))

function MedicineBox({ color = MODEL_COLORS['medicine-box'] }) {
  return <>
    <Box size={[1, 1, 1]} color="#f6f7f5" />
    <Box at={[-0.28, 0, 0]} size={[0.24, 1.012, 1.012]} color={color} />
    <Box at={[0.16, 0.505, -0.12]} size={[0.48, 0.02, 0.15]} color={dark} />
    <Box at={[0.08, 0.505, 0.14]} size={[0.32, 0.02, 0.08]} color={ink} />
    <Part geometry={barcode} color="#111417" />
  </>
}

export const PRODUCT_MODELS = {
  'cig-stick': CigaretteStick,
  'cig-pack': CigarettePack,
  'cig-carton': CigaretteCarton,
  'paper-sheet': PaperSheet,
  'paper-stack': PaperStack,
  'paper-reel': PaperReel,
  tablet: Tablet,
  blister: Blister,
  'medicine-box': MedicineBox,
}
