// The cabinet as plain triangles: every part of it in the cabinet's own axes, with where its colour
// comes from, by the mesh of the model it goes to.

import { BufferAttribute, BufferGeometry, DoubleSide, InstancedMesh, Matrix4, Mesh, type MeshStandardMaterial, RepeatWrapping, type Texture, Vector3 } from 'three'
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Marks } from '../../src/hands/art'
import { Cabinet } from '../../src/hands/cabinet'
import type { Detail } from '../../src/hands/shapes'

export type Picture = {
  /** Pieces of one key have one place in the models' picture. */
  key: string
  image: HTMLCanvasElement
  /** White where the picture is not to be seen through. */
  mask?: HTMLCanvasElement
}
export type Piece = {
  /** The mesh of the model it is part of. */
  name: string
  /** Not indexed: position, normal, and uv from the picture's upper left corner, as glTF has it. */
  geometry: BufferGeometry
  /** The picture that is on it, else its colour. */
  picture: (Picture & { repeats: boolean }) | null
  colour: string
  /** How many pixels it gets for its size, against others; by what is on the picture unless given. */
  weight?: number
}

/** The surface (m²) of the smallest part a model has, and how far it is round the thinnest (m). */
export type Least = { area: number; girth: number }

/** Two faces at less than this (radians) are one round surface. */
const CREASE = 0.7

/**
 * `least`: what is smaller or thinner than this is left out. `pictures`: those of the cabinet in the
 * order it has them, the same for every detail; the first to be made puts them there.
 */
export function piecesOf(marks: Marks, detail: Detail, least: Least, pictures: Picture[]): Piece[] {
  const cabinet = new Cabinet(marks, [], detail, true)
  cabinet.view.updateMatrixWorld(true)
  const pieces: Piece[] = []
  const order = new Map<Texture, number>()
  cabinet.view.traverse((part) => {
    if (!(part instanceof Mesh)) return
    const materials = [part.material].flat() as MeshStandardMaterial[]
    for (const { map } of materials) {
      if (!map || order.has(map)) continue
      const image = map.image as HTMLCanvasElement
      // (by what is on it: the same is drawn anew for each pocket)
      pictures[order.size] ??= { key: image.toDataURL(), image }
      order.set(map, order.size)
    }
    const places: Matrix4[] = []
    if (part instanceof InstancedMesh) {
      for (let i = 0; i < part.count; i++) {
        const place = new Matrix4()
        part.getMatrixAt(i, place)
        places.push(place.premultiply(part.matrixWorld))
      }
    } else places.push(part.matrixWorld)
    const source = part.geometry as BufferGeometry
    source.computeBoundingSphere()
    const [area, long] = [areaOf(source), 2 * (source.boundingSphere?.radius ?? 0)]
    if (area < least.area || area < least.girth * long) return
    const whole = source.index ? source.toNonIndexed() : source.clone()
    // An extruded shape is faceted, also where its outline is round. (three takes corners within a
    // hundredth of a unit for one: in millimetres that is right.)
    if (source.type === 'ExtrudeGeometry') toCreasedNormals(whole.scale(1000, 1000, 1000), CREASE).scale(0.001, 0.001, 0.001)
    const groups = materials.length > 1 ? source.groups : [{ start: 0, count: Infinity, materialIndex: 0 }]
    for (const { start, count, materialIndex = 0 } of groups) {
      const material = materials[materialIndex]
      for (const place of places) {
        const geometry = cut(whole, start, count).applyMatrix4(place)
        const { map } = material
        const uv = geometry.getAttribute('uv') as BufferAttribute
        if (map) {
          map.updateMatrix()
          uv.applyMatrix3(map.matrix)
        }
        for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i))
        pieces.push({
          name: part.name || material.name || 'body',
          geometry: material.side === DoubleSide ? bothSides(geometry) : geometry,
          picture: map && { ...pictures[order.get(map) as number], repeats: map.wrapS === RepeatWrapping },
          colour: material.color.getStyle(),
        })
      }
    }
  })
  cabinet.dispose()
  return pieces
}

const NAMES = ['position', 'normal', 'uv'] as const

function cut(geometry: BufferGeometry, start: number, count: number): BufferGeometry {
  const piece = new BufferGeometry()
  for (const name of NAMES) {
    const { array, itemSize } = geometry.getAttribute(name)
    piece.setAttribute(name, new BufferAttribute(new Float32Array(array.slice(start * itemSize, count === Infinity ? undefined : (start + count) * itemSize)), itemSize))
  }
  return piece
}

/** What is seen from both sides, as two surfaces that are seen from one. */
function bothSides(geometry: BufferGeometry): BufferGeometry {
  const both = new BufferGeometry()
  for (const name of NAMES) {
    const { array, itemSize, count } = geometry.getAttribute(name)
    const all = new Float32Array(array.length * 2)
    all.set(array)
    for (let i = 0; i < count; i++) {
      // The other way round: its first corner stays, the other two change places.
      const from = i % 3 === 0 ? i : i % 3 === 1 ? i + 1 : i - 1
      for (let k = 0; k < itemSize; k++) all[(count + i) * itemSize + k] = array[from * itemSize + k] * (name === 'normal' ? -1 : 1)
    }
    both.setAttribute(name, new BufferAttribute(all, itemSize))
  }
  return both
}

/** The triangles of a piece that are said to stay. */
export function keep(geometry: BufferGeometry, stays: (triangle: number) => boolean): BufferGeometry {
  const kept = new BufferGeometry()
  const triangles = Array.from({ length: geometry.getAttribute('position').count / 3 }, (_, i) => i).filter(stays)
  for (const name of NAMES) {
    const { array, itemSize } = geometry.getAttribute(name)
    const all = new Float32Array(triangles.length * 3 * itemSize)
    triangles.forEach((triangle, i) => all.set(array.slice(triangle * 3 * itemSize, (triangle + 1) * 3 * itemSize), i * 3 * itemSize))
    kept.setAttribute(name, new BufferAttribute(all, itemSize))
  }
  return kept
}

export function areaOf(geometry: BufferGeometry): number {
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()]
  const { position } = geometry.attributes
  const { index } = geometry
  const corner = (i: number, into: Vector3) => into.fromBufferAttribute(position, index ? index.getX(i) : i)
  let area = 0
  for (let i = 0; i < (index ?? position).count; i += 3) {
    corner(i, a)
    corner(i + 1, b).sub(a)
    corner(i + 2, c).sub(a)
    area += b.cross(c).length() / 2
  }
  return area
}
