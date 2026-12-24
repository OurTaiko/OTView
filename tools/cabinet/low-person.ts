// player_low.glb: hands/player.glb, the person who plays, for where many are seen or few triangles
// can be drawn. The same bones; one picture; what is never seen (the inside of the mouth, the
// skin's ends under the clothes) left out.

import { BufferAttribute, BufferGeometry, SkinnedMesh, Vector3, WebGLRenderer, type Object3D } from 'three'
import { MeshoptSimplifier } from 'meshoptimizer'
import { drums } from '../../src/hands/drum'
import { strokesOf } from '../../src/hands/motion'
import { Person, modelOf } from '../../src/hands/person'
import { atlasOf, spread } from './atlas'
import { Packer, readGlb, type Gltf } from './glb'
import type { Piece } from './pieces'
import { pngOf } from './png'
import { personLooks, seen } from './sight'

const SIDE = 512
const TRIANGLES = 2950
/**
 * What makes two corners as different as being apart (metres) does: another normal, being apart on
 * the picture, so that it is not drawn askew, and being apart as the person drums and walks, so
 * that there are corners left where the joints bend.
 */
const NORMAL = 0.012
const PRINTED = 0.25
const BENT = 0.7
/** What is looked at most keeps the most: how finely the shape of a part is kept, and how many pixels it gets for its size. */
const ATTENTION: Record<string, { shape: number; pixels: number }> = {
  skin: { shape: 1, pixels: 1 },
  cloth: { shape: 0.6, pixels: 1 },
  shoes: { shape: 0.4, pixels: 0.7 },
  hair: { shape: 0.4, pixels: 0.7 },
  eyes: { shape: 1, pixels: 2 },
  brows: { shape: 3, pixels: 2 },
}
const FACE = 2.2
/** Around the middle of the eyes, the nose and the lips (metres) normals and the picture count for this much more. */
const FEATURES = new Vector3(0, 1.495, -0.135)
const FEATURES_WITHIN = 0.05
const FEATURES_MORE = 4
/**
 * With few corners the skull would come through the hair, and the skin through the brows: these
 * are raised by this much (metres), and the skin that is under them is lowered.
 */
const LIFTED = 0.002
const SUNK = 0.007
/** Above this (metres) the skin's seams are the lips and the eyelids, whose corners all stay. */
const LIPS = 1.46
/** A picture that is seen through in places is, below this. */
const CUTOFF = 0.4

type Part = { name: string; mesh: SkinnedMesh; geometry: BufferGeometry; image: ImageBitmap; cut: boolean }

export async function lowPersonOf(player: Uint8Array<ArrayBuffer>): Promise<{ data: Uint8Array<ArrayBuffer>; said: string }> {
  const model = await modelOf(player)
  model.updateMatrixWorld(true)
  const parts: Part[] = []
  model.traverse((part) => {
    if (!(part instanceof SkinnedMesh)) return
    const { map, alphaTest } = part.material
    parts.push({ name: part.name.replace('player-', ''), mesh: part, geometry: part.geometry, image: map.image, cut: alphaTest > 0 })
  })
  const bent = bentOf(model, parts)
  // Out of what can be seen; what is solid also through the hair, which has gaps.
  const renderer = new WebGLRenderer()
  const flat = parts.map(({ geometry }) => plain(geometry))
  const solid = parts.flatMap(({ cut }, i) => (cut ? [] : [i]))
  const covered = seen(renderer, flat, personLooks())
  const sight = [...covered]
  for (const [i, own] of seen(renderer, solid.map((i) => flat[i]), personLooks()).entries()) sight[solid[i]] = own
  renderer.dispose()
  const index = parts.map(({ geometry }, i) => [...(geometry.index as BufferAttribute).array].filter((_, k) => sight[i][Math.floor(k / 3)]))
  const all = await simplified(parts, index, bent)
  parts.forEach((part, i) => part.cut ? moved(part, LIFTED, () => true) : moved(part, -SUNK, hiddenOf(part, covered[i])))
  // One picture for all of it.
  const pieces: (Piece & { of: Part })[] = parts.flatMap((part, i) => piecesOf(part, all[i]))
  const { canvas, mask, density } = atlasOf(pieces, SIDE)
  const picture = await pngOf(canvas, mask)
  const triangles = pieces.reduce((sum, { geometry }) => sum + (geometry.index?.count ?? 0) / 3, 0)
  return { data: glbOf(player, pieces, picture), said: `player_low.glb: ${triangles} triangles, ${density.toFixed(0)} pixels to a metre` }
}

