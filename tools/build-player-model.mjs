#!/usr/bin/env node
// Builds hands/player.glb, the person who plays the drum in the virtual hands (src/hands), from
// MakeHuman's own assets, all of them CC0 1.0 (hands/README.md says what is taken):
//
//   node tools/build-player-model.mjs [folder the sources are kept in]
//
// The sources are fetched into that folder (reference/out/makehuman unless given; not in the
// repository) and checked by their SHA-256. Needs unzip and ImageMagick (`magick`).
//
// What it does is what MakeHuman does on export: the base mesh with the shape's targets, the
// clothes fitted to it (.mhclo), the default skeleton placed by the mesh and its weights. Bones
// the player never moves (the face, the toes) are folded into their parents, the skin under the
// clothes is left out (of the mesh and of the picture), and every bone's rest rotation is none:
// in the rest pose a bone's axes are the world's.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const kept = resolve(process.argv[2] ?? join(here, 'reference/out/makehuman'))
const out = join(here, 'hands/player.glb')

const COMMIT = 'a8bc2d54ff0ac92e78ff71431b1023eda42bf482'
const DATA = `https://raw.githubusercontent.com/makehumancommunity/makehuman/${COMMIT}/makehuman/data/`
const PACK = 'https://files.makehumancommunity.org/asset_packs/makehuman_system_assets/makehuman_system_assets_cc0.zip'
const sources = {
  'base.obj': ['8e761e6624b8f54536409135d1636da63b32486a90d4897f84e121d144f6fb4c', '3dobjs/base.obj'],
  'default.mhskel': ['99f179bce0aa850b45d4191a1d0d234c5851f881c057439470ded3bddf729a24', 'rigs/default.mhskel'],
  'default_weights.mhw': ['0f3641d651ae3d00ad6b4ccee43142edb109d3bd909d27d9e4139ef1beed8625', 'rigs/default_weights.mhw'],
  'asian-male-young.target': ['ed2e8c191cb6b87b4a2d97c80486acb2604fa549316c7aa2a738a5d5a14334dc', 'targets/macrodetails/asian-male-young.target'],
  'male-young-averagemuscle-averageweight-idealproportions.target': ['7bbd790604c908417ff8ca11e566e3577508d92a4f397a2ace0f89f4cc3aa373', 'targets/macrodetails/proportions/male-young-averagemuscle-averageweight-idealproportions.target'],
  'pack.zip': ['b542127a8e25547c7c29c19f2d1d2adb9a664c80396ecd694095dbc8028a0107'],
}

async function have(name, url) {
  const file = join(kept, name)
  if (!existsSync(file)) {
    console.log(`fetching ${url}`)
    const response = await fetch(url)
    if (!response.ok) throw new Error(`${response.status} ${url}`)
    writeFileSync(file, Buffer.from(await response.arrayBuffer()))
  }
  const sum = createHash('sha256').update(readFileSync(file)).digest('hex')
  if (sum !== sources[name][0]) throw new Error(`${file} is not the file this was written for (${sum})`)
  return file
}

mkdirSync(join(kept, 'pack'), { recursive: true })
for (const [name, [, path]] of Object.entries(sources)) if (path) await have(name, DATA + path)
await have('pack.zip', PACK)
if (!existsSync(join(kept, 'pack/clothes'))) {
  execFileSync('unzip', ['-q', '-o', join(kept, 'pack.zip'), 'clothes/*', 'hair/*', 'skins/*', 'eyes/*', 'eyebrows/*', '-d', join(kept, 'pack')])
}
const read = (...path) => readFileSync(join(kept, ...path), 'utf8')

// ---- the mesh ----

/** An OBJ's vertices, texture coordinates and faces ([[v, vt], …] by group). */
function readObj(text) {
  const vertices = []
  const uvs = []
  const faces = []
  let group = ''
  for (const line of text.split('\n')) {
    const part = line.trim().split(/\s+/)
    if (part[0] === 'v') vertices.push(part.slice(1, 4).map(Number))
    else if (part[0] === 'vt') uvs.push(part.slice(1, 3).map(Number))
    else if (part[0] === 'g') group = part[1] ?? ''
    else if (part[0] === 'f') faces.push({ group, corners: part.slice(1).map((corner) => corner.split('/').slice(0, 2).map((n) => Number(n) - 1)) })
  }
  return { vertices, uvs, faces }
}

