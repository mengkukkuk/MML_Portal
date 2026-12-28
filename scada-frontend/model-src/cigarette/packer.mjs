// Machine 2: 20 cigarettes -> one pack -> tax stamp.
import { Asm, T, reel, stickStack, pack, hmi, lane, range, turn, slide, show, HIDDEN } from './kit.mjs'

const Y = 0.425
const SNAP = 0.001

/** 7-6-7 bundle, tips to the viewer. */
function bundle(a, x, y, z = 0) {
  [7, 6, 7].forEach((n, j) => range(n, i => {
    const bx = x + (i - (n - 1) / 2) * 0.026, by = y + 0.013 + j * 0.0225
    a.cyl('paper', 0.0125, 0.18, [bx, by, z - 0.04], 'z', 8); a.cyl('cork', 0.013, 0.08, [bx, by, z + 0.09], 'z', 8)
  }))
}

function stickHopper(m, x, y0, y1, bottom, top, frame, z = 0) {
  const h = new Asm('Cigarette_hopper'); m.add(h)
  const t = 0.035, back = z - 0.2, front = z + 0.2
  h.prism(frame, [[x - bottom, y0], [x + bottom, y0], [x + top, y1], [x - top, y1]], back - 0.04, back)
  for (const s of [-1, 1]) {
    const p = [[x + s * bottom, y0], [x + s * (bottom + t), y0], [x + s * (top + t), y1 + 0.04], [x + s * top, y1 + 0.04]]
    h.prism(frame, s > 0 ? p : p.reverse(), back - 0.04, front + 0.02)
  }
  h.slab(frame, [x - bottom - t, y0 - 0.03, back - 0.04], [x + bottom + t, y0, front + 0.02])
  stickStack(h, x, y0, y1 - 0.04, k => bottom + (top - bottom) * k * 0.95, z)
  const g = new Asm('Hopper_glass'); m.add(g)
  g.prism('glass', [[x - bottom, y0], [x + bottom, y0], [x + top, y1], [x - top, y1]], front, front + 0.012)
}