const attribute = (geometry: BufferGeometry, name: string) => geometry.getAttribute(name) as BufferAttribute
const plain = (geometry: BufferGeometry) => new BufferGeometry().setAttribute('position', attribute(geometry, 'position')).setIndex(geometry.index).toNonIndexed()

/** Where each corner of each part is as the person drums, and with their knees bent as well; the model is theirs from then on. */
function bentOf(model: Object3D, parts: readonly Part[]): Float32Array[][] {
  const person = new Person(model, drums[1])
  // As they lie on the drum and as they are raised, the arms are bent differently.
  const strokes = strokesOf([{ time: 1, key: 1 }, { time: 1, key: 2 }, { time: 2, key: 0 }, { time: 2, key: 3 }])
  const poses = [[1, 0], [1.88, 1]].map(([time, knees]) => {
    person.pose(strokes, time)
    for (const side of ['L', 'R']) {
      model.getObjectByName(`upperleg01_${side}`)?.rotation.set(0.7 * knees, 0, 0)
      model.getObjectByName(`lowerleg01_${side}`)?.rotation.set(-1.1 * knees, 0, 0)
    }
    model.updateMatrixWorld(true)
    return parts.map(({ mesh }) => {
      mesh.skeleton.update()
      const at = new Float32Array(attribute(mesh.geometry, 'position').count * 3)
      const corner = new Vector3()
      for (let i = 0; i < at.length / 3; i++) mesh.getVertexPosition(i, corner).toArray(at, i * 3)
      return at
    })
  })
  return parts.map((_, i) => poses.map((pose) => pose[i]))
}

/** Whether a corner of a part is on none of the triangles that are seen. */
function hiddenOf({ geometry }: Part, sight: Uint8Array): (corner: number) => boolean {
  const shown = new Set([...(geometry.index as BufferAttribute).array].filter((_, i) => sight[Math.floor(i / 3)]))
  return (corner) => !shown.has(corner)
}

/** Moves corners along their normals. */
function moved({ geometry }: Part, by: number, which: (corner: number) => boolean): void {
  const [at, normal] = [attribute(geometry, 'position'), attribute(geometry, 'normal')]
  for (let i = 0; i < at.count; i++) if (which(i)) at.setXYZ(i, at.getX(i) + normal.getX(i) * by, at.getY(i) + normal.getY(i) * by, at.getZ(i) + normal.getZ(i) * by)
}

/** The island of the picture each corner is on. */
function islandsOf(geometry: BufferGeometry): (corner: number) => number {
  const group = Array.from({ length: attribute(geometry, 'uv').count }, (_, i) => i)
  const find = (i: number): number => (group[i] === i ? i : (group[i] = find(group[i])))
  const whole = (geometry.index as BufferAttribute).array
  for (let i = 0; i < whole.length; i++) group[find(whole[i])] = find(whole[i - (i % 3)])
  return find
}

/** The corners where two islands of the picture meet on the face. */
function lipsOf(geometry: BufferGeometry): Uint8Array {
  const at = attribute(geometry, 'position')
  const island = islandsOf(geometry)
  const meeting = new Map<string, Set<number>>()
  const key = (i: number) => `${at.getX(i)} ${at.getY(i)} ${at.getZ(i)}`
  for (let i = 0; i < at.count; i++) meeting.set(key(i), (meeting.get(key(i)) ?? new Set()).add(island(i)))
  return Uint8Array.from({ length: at.count }, (_, i) => Number(at.getY(i) > LIPS && (meeting.get(key(i))?.size ?? 0) > 1))
}

/** Numbers there are for a corner besides its place. */
const MORE = 11

