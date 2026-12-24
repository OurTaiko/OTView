// One picture with everything that is on a model in it, for the model to have one material: the
// used part of each of its pictures, as large as it is on the model, and a patch of each plain colour.

import type { BufferAttribute, BufferGeometry } from 'three'
import type { Picture, Piece } from './pieces'
import { packed, type Rect } from './packing'

/** Pixels of its own edge around each part, for the smaller copies of the picture not to mix them. */
const EDGE = 6
const PATCH = 4
/** What a picture loses (of 255) at a quarter of its size, below which there is nothing to read in it. */
const PLAIN = 8

type Part = {
  picture: Pick<Picture, 'image' | 'mask'>
  /** The part of the picture that is used, in shares of it from its upper left corner; more than 1 where it repeats. */
  used: Rect
  repeats: boolean
  /** How large the whole picture is on the model; null for a plain colour. */
  metres: { width: number; height: number } | null
  weight: number
  pieces: BufferGeometry[]
}

const contextOf = (canvas: HTMLCanvasElement) => canvas.getContext('2d') as CanvasRenderingContext2D

function canvasOf(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

/**
 * Draws the picture, `side` pixels wide and high, and puts every piece's uv in it. `mask` is white
 * where it is not to be seen through, `density` its pixels to a metre at a weight of 1.
 */
export function atlasOf(pieces: readonly Piece[], side: number): { canvas: HTMLCanvasElement; mask: HTMLCanvasElement; density: number } {
  const parts = partsOf(pieces)
  // The most pixels to a metre that still go in.
  let [low, high] = [10, 4000]
  let places: Rect[] | null = null
  while (high - low > 4) {
    const density = (low + high) / 2
    const tried = packed(parts.map((part) => sizeOf(part, density * part.weight)), side)
    if (tried) [low, places] = [density, tried]
    else high = density
  }
  if (!places) throw new Error('What is on the model does not go into one picture.')
  const [canvas, mask] = ['#808080', '#fff'].map((ground) => {
    const canvas = canvasOf(side, side)
    const c = contextOf(canvas)
    c.fillStyle = ground
    c.fillRect(0, 0, side, side)
    return canvas
  })
  for (const [i, part] of parts.entries()) {
    const [x, y, width, height] = [places[i].x + EDGE, places[i].y + EDGE, places[i].width - 2 * EDGE, places[i].height - 2 * EDGE]
    const { picture } = part
    contextOf(canvas).drawImage(edged(drawn(picture.image, part, width, height)), places[i].x, places[i].y)
    if (picture.mask) contextOf(mask).drawImage(edged(drawn(picture.mask, part, width, height)), places[i].x, places[i].y)
    for (const geometry of part.pieces) {
      const uv = geometry.getAttribute('uv') as BufferAttribute
      for (let k = 0; k < uv.count; k++) {
        const [u, v] = part.metres ? [(uv.getX(k) - part.used.x) / part.used.width, (uv.getY(k) - part.used.y) / part.used.height] : [0.5, 0.5]
        uv.setXY(k, (x + u * width) / side, (y + v * height) / side)
      }
    }
  }
  return { canvas, mask, density: low }
}

function partsOf(pieces: readonly Piece[]): Part[] {
  const parts = new Map<string, Part>()
  for (const { geometry, picture, colour, weight } of pieces) {
    const key = picture?.key ?? colour
    if (picture?.repeats) toFirst(geometry)
    const used = boxOf(geometry)
    const metres = picture && spread(geometry)
    const known = parts.get(key)
    if (known) {
      known.pieces.push(geometry)
      known.used = around(known.used, used)
      if (known.metres && metres) known.metres = { width: Math.max(known.metres.width, metres.width), height: Math.max(known.metres.height, metres.height) }
    } else parts.set(key, { picture: picture ?? { image: patch(colour) }, used, repeats: picture?.repeats ?? false, metres, weight: weight ?? (picture && isPlain(picture.image) ? 0.5 : 1), pieces: [geometry] })
  }
  return [...parts.values()]
}

function boxOf(geometry: BufferGeometry): Rect {
  const { array } = geometry.getAttribute('uv')
  const [least, most] = [[Infinity, Infinity], [-Infinity, -Infinity]]
  for (let i = 0; i < array.length; i++) {
    least[i % 2] = Math.min(least[i % 2], array[i])
    most[i % 2] = Math.max(most[i % 2], array[i])
  }
  return { x: least[0], y: least[1], width: most[0] - least[0], height: most[1] - least[1] }
}

function around(a: Rect, b: Rect): Rect {
  const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)]
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y }
}

