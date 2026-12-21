// What is printed on the cabinet, drawn here: old Japanese patterns (waves, fans, hexagons, a
// mountain) in the colours of the arcade cabinet, and the project's own marks where that one has
// its characters and its logo.

import { CanvasTexture, RepeatWrapping, SRGBColorSpace, type Texture } from 'three'
import { outlineOf, simplified, type Point } from './shapes'

type Context = CanvasRenderingContext2D

function drawn(width: number, height: number, paint: (c: Context) => void): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const c = canvas.getContext('2d')
  if (!c) throw new Error('This browser has no 2D canvas.')
  paint(c)
  return canvas
}

function textureOf(canvas: HTMLCanvasElement): Texture {
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = 8
  return texture
}

export const painted = (width: number, height: number, paint: (c: Context) => void): Texture => textureOf(drawn(width, height, paint))

/** A board's picture and the outline it is cut to, in shares of the picture's size from its lower left corner. */
export type CutOut = { texture: Texture; outline: Point[] }

/** The picture with a white edge `edge` pixels wide, to be cut out along it. */
function cutOut(width: number, height: number, edge: number, paint: (c: Context) => void): CutOut {
  const art = drawn(width, height, paint)
  const board = drawn(width, height, (c) => {
    for (let i = 0; i < 48; i++) c.drawImage(art, Math.cos((i * Math.PI) / 24) * edge, Math.sin((i * Math.PI) / 24) * edge)
    c.globalCompositeOperation = 'source-in'
    c.fillStyle = '#fff'
    c.fillRect(0, 0, width, height)
    c.globalCompositeOperation = 'source-over'
    c.drawImage(art, 0, 0)
  })
  // The outline is taken from a small copy: a sample every four pixels is finer than it is seen.
  const [w, h] = [Math.round(width / 4), Math.round(height / 4)]
  const small = drawn(w, h, (c) => {
    c.imageSmoothingQuality = 'high'
    c.drawImage(board, 1, 1, w - 2, h - 2)
  })
  const { data } = (small.getContext('2d') as Context).getImageData(0, 0, w, h)
  const ring = outlineOf(Float32Array.from({ length: w * h }, (_, i) => data[i * 4 + 3]), w, h, 128)
  // White behind it, for what the outline's corners leave over.
  const c = board.getContext('2d') as Context
  c.globalCompositeOperation = 'destination-over'
  c.fillStyle = '#fff'
  c.fillRect(0, 0, width, height)
  return { texture: textureOf(board), outline: simplified(ring, 0.18).map(([x, y]): Point => [(x - 0.5) / (w - 2), 1 - (y - 0.5) / (h - 2)]) }
}

const RAINBOW = ['#f0533f', '#f7a23b', '#f6d64a', '#63bf8a', '#3fa7d6', '#8a67c0', '#ee7fa6']
const GOLD = '#f3c243'

/** Rows of overlapping scales, the sea of old prints. */
function waves(c: Context, x0: number, y0: number, x1: number, y1: number, r: number, colours: readonly string[], line: string): void {
  let row = 0
  for (let y = y0; y < y1 + r; y += r / 2, row++) {
    for (let x = x0 - r + (row % 2) * r, n = row * 3; x < x1 + r; x += 2 * r, n++) {
      for (const [part, scale] of [1, 0.7, 0.4].entries()) {
        c.beginPath()
        c.arc(x, y, r * scale, 0, Math.PI * 2)
        c.fillStyle = part === 1 ? line : colours[n % colours.length]
        c.fill()
      }
      c.beginPath()
      c.arc(x, y, r, 0, Math.PI * 2)
      c.strokeStyle = line
      c.lineWidth = r * 0.09
      c.stroke()
    }
  }
}

/** The six-pointed net of old joinery. */
function lattice(c: Context, x0: number, y0: number, x1: number, y1: number, size: number, colour: string, width: number): void {
  c.save()
  c.beginPath()
  c.rect(x0, y0, x1 - x0, y1 - y0)
  c.clip()
  c.strokeStyle = colour
  c.lineWidth = width
  c.beginPath()
  const rise = (size * Math.sqrt(3)) / 2
  const reach = y1 - y0
  const run = reach / Math.sqrt(3)
  for (let y = y0; y <= y1 + rise; y += rise) {
    c.moveTo(x0, y)
    c.lineTo(x1, y)
  }
  for (let x = x0 - run - size; x <= x1 + run + size; x += size) {
    c.moveTo(x, y0)
    c.lineTo(x + run, y1)
    c.moveTo(x, y0)
    c.lineTo(x - run, y1)
  }
  c.stroke()
  c.restore()
}

/** An open fan about its pivot, `open` wide, its ribs in turn in two colours. */
function fan(c: Context, x: number, y: number, r: number, turn: number, colours: readonly [string, string], open = 2.3): void {
  c.save()
  c.translate(x, y)
  c.rotate(turn)
  const ribs = Math.round(open * 5)
  const start = -Math.PI / 2 - open / 2
  for (let i = 0; i < ribs; i++) {
    const from = start + (open / ribs) * i
    c.beginPath()
    c.arc(0, 0, r, from, from + open / ribs + 0.004)
    c.arc(0, 0, r * 0.4, from + open / ribs + 0.004, from, true)
    c.closePath()
    c.fillStyle = colours[i % 2]
    c.fill()
    // The sticks it folds on.
    c.beginPath()
    c.moveTo(0, 0)
    c.lineTo(Math.cos(from + open / ribs / 2) * r * 0.4, Math.sin(from + open / ribs / 2) * r * 0.4)
    c.strokeStyle = '#c98a35'
    c.lineWidth = r * 0.045
    c.stroke()
  }
  // The paper shaded to its fold, and a gold hem.
  const shade = c.createRadialGradient(0, 0, r * 0.4, 0, 0, r)
  shade.addColorStop(0, 'rgb(255 255 255 / 0.45)')
  shade.addColorStop(0.6, 'rgb(255 255 255 / 0)')
  c.beginPath()
  c.arc(0, 0, r, start, start + open)
  c.arc(0, 0, r * 0.4, start + open, start, true)
  c.closePath()
  c.fillStyle = shade
  c.fill()
  c.strokeStyle = GOLD
  c.lineWidth = r * 0.045
  c.lineJoin = 'round'
  c.stroke()
  c.beginPath()
  c.arc(0, 0, r * 0.075, 0, Math.PI * 2)
  c.fillStyle = '#fff3c4'
  c.fill()
  c.stroke()
  c.restore()
}