/** Every part's triangles, together no more than there may be: as many as leave each as near to its shape as the others. */
async function simplified(parts: readonly Part[], index: readonly number[][], bent: readonly Float32Array[][]): Promise<Uint32Array[]> {
  await MeshoptSimplifier.ready
  const sources = parts.map(({ name, geometry }, i) => {
    const [at, normal, uv, poses] = [attribute(geometry, 'position'), attribute(geometry, 'normal'), attribute(geometry, 'uv'), bent[i]]
    const picture = spread(geometry)
    // The normal, where it is in the two bent poses, and on the picture.
    const more = new Float32Array(at.count * MORE)
    const corner = new Vector3()
    for (let k = 0; k < at.count; k++) {
      const near = FEATURES.distanceTo(corner.fromBufferAttribute(at, k)) / FEATURES_WITHIN
      const care = 1 + FEATURES_MORE * Math.exp(-near * near)
      for (let axis = 0; axis < 3; axis++) {
        more[k * MORE + axis] = normal.getComponent(k, axis) * NORMAL * care
        for (const [n, pose] of poses.entries()) more[k * MORE + 3 + n * 3 + axis] = pose[k * 3 + axis] * BENT
      }
      more.set([uv.getX(k) * picture.width * PRINTED * care, uv.getY(k) * picture.height * PRINTED * care], k * MORE + 9)
    }
    return { index: Uint32Array.from(index[i]), position: new Float32Array(at.array), more, stay: name === 'skin' ? lipsOf(geometry) : null, shape: ATTENTION[name].shape }
  })
  /** What is left of them when none may be further off than this (metres). */
  const within = (error: number) =>
    sources.map(({ index, position, more, stay, shape }) => {
      const scale = MeshoptSimplifier.getScale(position, 3)
      return MeshoptSimplifier.simplifyWithAttributes(index, position, 3, more, MORE, new Array(MORE).fill(1 / scale), stay, 0, error / shape / scale)[0]
    })
  let [low, high] = [0, 0.1]
  for (let i = 0; i < 14; i++) {
    const middle = (low + high) / 2
    if (within(middle).reduce((sum, { length }) => sum + length / 3, 0) > TRIANGLES) low = middle
    else high = middle
  }
  return within(high)
}

/** A part by the islands its picture is cut into, but for those that share one: each has its own place in the new picture. */
function piecesOf(part: Part, triangles: Uint32Array): (Piece & { of: Part })[] {
  const { name, geometry, image } = part
  const find = part.cut || name === 'shoes' ? () => 0 : islandsOf(geometry)
  const islands = new Map<number, number[]>()
  for (const corner of triangles) {
    const island = find(corner)
    islands.set(island, [...(islands.get(island) ?? []), corner])
  }
  const picture = picturesOf(image, part.cut)
  return [...islands].map(([island, corners]) => {
    const kept = [...new Set(corners)]
    const at = new Map(kept.map((corner, i) => [corner, i]))
    const own = new BufferGeometry().setIndex(corners.map((corner) => at.get(corner) as number))
    for (const [key, source] of Object.entries(geometry.attributes)) {
      const { itemSize } = source
      own.setAttribute(key, new BufferAttribute(Float32Array.from(kept.flatMap((corner) => Array.from({ length: itemSize }, (_, k) => source.getComponent(corner, k)))), itemSize))
    }
    own.computeBoundingBox()
    const middle = own.boundingBox?.getCenter(new Vector3()) ?? new Vector3()
    return { of: part, name, geometry: own, picture: { ...picture, key: `${name} ${island}`, repeats: false }, colour: '', weight: ATTENTION[name].pixels * (name === 'skin' && middle.y > 1.5 ? FACE : 1) }
  })
}