/** Moves a uv that repeats by whole pictures, to the first of them. */
function toFirst(geometry: BufferGeometry): void {
  const { x, y } = boxOf(geometry)
  const uv = geometry.getAttribute('uv') as BufferAttribute
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) - Math.floor(x), uv.getY(i) - Math.floor(y))
}

/** How many metres the whole width and height of its picture take on a piece. */
export function spread(geometry: BufferGeometry): { width: number; height: number } {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry
  const [p, t] = [flat.getAttribute('position').array, flat.getAttribute('uv').array]
  let [width, height, area] = [0, 0, 0]
  for (let i = 0; i < p.length / 9; i++) {
    const e = [0, 1, 2].map((k) => p[i * 9 + 3 + k] - p[i * 9 + k])
    const f = [0, 1, 2].map((k) => p[i * 9 + 6 + k] - p[i * 9 + k])
    const [a, b] = [t[i * 6 + 2] - t[i * 6], t[i * 6 + 3] - t[i * 6 + 1]]
    const [c, d] = [t[i * 6 + 4] - t[i * 6], t[i * 6 + 5] - t[i * 6 + 1]]
    const turned = a * d - b * c
    // (the thin sides of what is printed have no width in the picture)
    if (Math.abs(turned) < 1e-9) continue
    const size = Math.hypot(e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0])
    width += size * Math.hypot(...e.map((n, k) => (n * d - f[k] * b) / turned))
    height += size * Math.hypot(...e.map((n, k) => (f[k] * a - n * c) / turned))
    area += size
  }
  return area ? { width: width / area, height: height / area } : { width: 0, height: 0 }
}

/** Never more pixels than it is painted with. */
function sizeOf({ picture: { image }, used, metres }: Part, density: number): { width: number; height: number } {
  if (!metres) return { width: PATCH + 2 * EDGE, height: PATCH + 2 * EDGE }
  const pixels = (size: number, most: number, share: number) => Math.max(2, Math.ceil(Math.min(size * density, most) * share)) + 2 * EDGE
  return { width: pixels(metres.width, image.width, used.width), height: pixels(metres.height, image.height, used.height) }
}

/** Whether a picture has nothing to read in it: wood, lacquer, hide. It is as good at half the size. */
function isPlain(image: HTMLCanvasElement): boolean {
  const at = (size: number) => {
    const [small, back] = [canvasOf(size, size), canvasOf(256, 256)]
    contextOf(small).drawImage(image, 0, 0, size, size)
    contextOf(back).drawImage(small, 0, 0, 256, 256)
    return contextOf(back).getImageData(0, 0, 256, 256).data
  }
  const [fine, coarse] = [at(256), at(64)]
  return Math.sqrt(fine.reduce((sum, n, i) => sum + (n - coarse[i]) ** 2, 0) / fine.length) < PLAIN
}

function patch(colour: string): HTMLCanvasElement {
  const canvas = canvasOf(PATCH, PATCH)
  const c = contextOf(canvas)
  c.fillStyle = colour
  c.fillRect(0, 0, PATCH, PATCH)
  return canvas
}

/** The used part of a picture, at a size. */
function drawn(image: HTMLCanvasElement, { used, repeats, metres }: Part, width: number, height: number): HTMLCanvasElement {
  if (!metres) return image
  const canvas = canvasOf(width, height)
  const c = contextOf(canvas)
  const [w, h] = [width / used.width, height / used.height]
  // Halved for as long as it is more than twice as large: drawn smaller at once, pixels are passed over.
  while (image.width > 2 * w && image.height > 2 * h) {
    const half = canvasOf(Math.ceil(image.width / 2), Math.ceil(image.height / 2))
    contextOf(half).drawImage(image, 0, 0, half.width, half.height)
    image = half
  }
  const [columns, rows] = repeats ? [Math.ceil(used.x + used.width), Math.ceil(used.y + used.height)] : [1, 1]
  for (let x = 0; x < columns; x++) for (let y = 0; y < rows; y++) c.drawImage(image, (x - used.x) * w, (y - used.y) * h, w, h)
  return canvas
}

/** With its outermost pixels drawn out into an edge. */
function edged(inner: HTMLCanvasElement): HTMLCanvasElement {
  const { width, height } = inner
  const outer = canvasOf(width + 2 * EDGE, height + 2 * EDGE)
  const c = contextOf(outer)
  c.imageSmoothingEnabled = false
  // From where and how much, to where and how much: before it, it, and after it.
  const bands = (size: number) => [[0, 1, 0, EDGE], [0, size, EDGE, size], [size - 1, 1, EDGE + size, EDGE]]
  for (const [sx, sw, dx, dw] of bands(width)) for (const [sy, sh, dy, dh] of bands(height)) c.drawImage(inner, sx, sy, sw, sh, dx, dy, dw, dh)
  return outer
}