function hexagon(c: Context, x: number, y: number, r: number, fill: string, edge: string, width = r * 0.14, turn = 0): void {
  c.beginPath()
  for (let i = 0; i < 6; i++) c.lineTo(x + r * Math.cos(turn + (i * Math.PI) / 3), y + r * Math.sin(turn + (i * Math.PI) / 3))
  c.closePath()
  c.fillStyle = fill
  c.fill()
  c.strokeStyle = edge
  c.lineWidth = width
  c.lineJoin = 'round'
  c.stroke()
}

/** A hexagon with a star of hemp leaf in it, the small tag of the boards. */
function tag(c: Context, x: number, y: number, r: number, colour: string, turn: number): void {
  hexagon(c, x, y, r, colour, '#fff', r * 0.14, turn)
  c.strokeStyle = 'rgb(255 255 255 / 0.85)'
  c.lineWidth = r * 0.07
  c.beginPath()
  for (let i = 0; i < 6; i++) {
    const a = turn + (i * Math.PI) / 3
    c.moveTo(x, y)
    c.lineTo(x + r * 0.8 * Math.cos(a), y + r * 0.8 * Math.sin(a))
    c.lineTo(x + r * 0.42 * Math.cos(a + Math.PI / 6), y + r * 0.42 * Math.sin(a + Math.PI / 6))
    c.lineTo(x + r * 0.8 * Math.cos(a + Math.PI / 3), y + r * 0.8 * Math.sin(a + Math.PI / 3))
  }
  c.stroke()
}

/** A project's mark (its square icon) filling a disc; never mirrored, whatever the board is. */
function mark(c: Context, icon: CanvasImageSource, x: number, y: number, r: number): void {
  c.save()
  c.translate(x, y)
  if (c.getTransform().a < 0) c.scale(-1, 1)
  c.beginPath()
  c.arc(0, 0, r, 0, Math.PI * 2)
  c.clip()
  c.drawImage(icon, -r * 1.02, -r * 1.02, r * 2.04, r * 2.04)
  c.restore()
}

function petals(c: Context, x: number, y: number, r: number, colour: string): void {
  c.fillStyle = colour
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + (i * Math.PI * 2) / 5
    c.beginPath()
    c.arc(x + r * 0.55 * Math.cos(a), y + r * 0.55 * Math.sin(a), r * 0.42, 0, Math.PI * 2)
    c.fill()
  }
  c.strokeStyle = 'rgb(200 80 60 / 0.55)'
  c.lineWidth = r * 0.07
  c.beginPath()
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + (i * Math.PI * 2) / 5
    c.moveTo(x, y)
    c.lineTo(x + r * 0.5 * Math.cos(a), y + r * 0.5 * Math.sin(a))
  }
  c.stroke()
  c.beginPath()
  c.arc(x, y, r * 0.16, 0, Math.PI * 2)
  c.fillStyle = '#f6d64a'
  c.fill()
}

/** Bands of mist, one over the other, each with round ends: [x0, x1, y] from the top down. */
function mist(c: Context, bands: readonly (readonly [number, number, number])[], thick: number, from: string, to: string): void {
  const x0 = Math.min(...bands.map(([a]) => a))
  const x1 = Math.max(...bands.map(([, b]) => b))
  const ground = c.createLinearGradient(x0, 0, x1, 0)
  ground.addColorStop(0, from)
  ground.addColorStop(1, to)
  c.lineCap = 'round'
  // All of them once wider, for one light line round the whole.
  for (const [width, colour] of [[thick, '#fff'], [thick * 0.88, ground]] as const) {
    c.strokeStyle = colour
    c.lineWidth = width
    c.beginPath()
    for (const [a, b, y] of bands) {
      c.moveTo(a + thick / 2, y)
      c.lineTo(b - thick / 2, y)
    }
    c.stroke()
  }
  c.lineCap = 'butt'
}

/** Paper squares in the air. */
function confetti(c: Context, x0: number, y0: number, x1: number, y1: number, count: number, size: number): void {
  for (let i = 0; i < count; i++) {
    c.save()
    c.translate(x0 + ((i * 337.7) % (x1 - x0)), y0 + ((i * 211.3 + 40) % (y1 - y0)))
    c.rotate(i * 1.3)
    c.fillStyle = RAINBOW[(i * 3) % RAINBOW.length]
    c.strokeStyle = '#ffe9a6'
    c.lineWidth = size * 0.16
    c.fillRect(-size / 2, -size / 2, size, size * 0.8)
    c.strokeRect(-size / 2, -size / 2, size, size * 0.8)
    c.restore()
  }
}

function sparkle(c: Context, x: number, y: number, r: number): void {
  c.fillStyle = '#fff'
  c.beginPath()
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4
    c.lineTo(x + Math.cos(a) * (i % 2 ? r * 0.16 : r), y + Math.sin(a) * (i % 2 ? r * 0.16 : r))
  }
  c.fill()
}

