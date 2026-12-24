#!/usr/bin/env node
// Replaces hands/player.glb with a model converted from an MMD VRM, for the virtual hands
// (src/hands). The player drives the model by bone names and by joint positions and skin
// attribution, never by a bone's own axes (src/hands/person.ts, grip.ts), so what the
// conversion owes the protocol is names, joints where the protocol looks for them, weights
// that name joints, and a rest pose the mesh was modeled in:
//
//   node tools/convert-vrm-model.mjs [vrm] [out]
//
//   vrm  the model to convert (default: the Koishi VRM this was written for)
//   out  where to write the glb (default: hands/player.glb)
//
// What it does:
//   - keeps every joint of the VRM so every vertex weight still names a joint; the ones the
//     protocol names are renamed to its names (the VRM exporter gives MMD's Japanese bones
//     ASCII names: joint_LeftArm and so on),
//   - adds the joints the protocol names but MMD has none of (the four metacarpals of each
//     hand, neck02), where the model's own skin says they belong, and gives the palm's skin
//     to the metacarpals so the grip finds flesh there,
//   - leaves the model's own weights and hierarchy on joints the protocol does not drive (hair,
//     skirt, ribbons follow their original parents), and hangs the elbow helper the sleeves
//     hang from under the forearm, so the sleeves follow the arm,
//   - puts every joint at its source position with no rotation of its own, and writes the
//     inverse bind matrices for that: the rest picture is the VRM's, and a bone's turn is the
//     world's, as src/hands/person.ts wants,
//   - grows the model to the height the old player.glb's head joint stood at and puts it on
//     the floor. The VRM already faces -z with the left hand at -x, as that one did.
//
// The pictures and materials of the VRM are carried over as they are (unlit, as MMD shades
// them). The model's own licence is its author's; see the VRM's folder.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = resolve(process.argv[2] ?? 'C:/Users/m1610/Documents/Miy式 古明地こいしVer1.0/古明地こいしVer1.0.vrm')
const out = resolve(process.argv[3] ?? join(here, 'hands/player.glb'))
const before = existsSync(join(here, 'hands/player-original.glb'))
  ? join(here, 'hands/player-original.glb')
  : join(here, 'hands/player.glb')

// ---- the VRM as glTF ----

const glb = readFileSync(source)
let json = null
let binStart = 0
let off = 12
while (off < glb.length) {
  const length = glb.readUInt32LE(off)
  const type = glb.subarray(off + 4, off + 8).toString('ascii')
  if (type === 'JSON') json = JSON.parse(glb.subarray(off + 8, off + 8 + length).toString('utf8'))
  if (type.startsWith('BIN')) binStart = off + 8
  off += 8 + length + ((4 - (length % 4)) % 4)
}
const bin = glb.subarray(binStart)

const READ = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }
const STRIDE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }
function readAccessor(index) {
  const accessor = json.accessors[index]
  const view = json.bufferViews[accessor.bufferView]
  const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0)
  const Type = READ[accessor.componentType]
  const values = new Type(bin.buffer, bin.byteOffset + start, accessor.count * STRIDE[accessor.type])
  return { accessor, values }
}
const bytesOfView = (index) => {
  const view = json.bufferViews[index]
  return bin.subarray(view.byteOffset ?? 0, (view.byteOffset ?? 0) + view.byteLength)
}

// ---- where every joint is, in the VRM's own metres ----

