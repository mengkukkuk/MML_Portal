// Machine 1: tobacco + paper -> cigarettes.
import { Asm, T, drum, reel, stick, shreds, hmi, lane, range, turn, slide } from './kit.mjs'

const Y = 0.425 // top of the twin's belt

function cutter(name, at, r) {
  const a = new Asm(name, at)
  a.cyl('steelDark', r * 0.72, 0.1, [0, 0, 0], 'x')
  a.cyl('brass', r * 0.25, 0.16, [0, 0, 0], 'x')
  range(6, i => {
    const t = i / 6 * Math.PI * 2
    a.box('steel', [0.03, r * 0.5, r * 0.42], [0.03, Math.cos(t) * r * 0.78, Math.sin(t) * r * 0.78], 0, [t, 0, 0])
  })
  return a
}

/** leaf in a clear silo, the making and tipping behind one long window. */
export function cigaretteMaker() {
  const m = new Asm('Cigarette_maker')
  const b = new Asm('Cabinet'); m.add(b)
  b.slab('petrol', [-2.2, 0, -0.66], [2.0, 0.12, 0.58])
  b.slab('panel', [-2.25, 0.12, -0.7], [2.05, 0.56, 0.62], 0.05)
  b.slab('panel', [-2.25, 0.5, -0.7], [-0.85, 1.2, 0.62], 0.05)
  b.slab('petrol', [-2.05, 0.62, 0.61], [-1.05, 1.06, 0.632], 0.01)
  b.slab('panel', [-0.9, 0.5, -0.7], [2.05, 1.9, -0.36], 0.04)   // rear wall
  b.slab('petrol', [-0.86, 0.56, -0.37], [2.0, 1.82, -0.35])
  b.slab('panel', [-0.92, 1.8, -0.7], [2.07, 1.96, 0.3], 0.05)   // roof
  for (const x of [-0.86, 0.72, 2.0]) {                          // raked posts carrying the window
    b.prism('petrol', [[x - 0.035, 0.52], [x + 0.035, 0.52], [x + 0.035, 1.9], [x - 0.035, 1.9]], 0.24, 0.3)
  }
  range(3, i => b.slab('petrol', [-0.4 + i * 0.85, 0.24, 0.61], [0.2 + i * 0.85, 0.44, 0.63], 0.005))

  // Raked glass front, as one removable guard.
  const w = new Asm('Front_window'); m.add(w)
  w.box('glass', [2.86, 1.33, 0.02], [0.57, 1.19, 0.44], 0, [-0.2, 0, 0])
  for (const x of [-0.84, 0.72, 1.98]) w.box('petrol', [0.06, 1.36, 0.05], [x, 1.19, 0.44], 0, [-0.2, 0, 0])
  w.box('petrol', [2.88, 0.05, 0.05], [0.57, 0.54, 0.575]); w.box('petrol', [2.88, 0.05, 0.05], [0.57, 1.84, 0.31])
  for (const x of [0.6, 0.84]) w.box('steel', [0.025, 0.26, 0.04], [x, 1.1, 0.5], 0, [-0.2, 0, 0])

  // Leaf silo on its cone.
  const s = new Asm('Tobacco_silo'); m.add(s)
  s.cyl('steel', 0.3, 0.3, [-1.55, 1.34, -0.04], 'y', 40, 0.52)
  s.cyl('tobacco', 0.485, 0.7, [-1.55, 1.85, -0.04], 'y', 40)
  shreds(s, 330, (u, v) => { const r = Math.sqrt(u) * 0.44, q = v * 6.283; return [-1.55 + Math.cos(q) * r, 2.2 + 0.07 * (1 - r / 0.44), -0.04 + Math.sin(q) * r] })
  shreds(s, 260, (u, v) => { const q = v * 6.283; return [-1.55 + Math.cos(q) * 0.482, 1.55 + u * 0.62, -0.04 + Math.sin(q) * 0.482] })
  for (const y of [1.5, 2.5]) s.tube('petrol', 0.55, 0.5, 0.05, [-1.55, y, -0.04], 'y')
  range(4, i => { const q = Math.PI / 4 + i * Math.PI / 2; s.cyl('petrol', 0.02, 1.0, [-1.55 + Math.cos(q) * 0.53, 2.0, -0.04 + Math.sin(q) * 0.53], 'y', 10) })
  s.cyl('panel', 0.53, 0.09, [-1.55, 2.56, -0.04], 'y', 40, 0.2)
  s.pipe('steel', [[-1.55, 2.58, -0.04], [-1.55, 2.72, -0.08], [-1.5, 2.78, -0.35], [-1.45, 2.6, -0.58], [-1.45, 1.9, -0.6], [-1.45, 1.1, -0.6]], 0.09)
  const glass = new Asm('Silo_glass'); m.add(glass)
  glass.tube('glass', 0.52, 0.505, 1.0, [-1.55, 2.0, -0.04], 'y')

  // Behind the window: paper above, rod below, one large catcher drum.
  const g = new Asm('Garniture'); m.add(g)
  g.slab('steelDark', [-0.86, 0.56, -0.1], [0.5, 0.78, 0.2], 0.02)
  g.slab('brass', [-0.6, 0.78, -0.02], [-0.3, 0.92, 0.14]); g.slab('brass', [0.0, 0.78, -0.02], [0.28, 0.92, 0.14])
  g.cyl('paper', 0.034, 1.35, [-0.18, 0.86, 0.06], 'x', 14)
  g.slab('tobaccoLight', [-0.86, 0.9, 0.03], [-0.58, 0.94, 0.09])
  g.web('paper', [[-0.74, 1.4], [-0.72, 1.0], [-0.55, 0.9]], 0.12, 0.06); g.web('paper', [[0.42, 1.42], [0.3, 1.02], [-0.1, 0.96], [-0.3, 0.9]], 0.12, 0.06)
  const bob1 = reel('Paper_bobbin_1', [-0.46, 1.4, 0.06], 0.28, 0.13, 'paper'); m.add(bob1)
  const bob2 = reel('Paper_bobbin_2', [0.16, 1.4, 0.06], 0.26, 0.13, 'paper'); m.add(bob2)
  const cut = cutter('Cutter_head', [0.6, 0.94, 0.06], 0.22); m.add(cut)
  const big = drum('Catcher_drum', [1.24, 1.14, 0.04], 0.42, 36, 12); m.add(big)
  const small = drum('Transfer_drum', [1.72, 0.76, 0.04], 0.16, 12); m.add(small)

  const f = new Asm('Filter_cassette'); m.add(f)
  f.slab('petrol', [0.9, 1.94, -0.36], [1.58, 1.99, 0.12]); f.slab('petrol', [0.9, 1.99, -0.36], [0.94, 2.3, 0.12]); f.slab('petrol', [1.54, 1.99, -0.36], [1.58, 2.3, 0.12])
  f.slab('panel', [0.9, 1.99, -0.38], [1.58, 2.34, -0.34])
  range(7, j => range(12 - j % 2, i => f.cyl('cork', 0.025, 0.42, [1.24 + (i - (11 - j % 2) / 2) * 0.05, 2.018 + j * 0.043, -0.12], 'z', 8)))

  const o = new Asm('Outfeed'); m.add(o)
  o.slab('panel', [2.0, 0, -0.34], [2.5, 0.36, 0.4], 0.02)
  lane(o, 1.7, 2.52, Y, 0.04, 0.4)
  b.slab('petrol', [2.03, 0.4, -0.24], [2.07, 0.78, 0.32]) // exit frame
  const out = new Asm('Cigarettes_out', [2.09, Y, 0.04]); m.add(out)
  range(8, i => { stick(out, i * 0.05, 0.026); if (i) stick(out, i * 0.05 - 0.025, 0.068); if (i > 1) stick(out, i * 0.05 - 0.05, 0.11) })
  const h = new Asm('Operator_panel'); m.add(h)
  h.cyl('steelDark', 0.022, 0.3, [-1.0, 1.32, 0.52], 'y', 12); hmi(h, -1.0, 1.52, 0.55)

  const D = 1.2
  return { root: m, clip: new T.AnimationClip('Run_cycle', D, [
    turn(bob1, 'z', -120, D), turn(bob2, 'z', 120, D), turn(cut, 'x', 360, D),
    turn(big, 'z', -30, D), turn(small, 'z', 90, D), slide(out, [[0, 0, 0, 0], [D, 0.05, 0, 0]]),
  ]) }
}