/** Gold cord in a loose knot with a tassel at its end. */
function tassel(c: Context, x: number, y: number, size: number, turn: number): void {
  c.save()
  c.translate(x, y)
  c.rotate(turn)
  c.lineCap = 'round'
  const cord = () => {
    c.beginPath()
    c.moveTo(0, 0)
    c.bezierCurveTo(size * 0.5, size * 0.25, size * 0.35, size * 0.75, 0, size * 0.6)
    c.bezierCurveTo(-size * 0.4, size * 0.42, -size * 0.1, size * 0.05, size * 0.1, size * 0.5)
    c.lineTo(size * 0.12, size * 1.05)
    c.stroke()
  }
  for (const [width, colour] of [[0.13, '#b9791f'], [0.085, '#f6cf58']] as const) {
    c.lineWidth = size * width
    c.strokeStyle = colour
    cord()
  }
  c.beginPath()
  c.moveTo(size * 0.12, size)
  c.bezierCurveTo(size * 0.32, size * 1.1, size * 0.3, size * 1.35, size * 0.26, size * 1.5)
  c.lineTo(-size * 0.02, size * 1.5)
  c.bezierCurveTo(-size * 0.06, size * 1.35, -size * 0.08, size * 1.1, size * 0.12, size)
  c.fillStyle = '#f6cf58'
  c.fill()
  c.lineWidth = size * 0.03
  c.strokeStyle = '#b9791f'
  c.stroke()
  c.restore()
}

/** A drum seen from the front and a little from the side, its face a project's mark. */
function markedDrum(c: Context, icon: CanvasImageSource, x: number, y: number, r: number, side: number, wood: string, rope: string): void {
  c.save()
  c.translate(x, y)
  c.scale(side, 1)
  c.lineJoin = 'round'
  // Its sticks, crossed behind it.
  for (const turn of [-0.62, 0.62]) {
    c.save()
    c.rotate(turn)
    c.beginPath()
    c.roundRect(-r * 0.085, -r * 1.72, r * 0.17, r * 1.6, r * 0.085)
    c.fillStyle = '#e9b768'
    c.fill()
    c.lineWidth = r * 0.05
    c.strokeStyle = '#3b1a12'
    c.stroke()
    c.beginPath()
    c.roundRect(-r * 0.085, -r * 1.72, r * 0.17, r * 0.4, r * 0.085)
    c.fillStyle = rope
    c.fill()
    c.stroke()
    c.restore()
  }
  // The barrel runs back to the outside.
  const barrel = () => {
    c.beginPath()
    c.moveTo(0, -r)
    c.bezierCurveTo(-r * 0.7, -r * 1.08, -r * 1.35, -r * 0.8, -r * 1.42, -r * 0.42)
    c.bezierCurveTo(-r * 1.6, r * 0.2, -r * 1.35, r * 0.8, -r * 1.1, r * 0.98)
    c.bezierCurveTo(-r * 0.7, r * 1.2, -r * 0.3, r * 1.12, 0, r)
    c.closePath()
  }
  barrel()
  c.fillStyle = wood
  c.fill()
  c.save()
  c.clip()
  c.strokeStyle = 'rgb(255 255 255 / 0.9)'
  c.lineWidth = r * 0.06
  c.beginPath()
  for (let i = -8; i <= 8; i++) {
    c.moveTo(0, i * r * 0.26)
    c.lineTo(-r * 1.7, i * r * 0.26 + r * 0.55)
    c.moveTo(0, i * r * 0.26)
    c.lineTo(-r * 1.7, i * r * 0.26 - r * 0.55)
  }
  c.stroke()
  c.restore()
  barrel()
  c.lineWidth = r * 0.075
  c.strokeStyle = '#3b1a12'
  c.stroke()
  for (const [scale, colour] of [[1.1, '#3b1a12'], [1.05, GOLD], [0.96, '#3b1a12'], [0.92, '#fff']] as const) {
    c.beginPath()
    c.arc(0, 0, r * scale, 0, Math.PI * 2)
    c.fillStyle = colour
    c.fill()
  }
  c.restore()
  mark(c, icon, x, y, r * 0.84)
}

/** Lettering with one outline round another. */
function lettering(c: Context, text: string, x: number, y: number, size: number, width: number, fill: string, edges: readonly (readonly [number, string])[]): void {
  c.font = `900 ${size}px "Arial Black", "Helvetica Neue", "Hiragino Sans", sans-serif`
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.lineJoin = 'round'
  for (const [edge, colour] of edges) {
    c.lineWidth = edge
    c.strokeStyle = colour
    c.strokeText(text, x, y, width)
  }
  c.fillStyle = fill
  c.fillText(text, x, y, width)
}

export type Marks = { play: CanvasImageSource; net: CanvasImageSource }