/** An eight-pocket turret drops each pack on the belt, a wheel rolls the stamp over the lid. */
export function cigarettePacker() {
  const m = new Asm('Cigarette_packer')
  const b = new Asm('Frame'); m.add(b)
  b.slab('enamelDeep', [-1.95, 0, -0.58], [1.8, 0.1, 0.5])
  b.slab('enamel', [-2.0, 0.1, -0.62], [1.85, 0.355, 0.56], 0.04)
  b.slab('enamel', [-1.95, 0.35, -0.6], [1.75, 1.72, -0.2], 0.06)
  b.slab('enamelDeep', [-1.85, 1.72, -0.55], [1.65, 1.78, -0.25])
  range(4, i => b.slab('enamelDeep', [-1.7 + i * 0.9, 0.15, 0.55], [-0.95 + i * 0.9, 0.31, 0.57], 0.005))
  lane(b, -0.45, 2.15, Y, 0, 0.24)
  b.slab('enamelDeep', [1.85, 0.0, -0.2], [2.13, 0.35, 0.2], 0.02)

  const R = 0.64, cx = -0.1, cy = Y + R + 0.004
  b.tube('enamelDeep', R + 0.1, R + 0.02, 0.05, [cx, cy, -0.19], 'z', 48)
  const turret = new Asm('Pack_turret', [cx, cy, 0]); m.add(turret)
  turret.cyl('steel', 0.4, 0.05, [0, 0, -0.1], 'z', 48)
  turret.cyl('steelDark', 0.29, 0.2, [0, 0, 0], 'z', 8)
  turret.cyl('brass', 0.12, 0.26, [0, 0, 0.02], 'z', 24)
  range(8, i => {
    const at = (i + 0.5) * Math.PI / 4
    turret.box('steel', [0.17, 0.018, 0.16], [Math.cos(at) * 0.37, Math.sin(at) * 0.37, 0], 0, [0, 0, at])
    turret.cyl('dark', 0.02, 0.01, [Math.cos(at) * 0.21, Math.sin(at) * 0.21, 0.103], 'z', 10)
  })
  for (const deg of [135, 180, 225]) { // loaded pockets; the one at the bottom already belongs to the belt
    const one = new Asm('tmp'); pack(one, 0, -R, 0)
    for (const [mat, list] of one.parts) for (const g of list) turret.put(mat, g.rotateZ(T.MathUtils.degToRad(deg - 270)))
  }

  const f = new Asm('Pack_former'); m.add(f) // folds the blank round the bundle
  f.slab('enamel', [cx - 0.68, 1.23, -0.22], [cx - 0.06, 1.72, 0.16], 0.03)
  f.slab('brass', [cx - 0.6, 1.3, 0.155], [cx - 0.14, 1.36, 0.175]); f.slab('warn', [cx - 0.6, 1.58, 0.155], [cx - 0.14, 1.62, 0.175])
  range(3, i => f.cyl('steelDark', 0.045, 0.03, [cx - 0.53 + i * 0.16, 1.47, 0.165], 'z', 18))

  const bl = new Asm('Blank_magazine'); m.add(bl)
  for (const [x, z] of [[-0.24, -0.16], [0.24, -0.16], [-0.24, 0.16], [0.24, 0.16]]) bl.cyl('steel', 0.014, 0.6, [cx + 0.1 + x, 2.02, z], 'y', 10)
  range(16, i => bl.box(i % 2 ? 'livery' : 'card', [0.44, 0.022, 0.28], [cx + 0.1 + (i % 3) * 0.004, 1.79 + i * 0.026, 0]))
  bl.slab('steelDark', [cx - 0.17, 1.72, -0.2], [cx + 0.37, 1.775, 0.2])

  const chain = new Asm('Bundle_channel'); m.add(chain)
  chain.slab('steelDark', [-1.75, 1.2, -0.16], [-0.76, 1.27, 0.12]); chain.slab('enamel', [-1.75, 1.2, -0.2], [-1.17, 1.44, 0.18], 0.02)
  chain.slab('brass', [-1.68, 1.29, 0.175], [-1.24, 1.33, 0.19])
  const moving = new Asm('Bundles_20', [-1.31, 1.27, 0]); m.add(moving)
  range(3, i => bundle(moving, i * 0.2, 0))
  stickHopper(m, -1.45, 1.47, 2.28, 0.26, 0.46, 'enamelDeep')

  const w = new Asm('Foil_web'); m.add(w)
  w.web('gold', [[-1.0, 0.92], [-0.86, 1.1], [-0.8, 1.24]], 0.16, 0)
  const foil = reel('Foil_reel', [-1.22, 0.82, 0.02], 0.3, 0.18, 'gold'); m.add(foil)

  // The stamp unit is the reason this machine exists on the twin: give it size and colour.
  const pitch = 0.36, sx = cx + pitch * 3, wr = 0.4, sy = Y + 0.33 + wr
  const wheel = new Asm('Stamp_wheel', [sx, sy, 0]); m.add(wheel)
  wheel.cyl('steel', 0.27, 0.07, [0, 0, 0], 'z', 40); wheel.cyl('brass', 0.08, 0.14, [0, 0, 0], 'z', 20)
  range(7, i => {
    const a = -Math.PI / 2 + i * 2 * Math.PI / 7, at = r => [Math.cos(a) * r, Math.sin(a) * r, 0]
    wheel.box('steelDark', [0.12, 0.05, 0.05], at(0.31), 0, [0, 0, a])
    wheel.box('steel', [0.03, 0.13, 0.13], at(wr - 0.025), 0, [0, 0, a]); wheel.box('stamp', [0.01, 0.075, 0.11], at(wr - 0.005), 0, [0, 0, a])
  })
  const st = new Asm('Stamp_unit'); m.add(st)
  st.slab('enamelDeep', [sx - 0.3, 0.9, -0.21], [sx + 0.62, 2.12, -0.15], 0.02)
  st.web('stamp', [[sx + 0.1, 1.72], [sx - 0.16, 1.66], [sx - 0.14, sy + wr - 0.02]], 0.1, 0)
  st.cyl('brass', 0.035, 0.3, [sx - 0.17, 1.68, 0], 'z', 16)
  st.slab('brass', [sx + 0.4, 1.06, -0.12], [sx + 0.6, 1.3, 0.1], 0.02); st.cyl('steelDark', 0.05, 0.2, [sx + 0.42, 1.18, 0], 'z', 16) // glue pot
  const sr = reel('Stamp_reel', [sx + 0.32, 1.84, 0], 0.31, 0.12, 'stamp'); m.add(sr)

  const train = new Asm('Pack_train', [cx, Y, 0]); m.add(train)
  range(6, i => pack(train, i * pitch, 0, 0, i < 3 ? 'closed' : 'stamped'))
  // The finished pack waits at the exit. The cycle starts as the twin puts a product on the belt, so it leaves then.
  const out = new Asm('Pack_out', [cx + 6 * pitch, Y, 0]); m.add(out); pack(out, 0, 0, 0, 'stamped')
  // The pack rolling under the wheel gains its stamp there; at the loop the stamped one behind it takes over.
  const fresh = new Asm('Stamp_applied', [2 * pitch, 0.32, 0]); train.add(fresh)
  fresh.slab('stamp', [-0.036, -0.145, -0.054], [0.036, 0.007, 0.054]); fresh.scale.setScalar(HIDDEN)
  const h = new Asm('Operator_panel'); m.add(h)
  h.cyl('steelDark', 0.022, 0.6, [-1.78, 0.6, 0.34], 'y', 12); hmi(h, -1.78, 1.0, 0.37, 'enamelDeep')

  const D = 1.2, moved = 0.5, index = [0.55, 1.05]
  return { root: m, clip: new T.AnimationClip('Pack_cycle', D, [
    slide(train, [[0, 0, 0, 0], [moved, pitch, 0, 0], [D, pitch, 0, 0]]),
    show(out, [[0, true], [SNAP, false], [D - SNAP, false], [D, true]]),
    show(fresh, [[0, false], [0.37, false], [0.48, true], [D, true]]),
    turn(wheel, 'z', 360 / 7, D, 0, moved), turn(turret, 'z', 45, D, ...index),
    slide(moving, [[0, 0, 0, 0], [index[0], 0, 0, 0], [index[1], 0.2, 0, 0], [D, 0.2, 0, 0]]),
    turn(foil, 'z', 120, D, ...index), turn(sr, 'z', 120, D, 0, moved),
  ]) }
}