const parentOf = new Array(json.nodes.length).fill(-1)
json.nodes.forEach((node, i) => node.children?.forEach((child) => (parentOf[child] = i)))
const multiply = (a, b) => {
  const o = new Array(16).fill(0)
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
    let sum = 0
    for (let k = 0; k < 4; k++) sum += a[r * 4 + k] * b[k * 4 + c]
    o[r * 4 + c] = sum
  }
  return o
}
const localMatrix = (node) => {
  const t = node.translation ?? [0, 0, 0]
  const m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  if (node.rotation) {
    const [x, y, z, w] = node.rotation
    const r = [
      1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
      2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
      2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
    ]
    for (let i = 0; i < 9; i++) m[i] = r[i]
  }
  m[3] = t[0]
  m[7] = t[1]
  m[11] = t[2]
  return m
}
const world = new Array(json.nodes.length)
const at = (i) => world[i] ?? (world[i] = parentOf[i] < 0 ? localMatrix(json.nodes[i]) : multiply(at(parentOf[i]), localMatrix(json.nodes[i])))
json.scenes[0].nodes.forEach(at)
const jointAt = (i) => (at(i), [world[i][3], world[i][7], world[i][11]])

let height = -Infinity
let floor = Infinity
for (const mesh of json.meshes) for (const primitive of mesh.primitives) {
  const { accessor } = readAccessor(primitive.attributes.POSITION)
  height = Math.max(height, accessor.max[1])
  floor = Math.min(floor, accessor.min[1])
}

// ---- the height to grow to: the head joint of the glb this replaces ----

const previous = readFileSync(before)
const oldJson = JSON.parse(previous.subarray(20, 20 + previous.readUInt32LE(12)).toString('utf8'))
const oldParents = new Array(oldJson.nodes.length).fill(-1)
oldJson.nodes.forEach((node, i) => node.children?.forEach((child) => (oldParents[child] = i)))
const oldAt = (i) => {
  const t = oldJson.nodes[i].translation ?? [0, 0, 0]
  return oldParents[i] < 0 ? t : oldAt(oldParents[i]).map((v, k) => v + t[k])
}
const scale = oldAt(oldJson.nodes.findIndex((node) => node.name === 'head'))[1] / jointAt(find0(/joint_Head$/))[1]
const lift = -floor * scale
/** The VRM's metres, grown to the old model's stature and standing on the floor. */
const placed = ([x, y, z]) => [x * scale, y * scale + lift, z * scale]
function find0(pattern) {
  const hit = json.nodes.findIndex((node) => pattern.test(node.name ?? ''))
  if (hit < 0) throw new Error(`the model has no ${pattern}`)
  return hit
}

// ---- the names the protocol wants ----

const mapped = new Map() // source node -> protocol name
const put = (pattern, name) => mapped.set(find0(pattern), name)
put(/!Root$/, 'root')
put(/joint_HipMaster$/, 'spine01')
put(/joint_Torso$/, 'spine02')
put(/joint_guru\^bu$/, 'spine03')
put(/joint_Center$/, 'spine04')
put(/joint_Neck$/, 'neck01')
put(/joint_Head$/, 'head')
/** Each finger: the protocol's number, the model's name for it, and the number its joints start at. */
const FINGERS = [[1, 'Thumb', 0], [2, 'Index', 1], [3, 'Middle', 1], [4, 'Ring', 1], [5, 'Pinky', 1]]
for (const side of ['Left', 'Right']) {
  const letter = side === 'Left' ? 'L' : 'R'
  put(new RegExp(`joint_${side}Shoulder$`), `clavicle_${letter}`)
  put(new RegExp(`joint_${side}ShoulderC$`), `shoulder01_${letter}`)
  put(new RegExp(`joint_${side}Arm$`), `upperarm01_${letter}`)
  put(new RegExp(`joint_${side}ArmTwist$`), `upperarm02_${letter}`)
  put(new RegExp(`joint_${side}Elbow$`), `lowerarm01_${letter}`)
  put(new RegExp(`joint_${side}HandTwist$`), `lowerarm02_${letter}`)
  put(new RegExp(`joint_${side}Wrist$`), `wrist_${letter}`)
  for (const [n, finger, base] of FINGERS) for (let joint = 1; joint <= 3; joint++) {
    put(new RegExp(`joint_${side}${finger}${base + joint - 1}$`), `finger${n}-${joint}_${letter}`)
  }
}
/** A finger's last joint, and the joint after it: the bone's tail. */
const tailOf = new Map()
for (const side of ['Left', 'Right']) {
  for (const [n, finger, base] of FINGERS) {
    tailOf.set(find0(new RegExp(`joint_${side}${finger}${base + 2}$`)), find0(new RegExp(`joint_${side}${finger}Tip$`)))
    void n
  }
}