/** The board over everything, 1.26 × 0.49 m. */
export function signArt({ play, net }: Marks): CutOut {
  return cutOut(2040, 792, 17, (c) => {
    // The two outer fans, and gold paper folded behind each drum.
    fan(c, 300, 560, 292, -0.62, ['#fbe08a', '#f3a93c'], 2)
    fan(c, 1740, 560, 292, 0.62, ['#bfe6ef', '#52a9c9'], 2)
    for (const side of [-1, 1]) {
      for (const [i, turn] of [-0.95, -0.6, -0.25, 0.1, 0.45].entries()) {
        c.save()
        c.translate(1020 + side * 400, 430)
        c.rotate(side * turn)
        const paper = new Path2D('M-74 0L-92 -318L0 -356L92 -318L74 0Z')
        c.fillStyle = ['#f7c53f', side < 0 ? '#e8523a' : '#3fa7d6', '#fbe28c', side < 0 ? '#f7a23b' : '#63bf8a', '#f7c53f'][i]
        c.fill(paper)
        c.save()
        c.clip(paper)
        lattice(c, -100, -360, 100, 0, 46, 'rgb(255 255 255 / 0.5)', 4)
        c.restore()
        c.strokeStyle = '#d2952a'
        c.lineWidth = 7
        c.stroke(paper)
        c.restore()
      }
    }
    // The ground between them: a low hill of waves with the light from behind.
    c.save()
    c.beginPath()
    c.moveTo(330, 640)
    c.bezierCurveTo(380, 300, 700, 196, 1020, 190)
    c.bezierCurveTo(1340, 196, 1660, 300, 1710, 640)
    c.closePath()
    c.clip()
    waves(c, 300, 150, 1740, 660, 62, ['#7fd0c4', '#f7b9c9', '#a9dcef', '#fbe08a', '#c9b3e6'], 'rgb(255 255 255 / 0.6)')
    const glow = c.createRadialGradient(1020, 520, 40, 1020, 470, 620)
    glow.addColorStop(0, 'rgb(255 250 225 / 1)')
    glow.addColorStop(0.45, 'rgb(255 238 180 / 0.6)')
    glow.addColorStop(1, 'rgb(255 236 170 / 0)')
    c.fillStyle = glow
    c.fillRect(0, 0, 2040, 792)
    c.restore()
    // The mountain over it, and a breaking wave.
    c.beginPath()
    c.moveTo(690, 330)
    c.quadraticCurveTo(890, 220, 962, 40)
    c.lineTo(1066, 40)
    c.quadraticCurveTo(1140, 220, 1340, 330)
    c.closePath()
    const slope = c.createLinearGradient(0, 40, 0, 330)
    slope.addColorStop(0, '#2f9a92')
    slope.addColorStop(1, '#7fd0c4')
    c.fillStyle = slope
    c.fill()
    c.beginPath()
    c.moveTo(908, 156)
    c.quadraticCurveTo(944, 98, 962, 40)
    c.lineTo(1066, 40)
    c.quadraticCurveTo(1086, 98, 1122, 156)
    for (const [i, x] of [1090, 1058, 1016, 978, 940, 908].entries()) c.lineTo(x, i % 2 ? 132 : 184)
    c.closePath()
    c.fillStyle = '#fff'
    c.fill()
    for (const [x, y, r] of [[1250, 214, 88], [1340, 164, 70], [1424, 206, 60], [1192, 286, 62]] as const) {
      for (const [scale, colour] of [[1, '#f08fb0'], [0.8, '#fff'], [0.64, '#f7b9c9'], [0.4, '#fff'], [0.24, '#f08fb0']] as const) {
        c.beginPath()
        c.arc(x, y, r * scale, 0, Math.PI * 2)
        c.fillStyle = colour
        c.fill()
      }
    }
    mist(c, [[470, 800, 640], [330, 700, 694]], 58, '#f7a7b8', '#fbd9a0')
    mist(c, [[1240, 1570, 640], [1340, 1710, 694]], 58, '#a9dcef', '#8fd3b8')
    // The drum in the middle, all light.
    c.beginPath()
    c.ellipse(1020, 610, 188, 116, 0, 0, Math.PI * 2)
    c.fillStyle = '#8b4a22'
    c.fill()
    c.lineWidth = 12
    c.strokeStyle = '#3b1a12'
    c.stroke()
    c.beginPath()
    c.ellipse(1020, 540, 196, 118, 0, 0, Math.PI * 2)
    const skin = c.createRadialGradient(1020, 530, 10, 1020, 540, 190)
    skin.addColorStop(0, '#fff')
    skin.addColorStop(1, '#fdeec4')
    c.fillStyle = skin
    c.fill()
    c.stroke()
    c.strokeStyle = GOLD
    c.lineWidth = 7
    c.stroke()
    for (const [x, y, r] of [[1020, 520, 74], [936, 556, 34], [1110, 566, 40]] as const) sparkle(c, x, y, r)
    markedDrum(c, play, 640, 452, 204, 1, '#d8432c', '#e8523a')
    markedDrum(c, net, 1400, 452, 204, -1, '#2f7fb8', '#3fa7d6')
    for (const [x, y, r, colour, turn] of [[178, 262, 52, '#63bf8a', 0.3], [1862, 262, 52, '#ee7fa6', 0.1], [1020, 706, 40, '#f0533f', 0], [404, 208, 40, '#8a67c0', 0.5], [1640, 196, 40, '#f7a23b', 0.2]] as const) tag(c, x, y, r, colour, turn)
    for (const [x, y, r, colour] of [[330, 300, 40, '#fff'], [1716, 306, 40, '#fff'], [250, 560, 48, '#f7a6c0'], [1790, 560, 48, '#f7a6c0'], [830, 300, 30, '#fff']] as const) petals(c, x, y, r, colour)
    confetti(c, 420, 220, 1620, 600, 14, 20)
  })
}

/** The name under it, between the sound drums, 0.87 × 0.28 m. */
export function nameArt(): Texture {
  return painted(1392, 448, (c) => {
    waves(c, 0, 0, 1392, 448, 66, ['#7fd0c4', '#f7b9c9', '#a9dcef', '#fbe08a', '#c9b3e6', '#f6a86b'], 'rgb(255 255 255 / 0.55)')
    fan(c, 110, 470, 300, 0.2, ['#fbe9b0', '#f3a93c'])
    fan(c, 1282, 470, 300, -0.2, ['#e2d5f5', '#8a67c0'])
    const glow = c.createRadialGradient(696, 224, 40, 696, 224, 560)
    glow.addColorStop(0, 'rgb(255 250 225 / 0.95)')
    glow.addColorStop(1, 'rgb(255 250 225 / 0)')
    c.fillStyle = glow
    c.fillRect(0, 0, 1392, 448)
    lettering(c, 'OurTaiko', 696, 278, 200, 960, '#ef3b22', [[62, '#d79a21'], [48, '#fff'], [24, '#7b1410']])
    c.fillStyle = GOLD
    c.fillRect(0, 0, 1392, 12)
    c.fillRect(0, 436, 1392, 12)
  })
}

