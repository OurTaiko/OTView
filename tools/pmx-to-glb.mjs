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
//   --hang A:N,B       beginnings of the names, after 左 or 右, of the bones of cloth that hangs and
//                      swings, and how many degrees each bends from the one before; without a
//                      number, as far as the model's own physics let it
//   --glow N           how much of its color a material gives off itself; 0.3 unless given, as the
//                      light at the cabinet is dim for a model drawn to be seen without any
//
// Needs ImageMagick (`magick`). Mind the terms of the model: many may not be passed on, and a page
// that shows one hands the file to whoever visits it.
//
// The bones get the names the player knows (`personBones`, src/hands/person.ts) and have no
// rotation at rest. The eyes, the hair and the morph that shuts the eyes are kept for the player to
// move (src/hands/face.ts, hair.ts), and so are the bones of a wide sleeve that has its own. The legs
// are kept too, which the player leaves standing: they are for where a person walks. A bone of the
// model that has no counterpart goes with the nearest bone above it that has, unless it is said to
// hang; what is on the hips so (a skirt, a cord down to a shin) goes with the legs as well, each place
// of it as the body under it does, so that a leg that swings takes the cloth about it along. Other
// expressions, the rest of the physics, sphere maps and toon shading are left behind.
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
    hang: { type: 'string', default: '' },
    glow: { type: 'string', default: '0.3' },
  },
})
const [source, out] = positionals
if (!source || !out || !options.copyright) {
  console.error('usage: node tools/pmx-to-glb.mjs model.pmx person.glb --copyright TEXT [--scale N] [--away N] [--drop A,B] [--blend A,B] [--forearm A,B] [--hang A:N,B] [--glow N]')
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
// The eyes turn by themselves, and what shines in them goes with them.
for (const [side, mark] of [['左', '_L'], ['右', '_R']]) {
  if (!boneIndex.has(side + '目')) continue
  bone('eye' + mark, 'head', at(side + '目'))
  for (const name of ['目', 'ハイライト', '目ハイライト', '目ハイライト先']) becomes(side + name, 'eye' + mark)
}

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
  // A wide sleeve is on a second arm: it goes along the arm, but does not turn about it as the arm does.
  const sleeve = ['腕+', 'ひじ+'].every((name) => boneIndex.has(side + name)) ? ['sleeve01', 'sleeve02'].map((name) => name + mark) : null
  if (sleeve) {
    bone(sleeve[0], 'clavicle' + mark, at(side + '腕'))
    bone(sleeve[1], sleeve[0], elbowAt)
    becomes(side + '腕+', sleeve[0])
    becomes(side + 'ひじ+', sleeve[1])
  } else becomes(side + 'ひじ+', lower[0]) // a cuff, that swings with the forearm
  becomes(side + 'ひじ', lower[0])
  becomes(side + '手捩1', lower[0])
  becomes(side + '手捩2', [lower[0], 0.55], [lower[1], 0.45])
  becomes(side + '手捩3', lower[1])
  becomes(side + '手捩', lower[1])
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
// The legs, of a model that has both whole. The bones that carry the skin where a model has two of
// each (足D and the like) are in the same places.
const LEG = ['足', 'ひざ', '足首']
const sides = [['左', '_L'], ['右', '_R']]
const legs = sides.every(([side]) => LEG.every((name) => boneIndex.has(side + name)))
  ? sides.map(([side, mark]) => {
      const made = ['upperleg01', 'lowerleg01', 'foot'].map((name) => name + mark)
      const joints = LEG.map((name) => at(side + name))
      made.forEach((name, nth) => {
        bone(name, nth ? made[nth - 1] : 'root', joints[nth])
        for (const skin of ['', 'D']) becomes(side + LEG[nth] + skin, name)
      })
      return { names: made, joints }
    })
  : []

// Cloth that hangs keeps its bones, under the bone that the one they hang from has become.
const hanging = []
const sharesOf = (index) => {
  for (let up = index; up >= 0; up = model.bones[up].parent) if (shares.has(up)) return shares.get(up)
  return [['root', 1]]
}
const mostOf = (index) => sharesOf(index).reduce((most, share) => (share[1] > most[1] ? share : most))[0]
/** What hangs from an arm that has a wide sleeve is a part of the sleeve, and is turned with it. */
const onSleeve = (name) => {
  const [, part, mark] = /^(upper|lower)arm\d\d(_[LR])$/.exec(name) ?? []
  const sleeve = `sleeve0${part === 'upper' ? 1 : 2}${mark}`
  return bones.some((bone) => bone.name === sleeve) ? sleeve : name
}
const cloths = names('hang').map((cloth) => cloth.split(':'))
const bodyOf = new Map(model.bodies.flatMap((body, index) => (body.moves ? [[body.bone, index]] : [])))
model.bones.forEach(({ name, parent, position }, index) => {
  const cloth = cloths.find(([start]) => ['左', '右', ''].some((side) => name.startsWith(side + start)))
  const body = bodyOf.get(index)
  if (!cloth || body === undefined) return
  const under = onSleeve(mostOf(parent))
  // Two bones in one place are one.
  if (hanging.some((other) => other.name === under) && Math.hypot(...minus(place(position), place(model.bones[parent].position))) < 1e-4) return becomes(name, under)
  const { shape, size } = model.bodies[body]
  const held = model.joints.find(({ between }) => between[1] === body && model.bodies[between[0]]?.bone === parent)
  bone(name, under, place(position))
  becomes(name, name)
  hanging.push({ name, index: body, thick: (shape === 1 ? Math.min(...size) : size[0]) * scale, bend: cloth[1] === undefined ? (held?.bend ?? 0) : (Number(cloth[1]) * Math.PI) / 180 })
})

// Hair keeps its bones, which the player stirs, but for what has been said to hang.
const isHair = (index) => index >= 0 && /髪|ヘア|hair/i.test(model.bones[index].name)
const keepHair = (index) => {
  if (shares.has(index)) return
  const { name, parent, position } = model.bones[index]
  if (isHair(parent)) keepHair(parent)
  bone(`hair_${name}`, mostOf(parent), place(position))
  shares.set(index, [[`hair_${name}`, 1]])
}
model.bones.forEach((_, index) => isHair(index) && keepHair(index))
if (missing.size) throw new Error(`the model has no bone ${[...missing].join(', ')}`)

// ---- what is about the legs ----

const smooth = (from, to, value) => {
  const part = Math.min(1, Math.max(0, (value - from) / (to - from)))
  return part * part * (3 - 2 * part)
}
/** A thigh's length, by which the reaches below are told: the same for a child as for a grown-up. */
const thigh = legs.length ? legs.reduce((sum, { joints: [hip, knee] }) => sum + Math.hypot(...minus(knee, hip)), 0) / legs.length : 0
/** What is so near the body goes wholly as the body under it does; so far from it, with the hips alone. */
const NEAR = 0.35 * thigh
const FAR = 1.2 * thigh
/** The body under a place is all of it that is within about this of the nearest. */
const UNDER = 0.15 * thigh
/** A cord that is tied to a shin is the hips' for so much of its length, and from there on more and more the shin's. */
const TIED_FROM = 0.4

/** Whether a bone is on the hips without being a bone of the person: of a skirt, a cord. */
const isLoose = (index) => {
  if (!legs.length || shares.has(index)) return false
  for (let up = model.bones[index].parent; up >= 0; up = model.bones[up].parent) if (shares.has(up)) return model.bones[up].name === '下半身'
  return false
}
let loose = model.bones.map((_, index) => isLoose(index))
// A row of such bones that ends at a shin is a cord tied to it: where it is near a leg on its way does
// not matter, it is drawn out between its two ends.
model.bones.forEach((_, tip) => {
  if (!loose[tip] || model.bones.some(({ parent }, index) => parent === tip && loose[index])) return
  const end = place(model.bones[tip].position)
  const tied = legs.find(({ joints: [, knee, ankle] }) => {
    const way = minus(ankle, knee)
    const part = minus(end, knee).reduce((sum, value, axis) => sum + value * way[axis], 0) / way.reduce((sum, value) => sum + value * value, 0)
    return part > 0 && Math.hypot(...minus(end, between(knee, ankle, Math.min(1, part)))) < NEAR
  })
  if (!tied) return
  const row = []
  for (let up = tip; up >= 0 && loose[up]; up = model.bones[up].parent) row.unshift(up)
  const places = row.map((index) => place(model.bones[index].position))
  const lengths = places.map((at, nth) => (nth ? Math.hypot(...minus(at, places[nth - 1])) : 0))
  const whole = lengths.reduce((sum, length) => sum + length, 0)
  let so = 0
  row.forEach((index, nth) => {
    so += lengths[nth]
    const share = smooth(TIED_FROM, 1, so / whole)
    shares.set(index, [['root', 1 - share], [tied.names[1], share]].filter(([, part]) => part > 0))
  })
})
// What is left loose; a bone on a cord that is tied goes with the cord.
loose = model.bones.map((_, index) => isLoose(index))

/**
 * The skin of the hips and the legs, which a skirt lies about: where each bit of it is, and how much
 * of it goes with the hips, the left leg and the right. A shin and a foot count as their thigh: a
 * skirt that goes down past the knees stays with the thighs.
 */
const lowerBody = (() => {
  if (!loose.some(Boolean)) return []
  const side = new Map(legs.flatMap(({ names }, nth) => names.map((name) => [name, nth + 1])))
  const lower = new Set(['下半身', ...sides.flatMap(([mark]) => LEG.flatMap((name) => [mark + name, mark + name + 'D']))].flatMap((name) => (boneIndex.has(name) ? [boneIndex.get(name)] : [])))
  const under = (index) => {
    for (let up = index; up >= 0; up = model.bones[up].parent) if (shares.has(up)) return lower.has(up)
    return false
  }
  return model.vertices.flatMap(({ position, joints, weights }) => {
    const parts = [0, 0, 0]
    joints.forEach((joint, nth) => {
      if (weights[nth] > 0 && !loose[joint] && under(joint)) for (const [name, share] of sharesOf(joint)) if (name === 'root' || side.has(name)) parts[side.get(name) ?? 0] += weights[nth] * share
    })
    return parts[0] + parts[1] + parts[2] > 0.5 ? [{ at: place(position), parts }] : []
  })
})()
/**
 * The bones that what is loose at a place goes with: those of the body under it, as that does, and
 * the further from the body the more with the hips alone. So a leg takes the cloth that lies on it
 * along, and none is drawn into the hips that do not move; a wide hem swings less than the legs do.
 * Nothing is torn, as places close together get nearly the same.
 */
const aboutLegs = ([x, y, z]) => {
  const away = lowerBody.map(({ at }) => Math.hypot(at[0] - x, at[1] - y, at[2] - z))
  const nearest = away.reduce((least, value) => Math.min(least, value), Infinity)
  const parts = [0, 0, 0]
  away.forEach((value, nth) => {
    const counts = Math.exp(-(((value - nearest) / UNDER) ** 2))
    if (counts >= 1e-4) lowerBody[nth].parts.forEach((part, which) => (parts[which] += part * counts))
  })
  const whole = parts[0] + parts[1] + parts[2]
  const follows = whole > 0 ? 1 - smooth(NEAR, FAR, nearest) : 0
  return [['root', 1 - follows + (follows * parts[0]) / (whole || 1)], ...legs.map(({ names }, nth) => [names[0], (follows * parts[nth + 1]) / (whole || 1)])].filter(([, share]) => share > 0)
}
/** A vertex is asked about once for each of its bones. */
const aboutOf = new Map()
const about = (vertex) => {
  if (!aboutOf.has(vertex)) aboutOf.set(vertex, aboutLegs(place(vertex.position)))
  return aboutOf.get(vertex)
}

const jointOf = new Map(bones.map(({ name }, index) => [name, index]))
/** The four bones that move a vertex most, and their weights in 255ths. */
const skinOf = (vertex) => {
  const { joints, weights } = vertex
  const sums = new Map()
  joints.forEach((joint, nth) => {
    if (weights[nth] <= 0) return
    for (const [name, share] of loose[joint] ? about(vertex) : sharesOf(joint))
      sums.set(jointOf.get(name), (sums.get(jointOf.get(name)) ?? 0) + weights[nth] * share)
  })
  const most = [...sums].sort((a, b) => b[1] - a[1]).slice(0, 4)
  const total = most.reduce((sum, [, weight]) => sum + weight, 0)
  while (most.length < 4) most.push([0, 0])
  const bytes = most.map(([, weight]) => Math.round((weight / total) * 255))
  bytes[0] += 255 - bytes.reduce((a, b) => a + b)
  return { joints: most.map(([joint]) => joint), weights: bytes }
}

// ---- the file ----

const drop = new Set(names('drop'))
const blend = new Set(names('blend'))
for (const name of [...drop, ...blend])
  if (!model.materials.some((material) => material.name === name)) throw new Error(`the model has no material ${name}`)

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
/** With hair and cloth there may be more bones than a byte can name. */
const many = bones.length > 256
const Joints = many ? Uint16Array : Uint8Array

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

if (hanging.length) {
  const ofBody = new Map(hanging.map(({ name, index }) => [index, name]))
  const parents = new Map(bones.map(({ name, parent }) => [name, parent]))
  const round = (value) => Number(value.toFixed(4))
  gltf.scenes[0].extras.hanging = {
    bones: hanging.map(({ name, thick, bend }) => ({ name, thick: round(thick), bend: round(bend) })),
    // What is sewn together side by side, which their being each other's parent does not say.
    seams: model.joints
      .map(({ between }) => between.map((index) => ofBody.get(index)))
      .filter(([a, b]) => a && b && a !== b && parents.get(a) !== b && parents.get(b) !== a),
    body: bodyShape(),
  }
}

/**
 * The trunk and the skirt, which what hangs lies on: how far they reach from an upright line, at so
 * many heights and in so many directions (from +x towards +z), in the root's own space.
 */
function bodyShape() {
  // The legs stand still where cloth is worked out, and are a part of what it lies on.
  const trunk = new Set(['root', 'spine04', 'spine03', 'spine02', 'spine01', ...legs.flatMap(({ names }) => names)])
  const ROWS = 40
  const AROUND = 48
  const own = model.vertices.map((vertex) => {
    const sums = vertex.joints.map((joint, nth) => (trunk.has(mostOf(joint)) ? vertex.weights[nth] : 0))
    return sums.reduce((a, b) => a + b) > 0.5
  })
  const points = []
  let first = 0
  for (const { color, count, name } of model.materials) {
    if (color[3] > 0 && !drop.has(name))
      for (let corner = first; corner < first + count; corner += 3) {
        const corners = [0, 1, 2].map((nth) => model.indices[corner + nth])
        if (!corners.every((vertex) => own[vertex])) continue
        const [a, b, c] = corners.map((vertex) => place(model.vertices[vertex].position))
        // Close enough together that no cell a triangle crosses is missed.
        for (let u = 0; u <= 8; u++) for (let v = 0; v <= 8 - u; v++) points.push(a.map((value, axis) => value + ((b[axis] - value) * u + (c[axis] - value) * v) / 8))
      }
    first += count
  }
  const root = at('下半身')
  const heights = points.map(([, y]) => y)
  const bottom = heights.reduce((a, b) => Math.min(a, b))
  const top = heights.reduce((a, b) => Math.max(a, b))
  const reach = new Array(ROWS * AROUND).fill(0)
  for (const [x, y, z] of points) {
    const row = Math.min(ROWS - 1, Math.floor(((y - bottom) / (top - bottom)) * ROWS))
    const turn = Math.atan2(z - root[2], x - root[0]) / (2 * Math.PI)
    const cell = row * AROUND + (Math.floor((turn + 1) * AROUND) % AROUND)
    reach[cell] = Math.max(reach[cell], Math.hypot(x - root[0], z - root[2]))
  }
  return { bottom: Number((bottom - root[1]).toFixed(4)), top: Number((top - root[1]).toFixed(4)), around: AROUND, reach: reach.map((value) => Number(value.toFixed(3))) }
}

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

/** How the vertices move that shut both eyes, by what models call it (a wink is of one). */
const shut = ['まばたき', '目閉じ', '目を閉じる', 'blink'].map((name) => model.morphs.find((morph) => morph.offsets && morph.name === name)).find(Boolean)
const lids = shut && new Map(shut.offsets.map(({ vertex, offset: [x, y, z] }) => [vertex, [-x * scale, y * scale, z * scale]]))
if (lids) gltf.meshes[0].extras = { targetNames: ['blink'] }
/** The least and the most of some places, along each axis. */
const limit = (places, pick) => [0, 1, 2].map((axis) => places.reduce((so, place) => pick(so, place[axis]), places[0][axis]))
/** The morph of one material's vertices; where it moves none, it takes up no room. */
const lidsOf = (sources) => {
  const moves = sources.map((index) => (lids.get(index) ?? [0, 0, 0]).map(Math.fround))
  const limits = { min: limit(moves, Math.min), max: limit(moves, Math.max) }
  if (moves.some((move) => move.some(Boolean))) return accessor(new Float32Array(moves.flat()), FLOAT, 'VEC3', moves.length, { ...VERTICES, ...limits })
  return gltf.accessors.push({ componentType: FLOAT, type: 'VEC3', count: moves.length, ...limits }) - 1
}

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
  const sources = [...own.keys()]
  const vertices = sources.map((index) => model.vertices[index])
  const positions = vertices.map(({ position }) => place(position).map(Math.fround))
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
      POSITION: accessor(new Float32Array(positions.flat()), FLOAT, 'VEC3', size, { ...VERTICES, min: limit(positions, Math.min), max: limit(positions, Math.max) }),
      NORMAL: accessor(new Float32Array(normals), FLOAT, 'VEC3', size, VERTICES),
      TEXCOORD_0: accessor(new Float32Array(vertices.flatMap(({ uv }) => uv)), FLOAT, 'VEC2', size, VERTICES),
      JOINTS_0: accessor(new Joints(skins.flatMap(({ joints }) => joints)), many ? 5123 : BYTE, 'VEC4', size, VERTICES),
      WEIGHTS_0: accessor(new Uint8Array(skins.flatMap(({ weights }) => weights)), BYTE, 'VEC4', size, { ...VERTICES, normalized: true }),
    },
    ...(lids && { targets: [{ POSITION: lidsOf(sources) }] }),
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