// ---- the joints the model has none of ----

const extra = [] // { name, at, parent }
const knucklesOf = (side) => FINGERS.slice(1).map(([, finger]) => placed(jointAt(find0(new RegExp(`joint_${side}${finger}1$`)))))
for (const side of ['Left', 'Right']) {
  const letter = side === 'Left' ? 'L' : 'R'
  const wrist = find0(new RegExp(`joint_${side}Wrist$`))
  const knuckles = knucklesOf(side)
  for (let n = 1; n <= 4; n++) {
    const from = placed(jointAt(wrist))
    const to = knuckles[n - 1]
    extra.push({ name: `metacarpal${n}_${letter}`, at: from.map((v, k) => v + (to[k] - v) * 0.45), parent: wrist })
  }
}
const neck = find0(/joint_Neck$/)
extra.push({ name: 'neck02', at: placed(jointAt(neck)).map((v, k) => v + (placed(jointAt(find0(/joint_Head$/)))[k] - v) * 0.5), parent: neck })

// ---- the chain the protocol's names sit in ----
// Only the joints that exist in the model are re-parented into it; the neck02 that does not
// takes the head's place, and everything else keeps where the model had it.
const chain = new Map([
  ['root', null], ['spine01', 'root'], ['spine02', 'spine01'], ['spine03', 'spine02'], ['spine04', 'spine03'],
  ['neck01', 'spine04'], ['head', 'neck02'], ['neck02', 'neck01'],
])
for (const side of ['L', 'R']) {
  chain.set(`clavicle_${side}`, 'spine04')
  chain.set(`shoulder01_${side}`, `clavicle_${side}`)
  chain.set(`upperarm01_${side}`, `shoulder01_${side}`)
  chain.set(`upperarm02_${side}`, `upperarm01_${side}`)
  chain.set(`lowerarm01_${side}`, `upperarm02_${side}`)
  chain.set(`lowerarm02_${side}`, `lowerarm01_${side}`)
  chain.set(`wrist_${side}`, `lowerarm02_${side}`)
  for (let n = 1; n <= 5; n++) {
    chain.set(`finger${n}-1_${side}`, n === 1 ? `wrist_${side}` : `metacarpal${n - 1}_${side}`)
    chain.set(`finger${n}-2_${side}`, `finger${n}-1_${side}`)
    chain.set(`finger${n}-3_${side}`, `finger${n}-2_${side}`)
  }
}
const byName = new Map([...mapped].map(([node, name]) => [name, node]))
for (const [index, item] of extra.entries()) byName.set(item.name, json.nodes.length + index)
const parentOfOut = new Array(json.nodes.length + extra.length).fill(-1)
for (const [node, name] of mapped) {
  const parent = chain.get(name)
  parentOfOut[node] = parent == null ? -1 : byName.get(parent) ?? -1
}
for (const [index, item] of extra.entries()) parentOfOut[json.nodes.length + index] = item.parent
// Everything else keeps the model's parent, except the head, which neck02 now carries.
for (let i = 0; i < json.nodes.length; i++) {
  if (parentOfOut[i] === -1 && !mapped.has(i)) parentOfOut[i] = parentOf[i]
}
const headNode = find0(/joint_Head$/)
parentOfOut[headNode] = json.nodes.length + extra.length - 1
// The sleeves hang from the elbow's IK helper, which the model keeps under the upper arm's twist
// chain. Put that helper under the forearm instead: its own skin and all of the sleeve strands
// then leave the elbow with the forearm.
for (const side of ['Left', 'Right']) {
  parentOfOut[find0(new RegExp(`joint_${side}Elbow\\+$`))] = find0(new RegExp(`joint_${side}Elbow$`))
}