const base = readObj(read('base.obj'))
for (const [target, amount] of [
  ['asian-male-young.target', 1],
  ['male-young-averagemuscle-averageweight-idealproportions.target', 0.5],
]) {
  for (const line of read(target).split('\n')) {
    const part = line.trim().split(/\s+/)
    if (part.length !== 4 || part[0] === '#') continue
    const vertex = base.vertices[Number(part[0])]
    for (let i = 0; i < 3; i++) vertex[i] += Number(part[i + 1]) * amount
  }
}

// ---- the skeleton and its weights ----

const rig = JSON.parse(read('default.mhskel'))
const wanted = /^(root|spine0\d|neck0\d|head|(clavicle|shoulder01|upperarm0\d|lowerarm0\d|wrist|metacarpal\d|finger\d-\d|pelvis|upperleg0\d|lowerleg0\d|foot)\.[LR])$/
const bones = []
{
  // Parents before children.
  const place = (name) => {
    if (bones.includes(name)) return
    const parent = rig.bones[name].parent
    if (parent) place(parent)
    bones.push(name)
  }
  for (const name of Object.keys(rig.bones)) if (wanted.test(name)) place(name)
}
/** The bone a bone's weights go to. */
const boneOf = (name) => {
  if (name.startsWith('breast')) return bones.indexOf('spine02')
  while (!bones.includes(name)) name = rig.bones[name].parent
  return bones.indexOf(name)
}
const jointAt = (name) => {
  const around = rig.joints[name]
  return [0, 1, 2].map((i) => around.reduce((sum, v) => sum + base.vertices[v][i], 0) / around.length)
}
const heads = bones.map((name) => jointAt(rig.bones[name].head))
const tails = bones.map((name) => jointAt(rig.bones[name].tail))
const weights = base.vertices.map(() => new Map())
for (const [name, list] of Object.entries(JSON.parse(read('default_weights.mhw')).weights)) {
  const bone = boneOf(name)
  for (const [vertex, weight] of list) weights[vertex].set(bone, (weights[vertex].get(bone) ?? 0) + weight)
}

// ---- what is worn, fitted to the mesh ----

function readWorn(folder, name) {
  const text = read('pack', folder, `${name}.mhclo`)
  const scale = [1, 1, 1]
  const verts = []
  const hidden = new Set()
  let section = ''
  for (const line of text.split('\n')) {
    const part = line.trim().split(/\s+/)
    if (!part[0] || part[0].startsWith('#')) continue
    const axis = ['x_scale', 'y_scale', 'z_scale'].indexOf(part[0])
    if (axis >= 0) {
      const [a, b, size] = part.slice(1).map(Number)
      scale[axis] = Math.abs(base.vertices[a][axis] - base.vertices[b][axis]) / size
    } else if (part[0] === 'verts') section = 'verts'
    else if (part[0] === 'delete_verts') section = 'hidden'
    else if (/^[a-z]/i.test(part[0])) continue
    else if (section === 'verts') verts.push(part.map(Number))
    else if (section === 'hidden') {
      for (let i = 0; i < part.length; i++) {
        const from = Number(part[i])
        let to = from
        if (part[i + 1] === '-') {
          to = Number(part[i + 2])
          i += 2
        }
        for (let v = from; v <= to; v++) hidden.add(v)
      }
    }
  }
  const mesh = readObj(read('pack', folder, `${name}.obj`))
  if (mesh.vertices.length !== verts.length) throw new Error(`${name}: ${verts.length} fitted of ${mesh.vertices.length}`)
  const worn = verts.map((v) => (v.length === 1 ? { on: [v[0]], by: [1], off: [0, 0, 0] } : { on: v.slice(0, 3), by: v.slice(3, 6), off: v.slice(6, 9) }))
  mesh.vertices = worn.map(({ on, by, off }) => [0, 1, 2].map((i) => on.reduce((sum, v, k) => sum + base.vertices[v][i] * by[k], 0) + off[i] * scale[i]))
  mesh.weights = worn.map(({ on, by }) => {
    const sum = new Map()
    on.forEach((v, k) => {
      for (const [bone, weight] of weights[v]) sum.set(bone, (sum.get(bone) ?? 0) + weight * Math.max(by[k], 0))
    })
    return sum
  })
  return { mesh, hidden }
}

