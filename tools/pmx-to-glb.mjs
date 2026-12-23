#!/usr/bin/env node
// Makes a person for the virtual hands (hands/README.md, 换成别的人物) of an MMD model (PMX 2.0):
//
//   node tools/pmx-to-glb.mjs model.pmx person.glb --copyright "Model (c) its author"
//
//   --copyright TEXT   whose model it is; written in the file, and has to be given
//   --scale N          metres to a unit of the model; 0.08 unless given
//   --away N           how far from the drum they stand, in metres; the player's own unless given
//   --drop A,B         materials to leave out (those that are wholly transparent always are)
//   --blend A,B        materials with soft edges, such as brows and lashes: blended, not cut out
//   --forearm A,B      beginnings of the names, after 左 or 右, of the bones that go with the
//                      forearm: a cuff that the model's physics move, which there are none of here
//   --glow N           how much of its color a material gives off itself; 0.3 unless given, as the
//                      light at the cabinet is dim for a model drawn to be seen without any
//
// Needs ImageMagick (`magick`). Mind the terms of the model: many may not be passed on, and a page
// that shows one hands the file to whoever visits it.
//
// The bones get the names the player knows (`personBones`, src/hands/person.ts) and have no
// rotation at rest. A bone of the model that has no counterpart (hair, skirt) goes with the nearest
// bone above it that has. Expressions, physics, sphere maps and toon shading are left behind.
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { readPmx } from './pmx.mjs'

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    copyright: { type: 'string' },
    scale: { type: 'string', default: '0.08' },
    away: { type: 'string' },
    drop: { type: 'string', default: '' },
    blend: { type: 'string', default: '' },
    forearm: { type: 'string', default: '' },
    glow: { type: 'string', default: '0.3' },
  },
})
const [source, out] = positionals
if (!source || !out || !options.copyright) {
  console.error('usage: node tools/pmx-to-glb.mjs model.pmx person.glb --copyright TEXT [--scale N] [--away N] [--drop A,B] [--blend A,B] [--forearm A,B] [--glow N]')
  process.exit(1)
}
const number = (name) => {
  const value = Number(options[name])
  if (!Number.isFinite(value)) throw new Error(`--${name} has to be a number`)
  return value
}
const names = (name) => options[name].split(',').filter(Boolean)
const scale = number('scale')
const glow = number('glow')
const model = readPmx(source)

// ---- places ----

const lowest = model.vertices.reduce((low, { position }) => Math.min(low, position[1]), Infinity)
/** A place of the model in metres, from the floor. PMX is left-handed, glTF right-handed: x turns over, and both face −z. */
const place = ([x, y, z]) => [-x * scale, (y - lowest) * scale, z * scale]
const between = (a, b, part = 0.5) => a.map((value, axis) => value + (b[axis] - value) * part)
const minus = (a, b) => a.map((value, axis) => value - b[axis])

const boneIndex = new Map(model.bones.map(({ name }, index) => [name, index]))
const missing = new Set()
/** Where a bone of the model is, by the first of the names that it has. */
const at = (...names) => {
  const name = names.find((name) => boneIndex.has(name))
  if (name !== undefined) return place(model.bones[boneIndex.get(name)].position)
  missing.add(names.join(' / '))
  return [0, 0, 0]
}

// ---- the skeleton ----

const bones = []
const bone = (name, parent, position, tail) => bones.push({ name, parent, position, tail })
/** What each bone of the model becomes: bones of the person, and how much of its weight each takes. */
const shares = new Map()
const becomes = (name, ...parts) => {
  if (boneIndex.has(name)) shares.set(boneIndex.get(name), parts.map((part) => (Array.isArray(part) ? part : [part, 1])))
}