/** A board beside the screen, 0.45 × 0.83 m: the right one, and its mirror with other colours. */
export function sideArt(right: boolean, { play, net }: Marks): CutOut {
  const warm = !right
  return cutOut(812, 1484, 17, (c) => {
    if (!right) {
      c.translate(812, 0)
      c.scale(-1, 1)
    }
    // The body, its inner edge a bow round the lamp.
    const body = () => {
      c.beginPath()
      c.moveTo(150, 110)
      c.quadraticCurveTo(290, 700, 150, 1380)
      c.lineTo(520, 1420)
      c.quadraticCurveTo(700, 1300, 700, 1080)
      c.lineTo(690, 420)
      c.quadraticCurveTo(680, 180, 470, 110)
      c.closePath()
    }
    c.save()
    body()
    c.clip()
    const ground = c.createLinearGradient(0, 100, 0, 1420)
    for (const [i, colour] of (warm ? ['#8fd0ee', '#f7b9c9', '#7fd0c4', '#f6a86b'] : ['#b79be0', '#8fd0ee', '#f2867a', '#7fd0c4']).entries()) ground.addColorStop(i / 3, colour)
    c.fillStyle = ground
    c.fillRect(0, 0, 812, 1484)
    lattice(c, 0, 0, 812, 760, 74, 'rgb(255 255 255 / 0.42)', 5)
    waves(c, 0, 860, 812, 1484, 54, warm ? ['#f7a23b', '#ee7fa6', '#f6d64a', '#f0533f'] : ['#63bf8a', '#3fa7d6', '#bfe6ef', '#8a67c0'], 'rgb(255 255 255 / 0.6)')
    // The gold along the bow.
    c.beginPath()
    c.moveTo(150, 100)
    c.quadraticCurveTo(290, 700, 150, 1390)
    for (const [width, colour] of [[64, '#fff'], [48, '#e0a02c'], [20, '#fbe28c']] as const) {
      c.lineWidth = width
      c.strokeStyle = colour
      c.stroke()
    }
    c.restore()
    fan(c, 330, 590, 440, 0.72, warm ? ['#fff0e4', '#f0533f'] : ['#d8f2dd', '#4fb58a'], 1.95)
    fan(c, 316, 1240, 430, 0.62, warm ? ['#dff1fb', '#3f8fd0'] : ['#fdeeb5', '#f3a93c'], 2.05)
    mist(c, [[70, 470, 150], [40, 380, 206], [120, 450, 262]], 62, warm ? '#58b4e6' : '#8a67c0', warm ? '#bfe6ef' : '#cdb8ec')
    mist(c, [[90, 470, 1330], [40, 560, 1386]], 62, warm ? '#ee9fc0' : '#63bf8a', warm ? '#fbd9a0' : '#bfe6ef')
    tassel(c, 330, 590, 180, -0.35)
    tassel(c, 316, 1236, 150, -0.2)
    // The mark where the fans meet, on a disc of its own.
    for (const [scale, colour] of [[1.2, '#d2952a'], [1.12, '#fff']] as const) {
      c.beginPath()
      c.arc(566, 800, 112 * scale, 0, Math.PI * 2)
      c.fillStyle = colour
      c.fill()
    }
    mark(c, warm ? play : net, 566, 800, 112)
    // What grows over the top.
    for (const [x, y, r] of [[560, 124, 58], [644, 150, 50], [604, 74, 50], [700, 214, 44]] as const) petals(c, x, y, r, warm ? '#f6924a' : '#f7a6c0')
    for (const [x, y, r, colour, turn] of [[250, 720, 56, warm ? '#63bf8a' : '#3fa7d6', 0.3], [704, 560, 44, warm ? '#ee7fa6' : '#8a67c0', 0], [660, 1330, 50, warm ? '#3fa7d6' : '#f7a23b', 0.4]] as const) tag(c, x, y, r, colour, turn)
    for (const [x, y, r, colour] of [[240, 940, 46, '#fff'], [402, 1400, 42, '#fff'], [430, 330, 34, '#fff']] as const) petals(c, x, y, r, colour)
    for (const [x, y, r] of [[560, 330, 34], [250, 420, 26], [540, 1090, 34], [300, 1130, 22]] as const) sparkle(c, x, y, r)
    confetti(c, 240, 300, 640, 1300, 12, 20)
  })
}

/**
 * The front of the chest, 1.38 × 0.52 m, from one side's corner round to the other's: a panel under
 * each drum and the white doors between them.
 */