const clothes = readWorn('clothes/male_casualsuit04', 'male_casualsuit04')
const shoes = readWorn('clothes/shoes02', 'shoes02')
const hair = readWorn('hair/short04', 'short04')
const eyes = readWorn('eyes/low-poly', 'low-poly')
const brows = readWorn('eyebrows/eyebrow001', 'eyebrow001')
const covered = new Set([...clothes.hidden, ...shoes.hidden])
// A face goes only when all of it is covered, as MakeHuman has it.
const body = {
  ...base,
  weights,
  whole: base.faces.filter((face) => face.group === 'body'),
  faces: base.faces.filter((face) => face.group === 'body' && face.corners.some(([v]) => !covered.has(v))),
}

// ---- into buffers ----

const ground = Math.min(...shoes.mesh.vertices.map((v) => v[1]))
/** MakeHuman's decimetres, facing +z, to metres on the floor, facing -z. */
const placed = ([x, y, z]) => [-x / 10, (y - ground) / 10, -z / 10]

function buffers(mesh) {
  const normals = mesh.vertices.map(() => [0, 0, 0])
  for (const { corners } of mesh.whole ?? mesh.faces) {
    const [a, b, c, d = c] = corners.map(([v]) => mesh.vertices[v])
    // The cross of a quad's diagonals: its normal, as long as it is large.
    const p = [0, 1, 2].map((i) => c[i] - a[i])
    const q = corners.length > 3 ? [0, 1, 2].map((i) => d[i] - b[i]) : [0, 1, 2].map((i) => c[i] - b[i])
    const n = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]]
    for (const [v] of corners) for (let i = 0; i < 3; i++) normals[v][i] += n[i]
  }
  const index = []
  const corner = new Map()
  const position = []
  const normal = []
  const uv = []
  const joints = []
  const weight = []
  const at = ([v, vt]) => {
    const key = `${v}/${vt}`
    const known = corner.get(key)
    if (known !== undefined) return known
    const i = corner.size
    corner.set(key, i)
    position.push(...placed(mesh.vertices[v]))
    const [x, y, z] = normals[v]
    const size = Math.hypot(x, y, z) || 1
    normal.push((-x / size) * 127, (y / size) * 127, (-z / size) * 127, 0)
    const [s, t] = mesh.uvs[vt] ?? [0, 0]
    uv.push(s, 1 - t)
    const most = [...mesh.weights[v]].filter(([, w]) => w > 0).sort((a, b) => b[1] - a[1]).slice(0, 4)
    const sum = most.reduce((total, [, w]) => total + w, 0)
    if (!sum) throw new Error('a vertex without a bone')
    const bytes = most.map(([, w]) => Math.round((w / sum) * 255))
    bytes[0] += 255 - bytes.reduce((a, b) => a + b, 0)
    for (let k = 0; k < 4; k++) {
      joints.push(most[k]?.[0] ?? 0)
      weight.push(bytes[k] ?? 0)
    }
    return i
  }
  for (const { corners } of mesh.faces) for (let k = 2; k < corners.length; k++) index.push(at(corners[0]), at(corners[k - 1]), at(corners[k]))
  return {
    count: corner.size,
    index: new Uint16Array(index),
    position: new Float32Array(position),
    normal: new Int8Array(normal.map(Math.round)),
    uv: new Float32Array(uv),
    joints: new Uint8Array(joints),
    weights: new Uint8Array(weight),
  }
}