bone('root', null, at('下半身'))
bone('spine04', 'root', at('上半身'))
bone('spine03', 'spine04', between(at('上半身'), at('上半身2'), 0.6))
bone('spine02', 'spine03', at('上半身2'))
bone('spine01', 'spine02', between(at('上半身2'), at('首'), 0.3))
bone('neck01', 'spine01', at('首'))
bone('neck02', 'neck01', between(at('首'), at('頭')))
bone('head', 'neck02', at('頭'))
becomes('下半身', 'root')
becomes('上半身', 'spine04')
becomes('上半身2', ['spine02', 0.5], ['spine01', 0.5])
becomes('首', ['neck01', 0.5], ['neck02', 0.5])
becomes('頭', 'head')

/** From the thumb, each with its three bones; the names its tip goes by. */
const fingers = [
  [['親指０', '親指１', '親指２'], ['親指先']],
  [['人指１', '人指２', '人指３'], ['人指先', '人差指先']],
  [['中指１', '中指２', '中指３'], ['中指先']],
  [['薬指１', '薬指２', '薬指３'], ['薬指先']],
  [['小指１', '小指２', '小指３'], ['小指先']],
]
/** Where a finger ends: at the bone of its tip, or where its last bone says. */
const tipOf = (last, tips) => {
  const tip = tips.find((name) => boneIndex.has(name))
  if (tip) return at(tip)
  const { position, end } = model.bones[boneIndex.get(last)] ?? {}
  if (!end) return at(last)
  if (end.offset) return place(position.map((value, axis) => value + end.offset[axis]))
  return end.bone >= 0 ? place(model.bones[end.bone].position) : at(...tips)
}

const cuffs = names('forearm')
for (const [side, mark] of [['左', '_L'], ['右', '_R']]) {
  const upper = ['upperarm01', 'upperarm02'].map((name) => name + mark)
  const lower = ['lowerarm01', 'lowerarm02'].map((name) => name + mark)
  const wrist = 'wrist' + mark
  const elbowAt = at(side + 'ひじ')
  const wristAt = at(side + '手首')
  bone('clavicle' + mark, 'spine01', at(side + '肩'))
  bone(upper[0], 'clavicle' + mark, at(side + '腕'))
  bone(upper[1], upper[0], at(side + '腕捩'))
  bone(lower[0], upper[1], elbowAt)
  bone(lower[1], lower[0], between(elbowAt, wristAt))
  bone(wrist, lower[1], wristAt)

  becomes(side + '肩', 'clavicle' + mark)
  becomes(side + '腕', upper[0])
  // The bones that share out the twist of an arm lie along it: each goes with the half it is on.
  for (const twist of ['腕捩', '腕捩1', '腕捩2', '腕捩3']) becomes(side + twist, upper[1])
  becomes(side + 'ひじ', lower[0])
  becomes(side + '手捩1', lower[0])
  becomes(side + '手捩2', [lower[0], 0.55], [lower[1], 0.45])
  becomes(side + '手捩3', lower[1])
  becomes(side + '手捩', lower[1])
  becomes(side + 'ひじ+', [upper[1], 0.5], [lower[0], 0.5]) // turns half as far as the elbow
  becomes(side + '手首', wrist)
  for (const { name } of model.bones) if (cuffs.some((cuff) => name.startsWith(side + cuff))) becomes(name, lower[0])

  fingers.forEach(([joints, tips], finger) => {
    let parent = wrist
    if (finger) {
      parent = `metacarpal${finger}${mark}`
      bone(parent, wrist, between(wristAt, at(side + joints[0]), 0.3))
    }
    const ends = [...joints.map((joint) => at(side + joint)), tipOf(side + joints[2], tips.map((tip) => side + tip))]
    joints.forEach((joint, nth) => {
      const name = `finger${finger + 1}-${nth + 1}${mark}`
      bone(name, parent, ends[nth], minus(ends[nth + 1], ends[nth]))
      becomes(side + joint, name)
      parent = name
    })
  })
}
if (missing.size) throw new Error(`the model has no bone ${[...missing].join(', ')}`)