export function chestArt({ play, net }: Marks): Texture {
  const height = 900
  return painted(2400, height, (c) => {
    const panel = (x0: number, x1: number, icon: CanvasImageSource, left: boolean) => {
      c.save()
      c.beginPath()
      c.rect(x0, 0, x1 - x0, height)
      c.clip()
      const ground = c.createLinearGradient(left ? x1 : x0, 0, left ? x0 : x1, 0)
      for (const [at, colour] of [[0, '#cf2a1c'], [0.42, '#d8351f'], [0.47, '#ea7a25'], [0.7, '#ee8a28'], [0.75, '#f6bb2e'], [1, '#f9c93c']] as const) ground.addColorStop(at, colour)
      c.fillStyle = ground
      c.fillRect(x0, 0, x1 - x0, height)
      const inner = left ? [x0 + (x1 - x0) * 0.5, x1] : [x0, x0 + (x1 - x0) * 0.5]
      const outer = left ? [x0, inner[0]] : [inner[1], x1]
      if (left) lattice(c, inner[0], 0, inner[1], height, 110, 'rgb(255 255 255 / 0.2)', 5)
      else {
        c.save()
        c.beginPath()
        c.rect(inner[0], 0, (inner[1] - inner[0]) * 0.92, height)
        c.clip()
        waves(c, inner[0], 0, inner[1], height, 60, ['#cf2a1c', '#d63520'], '#df5640')
        c.restore()
      }
      // What is on it is laid out about a middle of 368.
      c.translate(0, height / 2 - 368)
      c.globalAlpha = 0.3
      fan(c, (outer[0] + outer[1]) / 2, 560, 250, left ? -0.3 : 0.3, ['#fff3c4', '#f7a23b'])
      c.globalAlpha = 1
      confetti(c, x0 + 20, 110, x1 - 20, 620, 17, 26)
      // Mist at the corner.
      const edge = left ? x0 : x1
      const turn = left ? 1 : -1
      const bands = [[-60, 210, 250], [-60, 150, 300], [-60, 250, 560]].map(([a, b, y]) => {
        const ends = [edge + a * turn, edge + b * turn]
        return [Math.min(...ends), Math.max(...ends), y] as const
      })
      mist(c, bands, 44, '#fbe28c', '#fdf0bd')
      // The mark on its tile, and a fan before the corner.
      const at = left ? x1 - 268 : x0 + 268
      fan(c, left ? x0 + 270 : x1 - 270, 540, 210, left ? -0.35 : 0.35, left ? ['#fff', '#2f7fb8'] : ['#fff', '#d8351f'])
      hexagon(c, at + 12, 384, 226, 'rgb(40 8 4 / 0.45)', 'rgb(40 8 4 / 0.45)', 20, 0.14)
      hexagon(c, at, 370, 226, '#fff', '#1f1210', 22, 0.14)
      hexagon(c, at, 370, 186, left ? '#c5344a' : '#3b1a6e', '#1f1210', 6, 0.14)
      mark(c, icon, at, 370, 144)
      c.lineWidth = 9
      c.strokeStyle = '#fff'
      c.beginPath()
      c.arc(at, 370, 144, 0, Math.PI * 2)
      c.stroke()
      petals(c, at + (left ? -330 : 330), 190, 46, '#fff')
      c.restore()
    }
    panel(0, 990, play, true)
    panel(1410, 2400, net, false)
    // The doors.
    c.fillStyle = '#eeeae2'
    c.fillRect(990, 0, 420, height)
    // Bands above and below, all the way round.
    for (const y of [0, height - 94]) {
      c.fillStyle = '#d8351f'
      c.fillRect(0, y, 2400, 94)
      c.fillStyle = '#e2602f'
      c.fillRect(0, y + (y ? 24 : 0), 2400, 70)
      lattice(c, 0, y + (y ? 24 : 0), 2400, y + (y ? 94 : 70), 42, 'rgb(255 214 170 / 0.75)', 4)
    }
    // (the upper doors reach over the bands)
    c.strokeStyle = 'rgb(70 60 56 / 0.8)'
    c.lineWidth = 5
    for (const [y, high] of [[14, 430], [456, 430]]) c.strokeRect(1010, y, 380, high)
    for (const [x, y] of [[1034, 418], [1366, 418], [1034, 482], [1366, 482]]) screw(c, x, y, 7)
  })
}

function screw(c: Context, x: number, y: number, r: number): void {
  c.beginPath()
  c.arc(x, y, r, 0, Math.PI * 2)
  c.fillStyle = '#b9b6b0'
  c.fill()
  c.lineWidth = r * 0.3
  c.strokeStyle = '#77736d'
  c.stroke()
}

/** Rows of small holes a speaker sounds through. */
function grille(c: Context, x0: number, y0: number, x1: number, y1: number, step: number, colour: string): void {
  c.fillStyle = colour
  for (let y = y0, row = 0; y <= y1; y += step, row++) {
    for (let x = x0 + (row % 2) * (step / 2); x <= x1; x += step) {
      c.beginPath()
      c.arc(x, y, step * 0.2, 0, Math.PI * 2)
      c.fill()
    }
  }
}

/** A side of the chest, 0.46 × 0.52 m: a mark in a ring over the name. */
export function flankArt(icon: CanvasImageSource, ring: string): Texture {
  return painted(736, 826, (c) => {
    c.fillStyle = '#ece8df'
    c.fillRect(0, 0, 736, 826)
    for (const y of [0, 752]) {
      c.fillStyle = '#d8351f'
      c.fillRect(0, y, 736, 74)
      c.fillStyle = '#e2602f'
      c.fillRect(0, y + (y ? 18 : 0), 736, 56)
      lattice(c, 0, y + (y ? 18 : 0), 736, y + (y ? 74 : 56), 42, 'rgb(255 214 170 / 0.75)', 4)
    }
    // The hold it is moved by.
    c.fillStyle = '#ece8df'
    c.beginPath()
    c.roundRect(226, 26, 284, 84, 14)
    c.fill()
    c.fillStyle = '#3a3634'
    c.beginPath()
    c.roundRect(246, 42, 244, 44, 12)
    c.fill()
    c.beginPath()
    c.arc(368, 360, 186, 0, Math.PI * 2)
    c.lineWidth = 12
    c.strokeStyle = ring
    c.stroke()
    mark(c, icon, 368, 360, 168)
    lettering(c, 'OurTaiko', 368, 610, 124, 600, '#ef3b22', [[40, '#d79a21'], [30, '#fff'], [15, '#7b1410']])
  })
}