// ---- the nodes ----

const nodes = json.nodes.map((node, i) => {
  const name = mapped.get(i) ?? node.name ?? `joint_${i}`
  const parent = parentOfOut[i]
  const from = parent >= 0 && parent < json.nodes.length ? placed(jointAt(parent)) : parent >= 0 ? extra[parent - json.nodes.length].at : [0, 0, 0]
  const point = placed(jointAt(i))
  const result = { name, translation: point.map((v, k) => v - from[k]) }
  let tail = tailOf.get(i)
  if (tail == null && node.children?.length) tail = node.children[0]
  if (tail != null) {
    const end = placed(tail < json.nodes.length ? jointAt(tail) : extra[tail - json.nodes.length].at)
    const offset = end.map((v, k) => v - point[k])
    if (offset.some((v) => v !== 0)) result.extras = { tail: offset }
  }
  return result
})
for (const item of extra) {
  const parent = parentOfOut[json.nodes.length + extra.indexOf(item)]
  const from = parent < json.nodes.length ? placed(jointAt(parent)) : extra[parent - json.nodes.length].at
  nodes.push({ name: item.name, translation: item.at.map((v, k) => v - from[k]), extras: { tail: [0, 0.03, 0] } })
}
const kids = new Map()
for (let i = 0; i < nodes.length; i++) if (parentOfOut[i] >= 0) (kids.get(parentOfOut[i]) ?? kids.set(parentOfOut[i], []).get(parentOfOut[i])).push(i)
nodes.forEach((node, i) => void (node.children = kids.get(i)))

// ---- the pictures and materials, as they are ----

const imageBytes = json.images.map((image) => bytesOfView(image.bufferView))
const gltf = {
  asset: { version: '2.0', generator: 'OTView tools/convert-vrm-model.mjs', ...(json.asset?.copyright && { copyright: json.asset.copyright }) },
  extensionsUsed: (json.extensionsUsed ?? []).filter((name) => name !== 'VRM'),
  scene: 0,
  scenes: [{ nodes: [] }],
  nodes,
  meshes: [],
  skins: [],
  materials: json.materials.map((material) => JSON.parse(JSON.stringify(material))),
  textures: json.textures.map((texture) => ({ ...texture })),
  images: [],
  samplers: (json.samplers ?? []).map((sampler) => ({ ...sampler })),
  accessors: [],
  bufferViews: [],
  buffers: [],
}
const chunks = []
let length = 0
function view(data, target) {
  const bytes = Buffer.from(data.buffer ?? data, data.byteOffset ?? 0, data.byteLength)
  gltf.bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length, ...(target && { target }) })
  const padding = (4 - (bytes.length % 4)) % 4
  chunks.push(bytes, Buffer.alloc(padding))
  length += bytes.length + padding
  return gltf.bufferViews.length - 1
}
const accessorOf = (fields) => gltf.accessors.push(fields) - 1
for (const image of json.images) gltf.images.push({ name: image.name, mimeType: image.mimeType, bufferView: view(imageBytes[gltf.images.length]) })

// ---- the skins: every joint, translated only ----

const extraIndices = extra.map((_, k) => json.nodes.length + k)
for (const skin of json.skins) {
  const joints = [...skin.joints, ...extraIndices]
  const matrices = new Float32Array(joints.length * 16)
  joints.forEach((node, k) => {
    const [x, y, z] = node < json.nodes.length ? placed(jointAt(node)) : extra[node - json.nodes.length].at
    matrices.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -x, -y, -z, 1], k * 16)
  })
  gltf.skins.push({ skeleton: 0, joints, inverseBindMatrices: accessorOf({ bufferView: view(matrices), componentType: 5126, count: joints.length, type: 'MAT4' }) })
}

// ---- the meshes ----