/** The picture with nothing to be seen through, its middle colour where it is, and where that is. */
function picturesOf(image: ImageBitmap, cut: boolean): { image: HTMLCanvasElement; mask?: HTMLCanvasElement } {
  const draw = (paint: (c: CanvasRenderingContext2D) => void) => {
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    paint(canvas.getContext('2d') as CanvasRenderingContext2D)
    return canvas
  }
  if (!cut) return { image: draw((c) => c.drawImage(image, 0, 0)) }
  const data = draw((c) => c.drawImage(image, 0, 0)).getContext('2d')?.getImageData(0, 0, image.width, image.height).data ?? []
  const sum = [0, 0, 0, 0]
  for (let i = 0; i < data.length; i += 4) for (let k = 0; k < 4; k++) sum[k] += k < 3 ? data[i + k] * data[i + 3] : data[i + 3]
  return {
    image: draw((c) => {
      c.fillStyle = `rgb(${sum.slice(0, 3).map((n) => Math.round(n / sum[3])).join(' ')})`
      c.fillRect(0, 0, image.width, image.height)
      c.drawImage(image, 0, 0)
    }),
    mask: draw((c) => {
      c.drawImage(image, 0, 0)
      c.globalCompositeOperation = 'source-in'
      c.fillStyle = '#fff'
      c.fillRect(0, 0, image.width, image.height)
      c.globalCompositeOperation = 'destination-over'
      c.fillStyle = '#000'
      c.fillRect(0, 0, image.width, image.height)
    }),
  }
}

/** The bones as they are in the file it is made of, and two meshes: what is solid, and hair, which is seen through. */
function glbOf(player: Uint8Array, pieces: readonly (Piece & { of: Part })[], picture: Uint8Array): Uint8Array<ArrayBuffer> {
  const { json: from, bin } = readGlb(player)
  const [skin] = from.skins
  const bones = from.nodes.filter(({ mesh }: Gltf) => mesh === undefined)
  if (skin.joints.some((joint: number) => joint >= bones.length)) throw new Error('The meshes come before the bones.')
  const look = { pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.8 } }
  const json: Gltf = {
    asset: { ...from.asset, generator: 'OTView tools/export-cabinet.mjs' },
    scene: 0,
    scenes: [{ nodes: [skin.skeleton], ...(from.scenes[0].extras && { extras: from.scenes[0].extras }) }],
    nodes: [...bones],
    meshes: [],
    materials: [{ name: 'body', ...look }, { name: 'hair', ...look, alphaMode: 'MASK', alphaCutoff: CUTOFF, doubleSided: true }],
    textures: [{ sampler: 0, source: 0 }],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }],
  }
  const file = new Packer(json)
  json.images = [{ name: 'player', mimeType: 'image/png', bufferView: file.view(picture) }]
  const { byteOffset = 0, byteLength } = from.bufferViews[from.accessors[skin.inverseBindMatrices].bufferView]
  const inverse = new Float32Array(bin.slice(byteOffset, byteOffset + byteLength).buffer)
  json.skins = [{ ...skin, inverseBindMatrices: file.accessor(inverse, 16) }]
  for (const [material, name] of ['player-body', 'player-hair'].entries()) {
    const own = pieces.filter(({ of }) => of.cut === (material === 1)).map(({ geometry }) => geometry)
    const joined = (key: string) => own.flatMap((geometry) => [...attribute(geometry, key).array])
    const starts = own.map((_, i) => own.slice(0, i).reduce((sum, geometry) => sum + attribute(geometry, 'position').count, 0))
    const weights = joined('skinWeight')
    const bytes = new Uint8Array(weights.length)
    for (let i = 0; i < weights.length; i += 4) {
      for (let k = 0; k < 4; k++) bytes[i + k] = Math.round(weights[i + k] * 255)
      bytes[i] += 255 - bytes.subarray(i, i + 4).reduce((sum, n) => sum + n, 0)
    }
    json.meshes.push({
      name,
      primitives: [
        {
          attributes: {
            POSITION: file.positions(new Float32Array(joined('position'))),
            NORMAL: file.corners(new Float32Array(joined('normal')), 3),
            TEXCOORD_0: file.corners(new Float32Array(joined('uv')), 2),
            JOINTS_0: file.corners(new Uint8Array(joined('skinIndex')), 4),
            WEIGHTS_0: file.corners(bytes, 4, { normalized: true }),
          },
          indices: file.triangles(own.flatMap((geometry, i) => [...(geometry.index?.array ?? [])].map((k) => k + starts[i]))),
          material,
        },
      ],
    })
    json.scenes[0].nodes.push(json.nodes.push({ name, mesh: material, skin: 0 }) - 1)
  }
  return file.finish()
}