const jointOf = new Map(bones.map(({ name }, index) => [name, index]))
const sharesOf = (index) => {
  for (let up = index; up >= 0; up = model.bones[up].parent) if (shares.has(up)) return shares.get(up)
  return [['root', 1]]
}
/** The four bones that move a vertex most, and their weights in 255ths. */
const skinOf = ({ joints, weights }) => {
  const sums = new Map()
  joints.forEach((joint, nth) => {
    if (weights[nth] <= 0) return
    for (const [name, share] of sharesOf(joint)) sums.set(jointOf.get(name), (sums.get(jointOf.get(name)) ?? 0) + weights[nth] * share)
  })
  const most = [...sums].sort((a, b) => b[1] - a[1]).slice(0, 4)
  const total = most.reduce((sum, [, weight]) => sum + weight, 0)
  while (most.length < 4) most.push([0, 0])
  const bytes = most.map(([, weight]) => Math.round((weight / total) * 255))
  bytes[0] += 255 - bytes.reduce((a, b) => a + b)
  return { joints: most.map(([joint]) => joint), weights: bytes }
}

// ---- the file ----

const chunks = []
let length = 0
const gltf = {
  asset: { version: '2.0', generator: 'OTView tools/pmx-to-glb.mjs', copyright: options.copyright },
  scene: 0,
  scenes: [{ nodes: [0], extras: {} }],
  nodes: [],
  meshes: [{ name: 'body', primitives: [] }],
  skins: [],
  materials: [],
  accessors: [],
  bufferViews: [],
  buffers: [],
}
const view = (data, target) => {
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  const padding = Buffer.alloc((4 - (bytes.length % 4)) % 4)
  gltf.bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length, ...(target && { target }) })
  chunks.push(bytes, padding)
  length += bytes.length + padding.length
  return gltf.bufferViews.length - 1
}
const FLOAT = 5126
const BYTE = 5121
const accessor = (data, componentType, type, count, more) => {
  const { target, ...rest } = more ?? {}
  return gltf.accessors.push({ bufferView: view(data, target), componentType, type, count, ...rest }) - 1
}
const VERTICES = { target: 34962 }

bones.forEach(({ name, parent, position, tail }, index) => {
  const above = parent === null ? null : jointOf.get(parent)
  gltf.nodes.push({
    name,
    translation: above === null ? position : minus(position, bones[above].position),
    ...(tail && { extras: { tail } }),
  })
  if (above !== null) (gltf.nodes[above].children ??= []).push(index)
})
const inverse = bones.flatMap(({ position: [x, y, z] }) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -x, -y, -z, 1])
gltf.skins.push({
  skeleton: 0,
  joints: bones.map((_, index) => index),
  inverseBindMatrices: accessor(new Float32Array(inverse), FLOAT, 'MAT4', bones.length),
})
gltf.scenes[0].nodes.push(gltf.nodes.push({ name: 'body', mesh: 0, skin: 0 }) - 1)
if (options.away !== undefined) gltf.scenes[0].extras.away = number('away')
if (boneIndex.has('左目')) gltf.scenes[0].extras.eyes = Number(at('左目')[1].toFixed(3))

const pictures = new Map()
/** A picture of the model as a texture: WebP, at most 1024 a side. */
const textureOf = (index) => {
  if (!pictures.has(index)) {
    const file = join(dirname(source), model.textures[index])
    const data = execFileSync('magick', [file, '-resize', '1024x1024>', '-quality', '88', 'webp:-'], { maxBuffer: 1e8 })
    gltf.extensionsUsed = gltf.extensionsRequired = ['EXT_texture_webp']
    gltf.samplers ??= [{ magFilter: 9729, minFilter: 9987 }]
    const image = (gltf.images ??= []).push({ mimeType: 'image/webp', bufferView: view(data) }) - 1
    pictures.set(index, (gltf.textures ??= []).push({ sampler: 0, extensions: { EXT_texture_webp: { source: image } } }) - 1)
  }
  return { index: pictures.get(index) }
}
const linear = (value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)

