// Shapes the cabinet is made of that three.js has no geometry for: slabs with a drawn outline, a
// sheet bent round a corner, a ribbon, and boards cut out along what is printed on them.
// Metres; an outline on the floor is [x, z], one on a wall [x, y].

import { BufferGeometry, ExtrudeGeometry, Float32BufferAttribute, LatheGeometry, Path, Shape, Vector2 } from 'three'

export type Point = readonly [number, number]

/** How finely what is round is made: all of it as it is drawn here, less for the models tools/export-cabinet.mjs writes. */
export type Detail = {
  /** The share of the segments round a turned thing. */
  round: number
  /** The steps a rounded edge has. */
  bevels: number
  /** How far off an outline a point may be to be left out (metres), and a bevel as fine as that. */
  within: number
}
export const FULL: Detail = { round: 1, bevels: 4, within: 0 }

const shapeOf = (points: readonly Point[]) => new Shape(points.map(([x, y]) => new Vector2(x, y)))

/** The right half of an outline, from the middle round to the middle, and its mirror. */
export const mirrored = (half: readonly Point[]): Point[] => [...half, ...[...half].reverse().map(([x, y]): Point => [-x, y])]

/** The points along a path, drawn with the canvas' commands. */
export function along(draw: (path: Path) => void, divisions = 12): Point[] {
  const path = new Path()
  draw(path)
  return path.getPoints(divisions).map(({ x, y }): Point => [x, y])
}

/** `depth` deep and, before and behind that, as much as the `bevel` that rounds its edge outward. */
export function extrude(outline: readonly Point[], depth: number, bevel = 0, { bevels, within }: Detail = FULL): ExtrudeGeometry {
  const shape = shapeOf(within > 0 ? simplified(outline, within) : outline)
  // A bevel that is finer than the outline is left out, but not its depth.
  if (bevel <= within) return new ExtrudeGeometry(shape, { depth: depth + bevel * 2, bevelEnabled: false }).translate(0, 0, -bevel)
  return new ExtrudeGeometry(shape, { depth, bevelSize: bevel, bevelThickness: bevel, bevelSegments: bevels })
}

/** A slab lying on the floor plan `outline`, from `bottom` up. A bevel rounds its edge outward. */
export function slab(outline: readonly Point[], bottom: number, height: number, bevel = 0, detail = FULL): BufferGeometry {
  const plan = outline.map(([x, z]): Point => [x, -z])
  return extrude(plan, height - bevel * 2, bevel, detail)
    .rotateX(-Math.PI / 2)
    .translate(0, bottom + bevel, 0)
}

/** A solid with the side view `profile` ([z, y]), `width` wide about the middle. */
export function solid(profile: readonly Point[], width: number, bevel = 0, detail = FULL): BufferGeometry {
  // (its few points are all meant, and other things lie close on it)
  return extrude(profile, width - bevel * 2, bevel, { ...detail, within: 0 })
    .translate(0, 0, bevel - width / 2)
    .rotateY(-Math.PI / 2)
}

/** What a `profile` ([radius, height], upwards for its faces to look out) makes turned about the upright. */
export const turned = (profile: readonly Point[], segments: number, { within }: Detail = FULL): BufferGeometry =>
  new LatheGeometry((within > 0 ? thinned(profile, within) : profile).map(([r, y]) => new Vector2(r, y)), segments)

/** A strip of cloth `width` wide laid along `path` ([z, y]). */
export function ribbon(path: readonly Point[], width: number, thickness: number, detail = FULL): BufferGeometry {
  const under = path.map(([z, y], i): Point => {
    const [az, ay] = path[Math.max(i - 1, 0)]
    const [bz, by] = path[Math.min(i + 1, path.length - 1)]
    const length = Math.hypot(bz - az, by - ay) || 1
    return [z - ((by - ay) / length) * thickness, y + ((bz - az) / length) * thickness]
  })
  return solid([...path, ...under.reverse()], width, 0, detail)
}

/** An upright sheet along `path` ([x, z]), its picture unrolled over the whole of it. */
export function sheet(path: readonly Point[], bottom: number, top: number): BufferGeometry {
  const lengths = [0]
  for (let i = 1; i < path.length; i++) lengths.push(lengths[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]))
  const whole = lengths[lengths.length - 1]
  const position: number[] = []
  const uv: number[] = []
  const index: number[] = []
  path.forEach(([x, z], i) => {
    position.push(x, bottom, z, x, top, z)
    uv.push(lengths[i] / whole, 0, lengths[i] / whole, 1)
    if (i > 0) index.push(2 * i - 2, 2 * i, 2 * i - 1, 2 * i - 1, 2 * i, 2 * i + 1)
  })
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(position, 3))
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  return geometry
}

