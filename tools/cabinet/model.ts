// cabinet.glb and cabinet_far.glb: the cabinet near and far off, with one picture for both. Runs in
// a browser (page.ts), as what is printed on it is drawn on canvases.

import { BufferAttribute, BufferGeometry, WebGLRenderer } from 'three'
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import type { Marks } from '../../src/hands/art'
import type { Detail } from '../../src/hands/shapes'
import { atlasOf } from './atlas'
import { writeGlb, type Gltf } from './glb'
import { areaOf, keep, piecesOf, type Least, type Piece } from './pieces'
import { seen } from './sight'

/** The file of the picture, beside the models'. */
export const PICTURE = 'cabinet.png'

const LEVELS: readonly { file: string; detail: Detail; least: Least }[] = [
  { file: 'cabinet.glb', detail: { round: 0.45, bevels: 2, within: 0.0016 }, least: { area: 0, girth: 0 } },
  { file: 'cabinet_far.glb', detail: { round: 0.15, bevels: 1, within: 0.009 }, least: { area: 0.009, girth: 0.045 } },
]
/** A triangle that was not seen but touches one that was is left out only if it is larger (m²): a small one may have been missed. */
const MISSED = 2e-5

const MATERIALS: Record<string, Gltf> = {
  cabinet: { name: 'cabinet', pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.45 } },
  // The paper lamps and the card's little screen, which shine.
  lamps: { name: 'lamps', pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.5 }, emissiveTexture: { index: 0 }, emissiveFactor: [0.6, 0.6, 0.6] },
  // Dark until something is shown on it.
  screen: { name: 'screen', pbrMetallicRoughness: { baseColorFactor: [0.0075, 0.0052, 0.0044, 1], metallicFactor: 0, roughnessFactor: 1 }, extensions: { KHR_materials_unlit: {} } },
}
/** In the order they are in the file. */
export const MESHES = ['body', 'skin_1p', 'skin_2p', 'rim_1p', 'rim_2p', 'screen', 'lamps', 'sticks'] as const

export type Made = { files: { name: string; data: Uint8Array<ArrayBuffer> }[]; said: string[] }

export async function modelsOf(marks: Marks): Promise<Made> {
  const said: string[] = []
  const renderer = new WebGLRenderer()
  const pictures: HTMLCanvasElement[] = []
  const levels = LEVELS.map(({ file, detail, least }) => {
    const all = piecesOf(marks, detail, least, pictures)
    const sight = seen(renderer, all.map(({ geometry }) => geometry))
    const pieces = all.map((piece, i) => ({ ...piece, geometry: keep(piece.geometry, visible(piece.geometry, sight[i])) })).filter(({ geometry }) => geometry.getAttribute('position').count)
    said.push(`${file}: ${trianglesOf(pieces)} of ${trianglesOf(all)} triangles can be seen`)
    return { file, pieces }
  })
  renderer.dispose()
  const { canvas, density } = atlasOf(levels.flatMap(({ pieces }) => pieces).filter(({ name }) => name !== 'screen'))
  said.push(`${PICTURE}: ${density.toFixed(0)} pixels to a metre`)
  const picture = await new Promise<Blob>((done, failed) => canvas.toBlob((blob) => (blob ? done(blob) : failed(new Error('The picture could not be written.'))), 'image/png'))
  const files = levels.map(({ file, pieces }) => ({ name: file, data: glbOf(pieces) }))
  return { files: [...files, { name: PICTURE, data: new Uint8Array(await picture.arrayBuffer()) }], said }
}

const trianglesOf = (pieces: readonly Piece[]) => pieces.reduce((sum, { geometry }) => sum + geometry.getAttribute('position').count / 3, 0)

/** Seen, or so small beside one that is that it was passed over. */
function visible(geometry: BufferGeometry, sight: Uint8Array): (triangle: number) => boolean {
  const { array } = geometry.getAttribute('position')
  const corner = (i: number) => [0, 1, 2].map((k) => Math.round(array[i * 3 + k] * 1e5)).join()
  const near = new Set<string>()
  for (let i = 0; i < sight.length * 3; i++) if (sight[Math.floor(i / 3)]) near.add(corner(i))
  return (triangle) => {
    if (sight[triangle]) return true
    const corners = [0, 1, 2].map((k) => triangle * 3 + k)
    if (corners.filter((i) => near.has(corner(i))).length < 2) return false
    return areaOf(new BufferGeometry().setAttribute('position', new BufferAttribute(array.slice(triangle * 9, triangle * 9 + 9), 3))) < MISSED
  }
}

function glbOf(pieces: readonly Piece[]): Uint8Array<ArrayBuffer> {
  const chunks: Uint8Array[] = []
  let length = 0
  const json: Gltf = {
    asset: { version: '2.0', generator: 'OTView tools/export-cabinet.mjs', copyright: 'OurTaiko, GPL-3.0-or-later' },
    extensionsUsed: ['KHR_materials_unlit'],
    scene: 0,
    scenes: [{ nodes: [] }],
    nodes: [],
    meshes: [],
    materials: Object.values(MATERIALS),
    textures: [{ sampler: 0, source: 0 }],
    images: [{ uri: PICTURE }],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }],
    accessors: [],
    bufferViews: [],
    buffers: [],
  }
  const accessor = (data: Float32Array | Uint16Array, size: number, more: Gltf = {}) => {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    json.bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length, target: size === 1 ? 34963 : 34962 })
    const padding = (4 - (bytes.length % 4)) % 4
    chunks.push(bytes, new Uint8Array(padding))
    length += bytes.length + padding
    return json.accessors.push({ bufferView: json.bufferViews.length - 1, componentType: size === 1 ? 5123 : 5126, count: data.length / size, type: size === 1 ? 'SCALAR' : `VEC${size}`, ...more }) - 1
  }
  for (const name of MESHES) {
    const own = pieces.filter((piece) => piece.name === name)
    if (!own.length) throw new Error(`The cabinet has no ${name}.`)
    const geometry = mergeVertices(mergeGeometries(own.map((piece) => piece.geometry)), 1e-5)
    geometry.computeBoundingBox()
    const { position, normal, uv } = geometry.attributes
    if (position.count > 0xffff) throw new Error(`${name} has too many corners.`)
    const array = (attribute: typeof position) => new Float32Array(attribute.array)
    json.meshes.push({
      name,
      primitives: [
        {
          attributes: {
            POSITION: accessor(array(position), 3, { min: geometry.boundingBox?.min.toArray(), max: geometry.boundingBox?.max.toArray() }),
            NORMAL: accessor(array(normal), 3),
            TEXCOORD_0: accessor(array(uv), 2),
          },
          indices: accessor(new Uint16Array(geometry.index?.array ?? []), 1),
          material: Object.keys(MATERIALS).indexOf(name in MATERIALS ? name : 'cabinet'),
        },
      ],
    })
    json.scenes[0].nodes.push(json.nodes.push({ name, mesh: json.meshes.length - 1 }) - 1)
  }
  json.buffers.push({ byteLength: length })
  const bin = new Uint8Array(length)
  let at = 0
  for (const chunk of chunks) {
    bin.set(chunk, at)
    at += chunk.length
  }
  return writeGlb(json, bin)
}