// ---- the pictures ----

const magick = (args, input) => execFileSync('magick', args, { input, maxBuffer: 1 << 30 })
const pixels = (file, size) => ({ size, data: magick([file, '-resize', `${size}x${size}!`, '-depth', '8', 'rgba:-']) })
const webp = ({ size, data }, quality) => magick(['-size', `${size}x${size}`, '-depth', '8', 'rgba:-', '-quality', String(quality), '-define', 'webp:method=6', 'webp:-'], data)

/** Every pixel no triangle uses becomes the mean of those used: nothing unseen is in the file. */
function onlyUsed(picture, mesh, margin = 6) {
  const { size, data } = picture
  const used = new Uint8Array(size * size)
  for (const { corners } of mesh.faces) {
    for (let k = 2; k < corners.length; k++) {
      const [a, b, c] = [corners[0], corners[k - 1], corners[k]].map(([, vt]) => [mesh.uvs[vt][0] * size, (1 - mesh.uvs[vt][1]) * size])
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
      const reach = Math.abs(area) < 1e-9 ? 0 : margin
      const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]) - reach))
      const x1 = Math.min(size - 1, Math.ceil(Math.max(a[0], b[0], c[0]) + reach))
      const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]) - reach))
      const y1 = Math.min(size - 1, Math.ceil(Math.max(a[1], b[1], c[1]) + reach))
      const edge = (p, q, x, y) => (((q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0])) / (Math.hypot(q[0] - p[0], q[1] - p[1]) || 1)) * Math.sign(area)
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (edge(a, b, x + 0.5, y + 0.5) > -reach && edge(b, c, x + 0.5, y + 0.5) > -reach && edge(c, a, x + 0.5, y + 0.5) > -reach) used[y * size + x] = 1
    }
  }
  const mean = [0, 0, 0]
  let count = 0
  for (let i = 0; i < used.length; i++) if (used[i]) for (let k = (count++, 0); k < 3; k++) mean[k] += data[i * 4 + k]
  for (let i = 0; i < used.length; i++) if (!used[i]) for (let k = 0; k < 3; k++) data[i * 4 + k] = mean[k] / count
  return picture
}

/** The suit's blue shirt in charcoal, its print the project's mark; creases and shade kept. */
function dressed(size) {
  const folder = join(kept, 'pack/clothes/male_casualsuit04')
  const picture = pixels(join(folder, 'male_casualsuit04_diffuse.png'), size)
  const shade = pixels(join(folder, 'male_casualsuit04_ao.png'), size).data
  const { data } = picture
  // The print is round, on the front panel (the right one); the cloth beside it covers it.
  const [cx, cy, r] = [0.558, 0.166, 0.062].map((n) => n * size)
  for (let y = Math.floor(cy - r); y <= cy + r; y++) {
    for (let x = Math.floor(cx - r); x <= cx + r; x++) {
      if (Math.hypot(x - cx, y - cy) > r) continue
      const from = ((y + Math.round(2.05 * r)) * size + x) * 4
      data.copy(data, (y * size + x) * 4, from, from + 3)
    }
  }
  const mark = pixels(join(here, 'hands/play.png'), Math.round(size * 0.15))
  for (let y = 0; y < size * 0.4; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4
      const [red, green, blue] = [data[i], data[i + 1], data[i + 2]]
      if (red > blue + 20) continue // the trim stays orange
      const light = (0.3 * red + 0.59 * green + 0.11 * blue) / 88
      data[i] = Math.min(255, 44 * light)
      data[i + 1] = Math.min(255, 45 * light)
      data[i + 2] = Math.min(255, 52 * light)
    }
  }
  // Front and back, the mark's white on an orange square with round corners.
  for (const [centre, top] of [[0.558, 0.1], [0.178, 0.085]]) {
    const [left, up] = [Math.round(centre * size - mark.size / 2), Math.round(top * size)]
    for (let y = 0; y < mark.size; y++) {
      for (let x = 0; x < mark.size; x++) {
        const corner = mark.size * 0.2
        const dx = Math.max(corner - x, x - (mark.size - corner), 0)
        const dy = Math.max(corner - y, y - (mark.size - corner), 0)
        const over = Math.min(Math.max(corner - Math.hypot(dx, dy) + 0.5, 0), 1)
        for (let k = 0; k < 3; k++) {
          const i = ((up + y) * size + left + x) * 4 + k
          data[i] += (mark.data[(y * mark.size + x) * 4 + k] * 0.94 - data[i]) * over
        }
      }
    }
  }
  for (let i = 0; i < data.length; i += 4) for (let k = 0; k < 3; k++) data[i + k] *= 0.35 + 0.65 * (shade[i + k] / 255)
  return picture
}