/** Lays a picture over [x0, y0]–[x1, y1] of a flat shape; without them, over all of it. */
export function laid<T extends BufferGeometry>(geometry: T, from?: Point, to?: Point): T {
  geometry.computeBoundingBox()
  const box = geometry.boundingBox
  if (!box) return geometry
  const [x0, y0] = from ?? [box.min.x, box.min.y]
  const [x1, y1] = to ?? [box.max.x, box.max.y]
  const at = geometry.getAttribute('position')
  const uv: number[] = []
  for (let i = 0; i < at.count; i++) uv.push((at.getX(i) - x0) / (x1 - x0), (at.getY(i) - y0) / (y1 - y0))
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  return geometry
}

/**
 * The outline of the largest patch of a mask where it is over `level`, in cells from its upper left
 * corner. The mask's own edge has to be under it.
 */
export function outlineOf(mask: ArrayLike<number>, width: number, height: number, level: number): Point[] {
  // Marching squares: each cell between four samples has the piece of outline that crosses it, from
  // one of its sides to another, the filled part on the left. A side is named by the sample it
  // starts at, and whether it runs across (0) or down (1).
  const next = new Map<number, { to: number; at: Point }>()
  const value = (x: number, y: number) => mask[y * width + x]
  const cross = (x: number, y: number, down: number): Point => {
    const a = value(x, y)
    const t = (level - a) / (value(x + 1 - down, y + down) - a)
    return down ? [x, y + t] : [x + t, y]
  }
  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const sides = { t: [x, y, 0], r: [x + 1, y, 1], b: [x, y + 1, 0], l: [x, y, 1] } as const
      const filled = [value(x, y), value(x + 1, y), value(x + 1, y + 1), value(x, y + 1)].reduce((bits, v, i) => bits | (v >= level ? 1 << i : 0), 0)
      for (const [from, to] of PIECES[filled]) {
        const [a, b] = [sides[from as Side], sides[to as Side]]
        next.set((a[1] * width + a[0]) * 2 + a[2], { to: (b[1] * width + b[0]) * 2 + b[2], at: cross(a[0], a[1], a[2]) })
      }
    }
  }
  let best: Point[] = []
  let most = 0
  while (next.size > 0) {
    const ring: Point[] = []
    let [side] = next.keys()
    for (let piece = next.get(side); piece; piece = next.get(side)) {
      ring.push(piece.at)
      next.delete(side)
      side = piece.to
    }
    const area = Math.abs(areaOf(ring))
    if (area > most) [best, most] = [ring, area]
  }
  return best
}

type Side = 't' | 'r' | 'b' | 'l'
/** By which corners are filled (1 upper left, 2 upper right, 4 lower right, 8 lower left). */
const PIECES = ['', 'lt', 'tr', 'lr', 'rb', 'lt rb', 'tb', 'lb', 'bl', 'bt', 'tr bl', 'br', 'rl', 'rt', 'tl', ''].map((pieces) => pieces.split(' ').filter(Boolean))

export function areaOf(ring: readonly Point[]): number {
  return ring.reduce((sum, [x, y], i) => {
    const [nx, ny] = ring[(i + 1) % ring.length]
    return sum + (x * ny - nx * y) / 2
  }, 0)
}

/** The path with the points between its ends left out that are within `within` of the line without them. */
export function thinned(path: readonly Point[], within: number): Point[] {
  const [first, last] = [path[0], path[path.length - 1]]
  const length = Math.hypot(last[0] - first[0], last[1] - first[1])
  let far = 0
  let split = -1
  for (let i = 1; i < path.length - 1; i++) {
    const [x, y] = [path[i][0] - first[0], path[i][1] - first[1]]
    const off = length > 0 ? Math.abs(x * (last[1] - first[1]) - y * (last[0] - first[0])) / length : Math.hypot(x, y)
    if (off > far) [far, split] = [off, i]
  }
  return far > within ? [...thinned(path.slice(0, split + 1), within).slice(0, -1), ...thinned(path.slice(split), within)] : [first, last]
}

/** The same for an outline, which closes. */
export function simplified(ring: readonly Point[], within: number): Point[] {
  if (ring.length < 4) return [...ring]
  const half = ring.length >> 1
  return [...thinned(ring.slice(0, half + 1), within).slice(0, -1), ...thinned([...ring.slice(half), ring[0]], within).slice(0, -1)]
}