/** The front of the housing round the screen, 0.87 × 0.65 m: white, with its seams and screws. */
export function housingArt(): Texture {
  return painted(870, 647, (c) => {
    c.fillStyle = '#e9e6df'
    c.fillRect(0, 0, 870, 647)
    c.globalAlpha = 0.5
    for (let y = 0, row = 0; y < 720; y += 78, row++) for (let x = (row % 2) * 45; x < 960; x += 90) hexagon(c, x, y, 42, 'rgb(0 0 0 / 0)', '#d6d1c6', 4, Math.PI / 6)
    c.globalAlpha = 1
    c.strokeStyle = '#c9c5bc'
    c.lineWidth = 3
    c.strokeRect(14, 14, 842, 619)
    for (const x of [32, 300, 570, 838]) for (const y of [32, 615]) screw(c, x, y, 6)
    for (const x of [32, 838]) for (const y of [226, 421]) screw(c, x, y, 6)
  })
}

/** The slope under the screen, 0.87 × 0.42 m, with the holes of its speaker. */
export function slopeArt(): Texture {
  return painted(870, 418, (c) => {
    c.fillStyle = '#e9e6df'
    c.fillRect(0, 0, 870, 418)
    grille(c, 315, 40, 555, 340, 12, '#54504c')
    c.strokeStyle = '#c9c5bc'
    c.lineWidth = 3
    c.strokeRect(12, 10, 846, 398)
    for (const x of [32, 838]) for (const y of [30, 388]) screw(c, x, y, 6)
  })
}

/** Where a card is laid, on the desk between the drums, 0.17 × 0.16 m. */
export function cardArt({ net }: Marks): Texture {
  return painted(456, 456, (c) => {
    waves(c, 0, 0, 456, 456, 50, ['#ee8a28', '#f3a93c', '#e2602f'], 'rgb(255 255 255 / 0.35)')
    c.fillStyle = '#fff'
    c.strokeStyle = '#d8351f'
    c.lineWidth = 9
    c.beginPath()
    c.roundRect(128, 92, 200, 200, 34)
    c.fill()
    c.stroke()
    mark(c, net, 228, 192, 72)
    c.fillStyle = '#c5281a'
    c.fillRect(0, 0, 456, 54)
    lettering(c, 'TOUCH YOUR CARD', 228, 29, 32, 400, '#fff', [])
    c.fillStyle = '#fff'
    c.fillRect(0, 336, 456, 50)
    lettering(c, 'OurTaikoNET', 228, 362, 36, 400, '#2f63b0', [])
    c.fillStyle = '#23409c'
    c.fillRect(0, 386, 456, 70)
    c.fillStyle = '#17307c'
    for (let x = 0; x < 456; x += 40) c.fillRect(x, 386, 20, 70)
  })
}

/** The voice of the desk behind it, 0.2 × 0.2 m. */
export function voiceArt(): Texture {
  return painted(408, 408, (c) => {
    const ground = c.createLinearGradient(0, 0, 0, 408)
    ground.addColorStop(0, '#d8301f')
    ground.addColorStop(0.75, '#f08a34')
    ground.addColorStop(1, '#d8351f')
    c.fillStyle = ground
    c.fillRect(0, 0, 408, 408)
    c.beginPath()
    c.arc(204, 186, 124, 0, Math.PI * 2)
    c.fillStyle = '#17161a'
    c.fill()
    c.lineWidth = 8
    c.strokeStyle = '#f7b04a'
    c.stroke()
    c.save()
    c.clip()
    grille(c, 78, 60, 330, 312, 13, '#4a4850')
    c.restore()
    c.fillStyle = '#fff'
    c.beginPath()
    c.roundRect(28, 332, 352, 46, 23)
    c.fill()
    lettering(c, 'WELCOME TO OurTaiko', 204, 356, 26, 320, '#d8351f', [])
  })
}

/** The reader standing behind that, 0.18 × 0.15 m. */
export function readerArt(): Texture {
  return painted(360, 360, (c) => {
    waves(c, 0, 0, 360, 360, 44, ['#a9dcef', '#f7b9c9', '#c9b3e6', '#fbe08a'], 'rgb(255 255 255 / 0.65)')
    for (const [x, y, r] of [[58, 170, 34], [306, 150, 40], [64, 290, 30], [300, 270, 34]] as const) petals(c, x, y, r, '#fff')
    c.fillStyle = '#e23b57'
    c.beginPath()
    c.roundRect(52, 36, 256, 54, 27)
    c.fill()
    lettering(c, 'CODE READER', 180, 65, 31, 220, '#fff', [])
    c.fillStyle = '#1c1b20'
    c.beginPath()
    c.roundRect(112, 118, 136, 100, 14)
    c.fill()
    const glass = c.createLinearGradient(124, 130, 236, 206)
    glass.addColorStop(0, '#d5dade')
    glass.addColorStop(1, '#7d858c')
    c.fillStyle = glass
    c.fillRect(124, 130, 112, 76)
  })
}

/** The small screen on the chest that takes a card: it shines by itself. */
export function touchArt(): Texture {
  return painted(480, 288, (c) => {
    const ground = c.createLinearGradient(0, 0, 0, 288)
    ground.addColorStop(0, '#5aa4ea')
    ground.addColorStop(1, '#1c4fa8')
    c.fillStyle = ground
    c.fillRect(0, 0, 480, 288)
    c.strokeStyle = '#fff'
    c.lineCap = 'round'
    c.lineWidth = 12
    c.beginPath()
    c.ellipse(240, 118, 154, 88, 0, 0, Math.PI * 2)
    c.stroke()
    for (const r of [22, 48, 74]) {
      c.beginPath()
      c.arc(150, 118, r, -0.75, 0.75)
      c.stroke()
    }
    c.beginPath()
    c.roundRect(256, 88, 92, 60, 8)
    c.stroke()
    c.fillStyle = '#fff'
    c.fillRect(256, 102, 92, 13)
    lettering(c, 'TOUCH HERE', 240, 250, 38, 400, '#fff', [])
  })
}