const pack = join(kept, 'pack')
const pictures = {
  skin: webp(onlyUsed(pixels(join(pack, 'skins/young_asian_male/young_lightskinned_male_diffuse3.png'), 2048), body), 84),
  cloth: webp(onlyUsed(dressed(2048), clothes.mesh, 10), 84),
  clothNormal: webp(onlyUsed(pixels(join(pack, 'clothes/male_casualsuit04/male_casualsuit04_normal.png'), 1024), clothes.mesh), 80),
  shoes: webp(onlyUsed(pixels(join(pack, 'clothes/shoes02/shoes02_diffuse.png'), 512), shoes.mesh), 80),
  hair: webp(pixels(join(pack, 'hair/short04/short04_diffuse.png'), 1024), 80),
  eyes: webp(pixels(join(pack, 'eyes/materials/brown_eye.png'), 256), 80),
  brows: webp(pixels(join(pack, 'eyebrows/eyebrow001/eyebrow001.png'), 256), 80),
}

// ---- the GLB ----

const chunks = []
let length = 0
const gltf = {
  asset: {
    version: '2.0',
    generator: 'OTView tools/build-player-model.mjs',
    copyright: 'CC0 1.0. Made from MakeHuman assets, https://www.makehumancommunity.org',
  },
  extensionsUsed: ['EXT_texture_webp', 'KHR_mesh_quantization'],
  extensionsRequired: ['EXT_texture_webp', 'KHR_mesh_quantization'],
  scene: 0,
  scenes: [{ nodes: [] }],
  nodes: [],
  meshes: [],
  skins: [],
  materials: [],
  textures: [],
  images: [],
  samplers: [{ magFilter: 9729, minFilter: 9987 }],
  accessors: [],
  bufferViews: [],
  buffers: [],
}
function view(data, target, byteStride) {
  const bytes = Buffer.from(data.buffer ?? data, data.byteOffset ?? 0, data.byteLength)
  gltf.bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length, ...(target && { target }), ...(byteStride && { byteStride }) })
  const padding = (4 - (bytes.length % 4)) % 4
  chunks.push(bytes, Buffer.alloc(padding))
  length += bytes.length + padding
  return gltf.bufferViews.length - 1
}
const accessor = (fields) => gltf.accessors.push(fields) - 1

const jointNode = bones.map((name, i) => {
  const parent = bones.indexOf(rig.bones[name].parent)
  const from = parent < 0 ? [0, 0, 0] : placed(heads[parent])
  const at = placed(heads[i])
  // The tail is kept for the ends of the fingers, which have no bone after them.
  return gltf.nodes.push({ name: name.replace('.', '_'), translation: at.map((n, k) => n - from[k]), children: [], extras: { tail: placed(tails[i]).map((n, k) => n - at[k]) } }) - 1
})
bones.forEach((name, i) => {
  const parent = bones.indexOf(rig.bones[name].parent)
  if (parent >= 0) gltf.nodes[jointNode[parent]].children.push(jointNode[i])
})
for (const node of gltf.nodes) if (!node.children.length) delete node.children
const inverse = new Float32Array(bones.flatMap((_, i) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...placed(heads[i]).map((n) => -n), 1]))
gltf.skins.push({ skeleton: jointNode[0], joints: jointNode, inverseBindMatrices: accessor({ bufferView: view(inverse), componentType: 5126, count: bones.length, type: 'MAT4' }) })
gltf.scenes[0].nodes.push(jointNode[0])