const drop = new Set(names('drop'))
const blend = new Set(names('blend'))
for (const name of [...drop, ...blend])
  if (!model.materials.some((material) => material.name === name)) throw new Error(`the model has no material ${name}`)

let start = 0
let triangles = 0
for (const { name, color, doubleSided, texture, count } of model.materials) {
  const first = start
  start += count
  if (color[3] === 0 || drop.has(name)) continue

  // The vertices of this material alone. A mirrored triangle is wound the other way round.
  const own = new Map()
  const indices = []
  for (let corner = first; corner < first + count; corner += 3)
    for (const nth of [0, 2, 1]) {
      const vertex = model.indices[corner + nth]
      if (!own.has(vertex)) own.set(vertex, own.size)
      indices.push(own.get(vertex))
    }
  const vertices = [...own.keys()].map((index) => model.vertices[index])
  const positions = vertices.map(({ position }) => place(position).map(Math.fround))
  const limit = (pick) => [0, 1, 2].map((axis) => positions.reduce((so, position) => pick(so, position[axis]), positions[0][axis]))
  const normals = vertices.flatMap(({ normal: [x, y, z] }) => {
    const size = Math.hypot(x, y, z) || 1
    return [-x / size, y / size, z / size]
  })
  const skins = vertices.map(skinOf)

  // A picture has the material's color in it; without one, the material's own is all there is.
  const map = texture >= 0 ? textureOf(texture) : null
  const tint = map ? [1, 1, 1] : color.slice(0, 3).map(linear)
  const soft = blend.has(name)
  const material = gltf.materials.push({
    name,
    pbrMetallicRoughness: {
      ...(map && { baseColorTexture: map }),
      baseColorFactor: [...tint.map((value) => value * (1 - glow)), 1],
      metallicFactor: 0,
      roughnessFactor: 0.9,
    },
    emissiveFactor: tint.map((value) => value * glow),
    ...(map && { emissiveTexture: map }),
    ...(map && (soft ? { alphaMode: 'BLEND' } : { alphaMode: 'MASK', alphaCutoff: 0.4 })),
    doubleSided,
  })
  const size = vertices.length
  const wide = size > 65535
  gltf.meshes[0].primitives.push({
    material: material - 1,
    indices: accessor(wide ? new Uint32Array(indices) : new Uint16Array(indices), wide ? 5125 : 5123, 'SCALAR', indices.length, { target: 34963 }),
    attributes: {
      POSITION: accessor(new Float32Array(positions.flat()), FLOAT, 'VEC3', size, { ...VERTICES, min: limit(Math.min), max: limit(Math.max) }),
      NORMAL: accessor(new Float32Array(normals), FLOAT, 'VEC3', size, VERTICES),
      TEXCOORD_0: accessor(new Float32Array(vertices.flatMap(({ uv }) => uv)), FLOAT, 'VEC2', size, VERTICES),
      JOINTS_0: accessor(new Uint8Array(skins.flatMap(({ joints }) => joints)), BYTE, 'VEC4', size, VERTICES),
      WEIGHTS_0: accessor(new Uint8Array(skins.flatMap(({ weights }) => weights)), BYTE, 'VEC4', size, { ...VERTICES, normalized: true }),
    },
  })
  triangles += indices.length / 3
}
gltf.buffers.push({ byteLength: length })

const text = Buffer.from(JSON.stringify(gltf))
const json = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, ' ')])
const words = (...values) => Buffer.from(new Uint32Array(values).buffer)
const total = 28 + json.length + length
mkdirSync(dirname(out), { recursive: true })
writeFileSync(out, Buffer.concat([words(0x46546c67, 2, total, json.length, 0x4e4f534a), json, words(length, 0x004e4942), ...chunks]))

console.log(`${out}: ${(total / 1048576).toFixed(2)} MB, ${triangles} triangles, head at ${at('頭')[1].toFixed(2)} m`)
console.log(`materials: ${gltf.materials.map(({ name }) => name).join(', ')}`)
