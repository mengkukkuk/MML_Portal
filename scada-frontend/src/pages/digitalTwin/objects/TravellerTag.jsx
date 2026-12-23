import { useEffect, useMemo } from 'react'
import { CanvasTexture, SRGBColorSpace } from 'three'
import { resultStripe, tagLines, tagText } from '../workflow'

/**
 * The tie-on card that travels with a released product, like the traveller tag that
 * follows a batch round a factory. A screen-size canvas sprite like `Tag`: no DOM
 * overlay and no font download.
 */
const MANILA = '#E9D8A6'
const INK = '#17202E'
const STRIPE = { pass: '#22C55E', fail: '#EF4444', other: '#6B7A99' }
const W = 300
const TOP = 34 // room for the punched hole
const ROW = 34
const BAND = 36
const STRING = 24
const UNIT_PER_PX = 0.00043 // sprite units per canvas pixel

function drawTag(lines, stripe, raised) {
  const cardH = TOP + lines.length * ROW + (stripe ? BAND : 0) + 10
  const string = raised ? cardH + STRING : STRING
  const c = document.createElement('canvas')
  c.width = W
  c.height = cardH + string
  const g = c.getContext('2d')

  // string down to the product
  g.strokeStyle = INK
  g.lineWidth = 7
  g.beginPath(); g.moveTo(W / 2, cardH - 4); g.lineTo(W / 2, c.height); g.stroke()
  g.strokeStyle = MANILA
  g.lineWidth = 3
  g.stroke()

  // card with the two top corners cut, as a luggage tag
  const card = new Path2D()
  card.moveTo(26, 3); card.lineTo(W - 26, 3); card.lineTo(W - 3, 26); card.lineTo(W - 3, cardH - 3)
  card.lineTo(3, cardH - 3); card.lineTo(3, 26); card.closePath()
  g.fillStyle = MANILA
  g.fill(card)

  g.save()
  g.clip(card)
  if (stripe) {
    const y = cardH - BAND
    g.fillStyle = STRIPE[stripe.kind]
    g.fillRect(0, y, W, BAND)
    g.fillStyle = stripe.kind === 'other' ? '#FFFFFF' : INK
    g.font = '700 24px ui-monospace, Consolas, monospace'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(stripe.text, W / 2, y + BAND / 2, W - 24)
  }
  g.restore()

  g.lineWidth = 4
  g.strokeStyle = INK
  g.stroke(card)

  // punched hole
  g.beginPath(); g.arc(W / 2, 19, 9, 0, Math.PI * 2)
  g.fillStyle = INK
  g.fill()

  g.textBaseline = 'middle'
  lines.forEach(({ label, value }, i) => {
    const y = TOP + i * ROW + ROW / 2
    g.textAlign = 'left'
    g.fillStyle = 'rgba(23,32,46,0.82)'
    g.font = '600 22px system-ui, sans-serif'
    g.fillText(label, 16, y, 108)
    g.textAlign = 'right'
    g.fillStyle = INK
    g.font = '700 25px ui-monospace, Consolas, monospace'
    g.fillText(tagText(value), W - 16, y, 148)
  })
  return c
}

/**
 * `compact` keeps one line: the product's number if it has one, else the first. `raised` hangs the card a card's height higher on
 * a longer string: alternate products use it so neighbours do not cover each other.
 * Draws nothing for a product without tag data.
 */
export default function TravellerTag({ position, tags, result, numberedResult, compact, raised = false, order = 0 }) {
  const lines = tagLines(tags, compact, numberedResult)
  const stripe = compact && lines.length ? null : resultStripe(result, numberedResult)
  const empty = !lines.length && !stripe
  const signature = JSON.stringify([lines, stripe, raised])
  const texture = useMemo(() => {
    if (empty) return null
    const t = new CanvasTexture(drawTag(lines, stripe, raised))
    t.colorSpace = SRGBColorSpace
    return t
  }, [signature]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => texture?.dispose(), [texture])
  if (!texture) return null
  const { width, height } = texture.image
  return (
    <sprite position={position} center={[0.5, 0]} scale={[width * UNIT_PER_PX, height * UNIT_PER_PX, 1]} renderOrder={9 + order * 1e-6}>
      <spriteMaterial map={texture} sizeAttenuation={false} depthTest={false} transparent />
    </sprite>
  )
}