const metaIndex = new Map(extra.map((item, k) => [item.name, json.nodes.length + k]))
for (const mesh of json.meshes) {
  const meshNode = json.nodes.findIndex((node) => node.mesh === json.meshes.indexOf(mesh))
  const skin = json.skins[meshNode >= 0 ? json.nodes[meshNode].skin : 0]
  // JOINTS_0 names a place in this skin's joints, not a node: the two skins list them
  // differently, and the place the metacarpals take is the one the converted skin gave them.
  const placeOf = new Map(gltf.skins[json.skins.indexOf(skin)].joints.map((node, place) => [node, place]))
  const list = { name: mesh.name, primitives: [] }
  const wristOf = { Left: find0(/joint_LeftWrist$/), Right: find0(/joint_RightWrist$/) }
  for (const primitive of mesh.primitives) {
    const position = readAccessor(primitive.attributes.POSITION)
    const grown = new Float32Array(position.values.length)
    for (let i = 0; i < position.values.length; i += 3) {
      const p = placed([position.values[i], position.values[i + 1], position.values[i + 2]])
      grown[i] = p[0]
      grown[i + 1] = p[1]
      grown[i + 2] = p[2]
    }
    const min = [Infinity, Infinity, Infinity]
    const max = [-Infinity, -Infinity, -Infinity]
    for (let i = 0; i < grown.length; i += 3) for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], grown[i + k])
      max[k] = Math.max(max[k], grown[i + k])
    }
    const joints = readAccessor(primitive.attributes.JOINTS_0)
    const weights = readAccessor(primitive.attributes.WEIGHTS_0)
    const jointValues = new (READ[joints.accessor.componentType])(joints.values.length)
    jointValues.set(joints.values)
    // The palm's skin to the metacarpals the grip looks for.
    for (const side of ['Left', 'Right']) {
      const letter = side === 'Left' ? 'L' : 'R'
      const wristNode = wristOf[side]
      const wrist = placed(jointAt(wristNode))
      const palmJoin = new RegExp(`joint_${side}(?:Wrist|HandTwist\\d*)$`)
      const knuckles = knucklesOf(side)
      const palm = knuckles.reduce((sum, k) => sum.map((v, i) => v + k[i] / knuckles.length), [0, 0, 0])
      const along = palm.map((v, i) => v - wrist[i])
      const size = Math.hypot(...along)
      const unit = along.map((v) => v / size)
      for (let i = 0; i < joints.values.length / 4; i++) {
        let most = 0
        for (let k = 1; k < 4; k++) if (weights.values[i * 4 + k] > weights.values[i * 4 + most]) most = k
        const boneName = json.nodes[skin.joints[joints.values[i * 4 + most]]]?.name ?? ''
        if (!palmJoin.test(boneName)) continue
        const v = [grown[i * 3], grown[i * 3 + 1], grown[i * 3 + 2]]
        const d = v.map((p, k) => p - wrist[k])
        const t = d.reduce((s, p, k) => s + p * unit[k], 0)
        const lateral = Math.hypot(...d.map((p, k) => p - unit[k] * t))
        if (!(t > size * 0.15 && t < size * 0.95 && lateral < size * 0.55)) continue
        let nearest = 1
        let least = Infinity
        for (let n = 1; n <= 4; n++) {
          const from = wrist.map((p, k) => p + (knuckles[n - 1][k] - p) * 0.45)
          const gap = Math.hypot(...v.map((p, k) => p - from[k]))
          if (gap < least) {
            least = gap
            nearest = n
          }
        }
        jointValues[i * 4 + most] = placeOf.get(metaIndex.get(`metacarpal${nearest}_${letter}`)) ?? jointValues[i * 4 + most]
      }
    }
    const attributes = {
      POSITION: accessorOf({ bufferView: view(grown, 34962), componentType: 5126, count: position.accessor.count, type: 'VEC3', min, max }),
      JOINTS_0: accessorOf({ bufferView: view(jointValues, 34962), componentType: joints.accessor.componentType, count: joints.accessor.count, type: 'VEC4' }),
    }
    // The weights to bytes of 255, as the old build had them: the top bone carries the rest.
    const weightBytes = new Uint8Array(weights.accessor.count * 4)
    for (let i = 0; i < weights.accessor.count; i++) {
      const sum = Math.max(...[0, 1, 2, 3].map((k) => weights.values[i * 4 + k]), 0)
      const bytes = [0, 1, 2, 3].map((k) => (sum ? Math.round((Math.max(weights.values[i * 4 + k], 0) / sum) * 255) : 0))
      let need = 255 - bytes.reduce((a, b) => a + b, 0)
      for (const k of [0, 1, 2, 3].sort((a, b) => weights.values[i * 4 + b] - weights.values[i * 4 + a])) {
        const give = Math.min(Math.max(need, 0), 255 - bytes[k])
        bytes[k] += give
        need -= give
      }
      weightBytes.set(bytes, i * 4)
    }
    attributes.WEIGHTS_0 = accessorOf({ bufferView: view(weightBytes, 34962), componentType: 5121, count: weights.accessor.count, type: 'VEC4', normalized: true })
    // The normals to bytes of 127: a turn of a bone does not need more of them.
    const normal = readAccessor(primitive.attributes.NORMAL)
    const normalBytes = new Int8Array(normal.accessor.count * 3)
    for (let i = 0; i < normal.accessor.count; i++) {
      const [x, y, z] = [normal.values[i * 3], normal.values[i * 3 + 1], normal.values[i * 3 + 2]]
      const size = Math.hypot(x, y, z) || 1
      normalBytes[i * 3] = Math.max(-127, Math.min(127, Math.round((x / size) * 127)))
      normalBytes[i * 3 + 1] = Math.max(-127, Math.min(127, Math.round((y / size) * 127)))
      normalBytes[i * 3 + 2] = Math.max(-127, Math.min(127, Math.round((z / size) * 127)))
    }
    attributes.NORMAL = accessorOf({ bufferView: view(normalBytes, 34962), componentType: 5120, count: normal.accessor.count, type: 'VEC3', normalized: true })
    if (primitive.attributes.TEXCOORD_0 != null) {
      const attribute = readAccessor(primitive.attributes.TEXCOORD_0)
      attributes.TEXCOORD_0 = accessorOf({
        bufferView: view(attribute.values, 34962),
        componentType: attribute.accessor.componentType,
        count: attribute.accessor.count,
        type: attribute.accessor.type,
        ...(attribute.accessor.normalized && { normalized: true }),
      })
    }
    list.primitives.push({
      ...(primitive.material != null && { material: primitive.material }),
      ...(primitive.mode != null && primitive.mode !== 4 && { mode: primitive.mode }),
      ...(primitive.indices != null && { indices: accessorOf({ bufferView: view(readAccessor(primitive.indices).values, 34963), componentType: json.accessors[primitive.indices].componentType, count: json.accessors[primitive.indices].count, type: json.accessors[primitive.indices].type }) }),
      attributes,
    })
  }
  gltf.meshes.push(list)
}

const container = gltf.nodes.push({ name: 'U_Char', children: [] }) - 1
json.meshes.forEach((mesh, index) => void gltf.nodes[container].children.push(gltf.nodes.push({ name: mesh.name, mesh: index, skin: index }) - 1))
gltf.scenes[0].nodes.push(0, container)
gltf.buffers.push({ byteLength: length })

const text = Buffer.from(JSON.stringify(gltf))
const padded = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)])
const word = (...n) => Buffer.from(new Uint32Array(n).buffer)
writeFileSync(out, Buffer.concat([word(0x46546c67, 2, 28 + padded.length + length, padded.length, 0x4e4f534a), padded, word(length, 0x004e4942), ...chunks]))
console.log(`${out}: ${(readFileSync(out).length / 1024).toFixed(0)} KB, ${nodes.length} joints, scale ${scale.toFixed(4)}, ${gltf.meshes.reduce((s, m) => s + m.primitives.length, 0)} primitives`)