const texture = {}
for (const [name, data] of Object.entries(pictures)) {
  gltf.images.push({ name, mimeType: 'image/webp', bufferView: view(data) })
  texture[name] = gltf.textures.push({ sampler: 0, extensions: { EXT_texture_webp: { source: gltf.images.length - 1 } } }) - 1
}
for (const [name, mesh, roughness, more] of [
  ['skin', body, 0.62, {}],
  ['cloth', clothes.mesh, 0.92, { normalTexture: { index: texture.clothNormal } }],
  ['shoes', shoes.mesh, 0.75, {}],
  ['hair', hair.mesh, 0.7, { alphaMode: 'MASK', alphaCutoff: 0.4, doubleSided: true }],
  ['eyes', eyes.mesh, 0.25, {}],
  ['brows', brows.mesh, 0.9, { alphaMode: 'MASK', alphaCutoff: 0.35, doubleSided: true }],
]) {
  gltf.materials.push({ name, pbrMetallicRoughness: { baseColorTexture: { index: texture[name] }, metallicFactor: 0, roughnessFactor: roughness }, ...more })
  const b = buffers(mesh)
  if (b.count > 65535) throw new Error(`${name}: too many vertices`)
  const axis = (i) => b.position.filter((_, k) => k % 3 === i)
  const range = (pick) => [0, 1, 2].map((i) => axis(i).reduce((a, n) => pick(a, n)))
  gltf.meshes.push({
    name,
    primitives: [
      {
        material: gltf.materials.length - 1,
        indices: accessor({ bufferView: view(b.index, 34963), componentType: 5123, count: b.index.length, type: 'SCALAR' }),
        attributes: {
          POSITION: accessor({ bufferView: view(b.position, 34962), componentType: 5126, count: b.count, type: 'VEC3', min: range(Math.min), max: range(Math.max) }),
          NORMAL: accessor({ bufferView: view(b.normal, 34962, 4), componentType: 5120, normalized: true, count: b.count, type: 'VEC3' }),
          TEXCOORD_0: accessor({ bufferView: view(b.uv, 34962), componentType: 5126, count: b.count, type: 'VEC2' }),
          JOINTS_0: accessor({ bufferView: view(b.joints, 34962), componentType: 5121, count: b.count, type: 'VEC4' }),
          WEIGHTS_0: accessor({ bufferView: view(b.weights, 34962), componentType: 5121, normalized: true, count: b.count, type: 'VEC4' }),
        },
      },
    ],
  })
  gltf.scenes[0].nodes.push(gltf.nodes.push({ name: `player-${name}`, mesh: gltf.meshes.length - 1, skin: 0 }) - 1)
  console.log(name.padEnd(6), `${b.count} vertices`, `${b.index.length / 3} triangles`)
}
gltf.buffers.push({ byteLength: length })
const json = Buffer.from(JSON.stringify(gltf))
const padded = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)])
const word = (...n) => Buffer.from(new Uint32Array(n).buffer)
writeFileSync(out, Buffer.concat([word(0x46546c67, 2, 28 + padded.length + length, padded.length, 0x4e4f534a), padded, word(length, 0x004e4942), ...chunks]))
const top = Math.max(...hair.mesh.vertices.map((v) => v[1]))
for (const [name, data] of Object.entries(pictures)) console.log(`  ${name}: ${(data.length / 1024).toFixed(0)} KB`)
console.log(`${out}: ${(statSync(out).size / 1024).toFixed(0)} KB, ${((top - ground) / 10).toFixed(2)} m tall, ${bones.length} bones`)
for (const name of ['shoulder01.L', 'upperarm01.L', 'lowerarm01.L', 'wrist.L', 'finger3-1.L']) console.log(name, placed(heads[bones.indexOf(name)]).map((n) => n.toFixed(3)).join(' '))