/** The lamps beside the screen, folds of red and white paper; one fold of it. */
export function lampArt(): Texture {
  const texture = painted(16, 64, (c) => {
    const fold = c.createLinearGradient(0, 0, 0, 64)
    for (const [at, colour] of [[0, '#c9303f'], [0.12, '#e8707a'], [0.34, '#ffffff'], [0.66, '#ffffff'], [0.88, '#e8707a'], [1, '#c9303f']] as const) fold.addColorStop(at, colour)
    c.fillStyle = fold
    c.fillRect(0, 0, 16, 64)
  })
  texture.wrapS = texture.wrapT = RepeatWrapping
  return texture
}

/** The front of a sound drum: white skin with the holes in it. */
export function speakerArt(): Texture {
  return painted(256, 256, (c) => {
    c.fillStyle = '#e9e6e0'
    c.fillRect(0, 0, 256, 256)
    c.save()
    c.beginPath()
    c.arc(128, 128, 104, 0, Math.PI * 2)
    c.clip()
    grille(c, 20, 20, 236, 236, 12, '#5d5a58')
    c.restore()
  })
}

/** Light on the drum where it was struck: a soft spot, or an arc along the rim. */
export function glowArt(): Texture {
  return painted(128, 128, (c) => {
    const glow = c.createRadialGradient(64, 64, 0, 64, 64, 64)
    glow.addColorStop(0, 'rgb(255 255 255 / 1)')
    glow.addColorStop(0.35, 'rgb(255 255 255 / 0.55)')
    glow.addColorStop(1, 'rgb(255 255 255 / 0)')
    c.fillStyle = glow
    c.fillRect(0, 0, 128, 128)
  })
}

/** The skin of the drum, a square round its face: clouded, and worn where it is struck. */
export function skinArt(): Texture {
  return painted(768, 768, (c) => {
    c.fillStyle = '#efe6d3'
    c.fillRect(0, 0, 768, 768)
    const cloud = (x: number, y: number, r: number, colour: string, strength: number) => {
      const spot = c.createRadialGradient(x, y, 0, x, y, r)
      spot.addColorStop(0, `rgb(${colour} / ${strength})`)
      spot.addColorStop(1, `rgb(${colour} / 0)`)
      c.fillStyle = spot
      c.fillRect(x - r, y - r, r * 2, r * 2)
    }
    for (let i = 0; i < 90; i++) cloud((i * 263.3) % 768, (i * 419.7) % 768, 50 + ((i * 37) % 90), i % 2 ? '255 252 244' : '186 164 128', 0.1)
    for (const x of [262, 506]) for (let i = 0; i < 14; i++) cloud(x + Math.cos(i * 2.4) * i * 5, 282 + Math.sin(i * 2.4) * i * 5, 54, '150 126 96', 0.055)
  })
}

/** Wood staves on the drum's side, under lacquer. */
export function lacquerArt(): Texture {
  return painted(1024, 256, (c) => {
    const ground = c.createLinearGradient(0, 0, 0, 256)
    ground.addColorStop(0, '#d8923c')
    ground.addColorStop(0.5, '#c9782c')
    ground.addColorStop(1, '#a9581e')
    c.fillStyle = ground
    c.fillRect(0, 0, 1024, 256)
    for (let i = 0; i < 260; i++) {
      const x = (i * 397) % 1024
      c.strokeStyle = `rgb(${i % 2 ? '90 36 8' : '255 190 110'} / ${0.03 + ((i * 31) % 10) / 160})`
      c.lineWidth = 1 + (i % 4)
      c.beginPath()
      c.moveTo(x, 0)
      c.bezierCurveTo(x + 9, 90, x - 9, 170, x + 5, 256)
      c.stroke()
    }
  })
}

/** The chest's top: dark wood, 1.3 × 0.9 m. */
export function deskArt(): Texture {
  return painted(1024, 768, (c) => {
    c.fillStyle = '#4b3022'
    c.fillRect(0, 0, 1024, 768)
    for (let i = 0; i < 900; i++) {
      const x = (i * 613.7) % 1100
      const y = (i * 229.3) % 768
      c.strokeStyle = `rgb(${i % 3 ? '28 14 8' : '140 96 66'} / ${0.06 + ((i * 17) % 10) / 90})`
      c.lineWidth = 1 + (i % 3)
      c.beginPath()
      c.moveTo(x - 90, y)
      c.bezierCurveTo(x - 30, y + 5, x + 30, y - 5, x + 90, y + 2)
      c.stroke()
    }
  })
}

/** Silvery cloth with a raised grain, which the sticks' pockets are sewn of; repeats every 2 cm. */
export function clothArt(): Texture {
  const texture = painted(64, 64, (c) => {
    c.fillStyle = '#8e9095'
    c.fillRect(0, 0, 64, 64)
    for (const [x, y] of [[16, 16], [48, 16], [0, 48], [32, 48], [64, 48]]) {
      const bead = c.createRadialGradient(x - 3, y - 4, 1, x, y, 16)
      bead.addColorStop(0, '#f4f5f7')
      bead.addColorStop(1, '#a4a7ac')
      c.fillStyle = bead
      c.beginPath()
      c.arc(x, y, 14.5, 0, Math.PI * 2)
      c.fill()
    }
  })
  texture.wrapS = texture.wrapT = RepeatWrapping
  return texture
}
