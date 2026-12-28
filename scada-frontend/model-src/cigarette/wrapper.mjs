// Machine 3: ten packs, five by two -> one film-wrapped carton.
import { Asm, T, reel, pack, carton, hmi, lane, range, turn, slide } from './kit.mjs'

const Y = 0.425
const SNAP = 0.001

/** Five columns of two packs that leave the counting gate one after another. */
function rows(m, centre, gateX) {
  return range(5, i => {
    const a = new Asm(`Pack_row_${i + 1}`, [centre + (i - 2) * 0.2, Y, 0]); m.add(a)
    for (const z of [-0.05, 0.05]) pack(a, 0, 0, z, 'stamped')
    a.userData.gate = gateX - a.position.x
    return a
  })
}
const strip = list => list.map(a => { const g = a.userData.gate; a.userData = {}; return [a, g] })

/** Everything on one level. A jaw folds the film down, the carton shrinks in a heat tunnel. */
export function cartonWrapper() {
  const m = new Asm('Carton_wrapper')
  const cIn = -1.45, cWrap = -0.35, cTun = 0.72, cOut = 1.8
  const b = new Asm('Cabinet'); m.add(b)
  b.slab('petrol', [-2.35, 0, -0.52], [2.3, 0.1, 0.46])
  b.slab('panel', [-2.4, 0.1, -0.56], [2.35, 0.35, 0.5], 0.05)
  range(4, i => b.slab('petrol', [-2.1 + i * 1.1, 0.16, 0.49], [-1.25 + i * 1.1, 0.29, 0.51], 0.005))
  lane(b, -2.42, 2.42, Y, 0, 0.36)
  b.slab('panel', [-0.98, 0.33, -0.56], [0.24, 1.5, -0.28], 0.05); b.slab('panel', [-0.98, 1.38, -0.56], [0.24, 1.5, 0.34], 0.04)
  for (const x of [-0.95, 0.21]) b.slab('petrol', [x - 0.03, 0.34, 0.27], [x + 0.03, 1.42, 0.33])
  b.slab('panel', [-2.4, 0.33, -0.56], [-0.95, 1.12, -0.3], 0.05)
  b.slab('petrol', [-2.0, 1.02, -0.32], [-0.6, 1.08, -0.24]) // pusher rail

  const gate = new Asm('Counting_gate'); m.add(gate)
  gate.slab('panel', [-2.42, Y - 0.02, 0.14], [-2.03, 0.9, 0.28], 0.03); gate.slab('panel', [-2.42, 0.8, -0.4], [-2.03, 0.96, 0.28], 0.04)
  gate.slab('petrol', [-2.36, 0.5, 0.275], [-2.09, 0.76, 0.29], 0.005); gate.slab('dark', [-2.42, Y, -0.16], [-2.4, 0.82, 0.14])
  gate.slab('panel', [-2.42, Y, -0.32], [-2.03, 0.85, -0.14])

  const push = new Asm('Pusher', [-1.99, Y + 0.47, 0]); m.add(push)
  push.slab('warn', [-0.015, 0, -0.13], [0.015, 0.28, 0.13]); push.slab('steelDark', [-0.02, 0.2, -0.28], [0.02, 0.26, 0])

  // One arch-shaped tunnel, its glow seen through a slot.
  const tun = new Asm('Heat_tunnel'); m.add(tun)
  const arch = (z, y) => range(13, i => { const q = Math.PI * i / 12; return [z * Math.cos(q), y + Math.sin(q) * 0.3] })
  const hull = (mat, x0, x1, z, y, hole) => {
    const s = new T.Shape([[z, Y - 0.08], ...arch(z, y), [-z, Y - 0.08]].map(p => new T.Vector2(...p)))
    if (hole) s.holes.push(new T.Path([[0.17, Y + 0.002], [-0.17, Y + 0.002], [-0.17, 0.83], [0.17, 0.83]].map(p => new T.Vector2(...p))))
    tun.put(mat, new T.ExtrudeGeometry(s, { depth: x1 - x0, bevelEnabled: false }).rotateY(Math.PI / 2).translate(x0, 0, 0))
  }
  hull('panel', 0.26, 1.2, 0.42, 0.88, true); hull('petrol', 0.2, 0.27, 0.46, 0.9, true); hull('petrol', 1.18, 1.25, 0.46, 0.9, true)
  tun.slab('dark', [0.36, 0.62, 0.41], [1.1, 0.8, 0.43], 0.008); range(6, i => tun.slab('heat', [0.4 + i * 0.115, 0.65, 0.425], [0.48 + i * 0.115, 0.77, 0.437]))
  for (const x of [0.5, 0.94]) { tun.cyl('steel', 0.09, 0.2, [x, 1.25, -0.05], 'y', 24); tun.cyl('petrol', 0.12, 0.04, [x, 1.36, -0.05], 'y', 24) }

  const win = new Asm('Front_window'); m.add(win)
  win.slab('glass', [-0.92, 0.42, 0.315], [0.18, 1.4, 0.33]); win.slab('steel', [-0.48, 0.96, 0.33], [-0.22, 0.985, 0.36])

  const jaw = new Asm('Folding_jaw', [cWrap, Y + 0.46, 0]); m.add(jaw)
  jaw.slab('petrol', [-0.55, 0.36, -0.2], [0.55, 0.42, 0.2]); jaw.slab('steel', [-0.55, -0.0, 0.14], [0.55, 0.4, 0.17]); jaw.slab('steel', [-0.55, 0, -0.17], [0.55, 0.4, -0.14])
  jaw.slab('heat', [-0.5, 0.03, 0.17], [0.5, 0.065, 0.178])
  for (const x of [-0.3, 0.3]) jaw.cyl('brass', 0.03, 0.4, [x, 0.6, 0], 'y', 14)

  const fr = reel('Film_reel', [cWrap - 0.12, 1.92, -0.08], 0.33, 0.62, 'film'); m.add(fr)
  fr.cyl('paper', 0.2, 0.622, [0, 0, 0], 'z', 32); fr.tube('gold', 0.332, 0.32, 0.03, [0, 0, 0.18])
  const st = new Asm('Reel_stand'); m.add(st)
  for (const z of [-0.45, 0.27]) st.prism('petrol', [[cWrap - 0.32, 1.48], [cWrap + 0.08, 1.48], [cWrap - 0.07, 1.97], [cWrap - 0.17, 1.97]], z - 0.02, z + 0.02)
  st.web('film', [[cWrap + 0.2, 1.88], [cWrap + 0.4, 1.62], [cWrap + 0.4, 1.5]], 0.6, -0.08); st.cyl('steel', 0.035, 0.68, [cWrap + 0.37, 1.63, -0.08], 'z', 16)

  const row = strip(rows(m, cIn, -2.23))
  const folded = new Asm('Carton_folded', [cTun, Y, 0]); m.add(folded); carton(folded, 0, 0, 0)
  const out = new Asm('Carton_out', [cOut, Y, 0]); m.add(out); carton(out, 0, 0, 0)
  const h = new Asm('Operator_panel'); m.add(h)
  h.cyl('steelDark', 0.022, 0.4, [-1.2, 1.2, -0.2], 'y', 12); hmi(h, -1.2, 1.42, -0.16)

  // Times below were drawn for a 4 s cycle; `s` fits them to one that keeps up with the belt.
  const D = 2.4, s = t => t * D / 4, step = cWrap - cIn, T1 = 1.35
  const move = (node, keys) => slide(node, keys.map(([t, ...d]) => [t === SNAP ? SNAP : s(t), ...d]))
  return { root: m, clip: new T.AnimationClip('Wrap_cycle', D, [
    move(push, [[0, 0, 0, 0], [0.2, 0, -0.45, 0], [1, step, -0.45, 0], [1.2, step, 0, 0], [1.7, 0, 0, 0], [4, 0, 0, 0]]),
    ...row.map(([r, g], i) => move(r, [[0, 0, 0, 0], [0.2, 0, 0, 0], [1, step, 0, 0], [T1, step, 0, 0], [T1 + SNAP, g, 0, 0],
      [1.8 + (4 - i) * 0.25, g, 0, 0], [2.6 + (4 - i) * 0.25, 0, 0, 0], [4, 0, 0, 0]])),
    move(jaw, [[0, 0, 0, 0], [1, 0, 0, 0], [1.3, 0, -0.45, 0], [1.6, 0, -0.45, 0], [1.9, 0, 0, 0], [4, 0, 0, 0]]),
    move(folded, [[0, 0, 0, 0], [T1, 0, 0, 0], [T1 + SNAP, cWrap - cTun, 0, 0], [1.95, cWrap - cTun, 0, 0], [3.1, 0, 0, 0], [4, 0, 0, 0]]),
    // The carton at the exit becomes the product on the belt as the cycle starts; the next one follows from the tunnel.
    move(out, [[0, 0, 0, 0], [SNAP, cTun - cOut, 0, 0], [1.95, cTun - cOut, 0, 0], [3.1, 0, 0, 0], [4, 0, 0, 0]]),
    turn(fr, 'z', -120, D, s(1), s(1.9)),
  ]) }
}
