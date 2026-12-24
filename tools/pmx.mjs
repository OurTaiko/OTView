// Reads a PMX 2.0 file, the model format of MikuMikuDance: as much of it as pmx-to-glb.mjs needs,
// which is the mesh, the materials, the bones, their vertex morphs (for expressions such as a blink),
// and of the physics what hangs and how far it bends.
import { readFileSync } from 'node:fs'

export function readPmx(file) {
  const bytes = readFileSync(file)
  if (bytes.toString('latin1', 0, 4) !== 'PMX ') throw new Error(`${file} is not a PMX file`)
  let at = 4
  const skip = (length) => void (at += length)
  const u8 = () => bytes.readUInt8(at++)
  const u16 = () => bytes.readUInt16LE((at += 2) - 2)
  const i32 = () => bytes.readInt32LE((at += 4) - 4)
  const f32 = () => bytes.readFloatLE((at += 4) - 4)
  const floats = (count) => Array.from({ length: count }, f32)
  const list = (read) => Array.from({ length: i32() }, read)

  const version = f32()
  if (version >= 2.05) throw new Error(`${file} is PMX ${version.toFixed(1)}; only 2.0 can be read`)
  const [encoding, moreUvs, vertexSize, textureSize, materialSize, boneSize, morphSize, bodySize] = Array.from({ length: u8() }, u8)
  const text = () => {
    const length = i32()
    skip(length)
    return bytes.toString(encoding ? 'utf8' : 'utf16le', at - length, at)
  }
  /** A vertex's index is unsigned; the others are signed, -1 for none. */
  const vertex = () => (vertexSize === 1 ? u8() : vertexSize === 2 ? u16() : i32())
  const index = (size) => {
    skip(size)
    return bytes.readIntLE(at - size, size)
  }
  const bone = () => index(boneSize)

  const name = text()
  text()
  text()
  text()

  const vertices = list(() => {
    const position = floats(3)
    const normal = floats(3)
    const uv = floats(2)
    skip(16 * moreUvs)
    const kind = u8()
    let joints, weights
    if (kind === 0) {
      joints = [bone()]
      weights = [1]
    } else if (kind === 1 || kind === 3) {
      joints = [bone(), bone()]
      const first = f32()
      weights = [first, 1 - first]
      if (kind === 3) skip(36) // the centres of a spherical blend, taken as a linear one
    } else {
      joints = [bone(), bone(), bone(), bone()]
      weights = floats(4)
    }
    skip(4)
    return { position, normal, uv, joints, weights }
  })
  const indices = list(vertex)
  const textures = list(() => text().replaceAll('\\', '/'))
  const materials = list(() => {
    const name = text()
    text()
    const color = floats(4)
    skip(28)
    const doubleSided = (u8() & 1) !== 0
    skip(20)
    const texture = index(textureSize)
    index(textureSize) // the sphere map, which glTF has nothing for; nor for the toon ramp
    skip(1)
    if (u8()) skip(1)
    else index(textureSize)
    text()
    return { name, color, doubleSided, texture, count: i32() }
  })
  const bones = list(() => {
    const name = text()
    text()
    const position = floats(3)
    const parent = bone()
    skip(4)
    const flags = u16()
    // Where it ends: at another bone, or so far from its own place.
    const end = flags & 0x1 ? { bone: bone() } : { offset: floats(3) }
    if (flags & 0x300) skip(boneSize + 4)
    if (flags & 0x400) skip(12)
    if (flags & 0x800) skip(24)
    if (flags & 0x2000) skip(4)
    if (flags & 0x20) {
      skip(boneSize + 8)
      for (let links = i32(); links > 0; links--) {
        skip(boneSize)
        if (u8()) skip(24)
      }
    }
    return { name, position, parent, end }
  })
  const morphs = list(() => {
    const name = text()
    text()
    const panel = u8()
    const type = u8()
    const offsets = list(() => {
      if (type === 0) {
        index(morphSize)
        return { weight: f32() }
      }
      if (type === 1) return { vertex: vertex(), offset: floats(3) }
      if (type === 2) {
        index(boneSize)
        const offset = floats(3)
        skip(16)
        return { offset }
      }
      if (type >= 3 && type <= 7) {
        index(vertexSize)
        skip(16)
        return null
      }
      if (type === 8) {
        index(materialSize)
        skip(113)
        return null
      }
      if (type === 9) {
        index(morphSize)
        skip(4)
        return null
      }
      if (type === 10) {
        index(bodySize)
        skip(1 + 24)
        return null
      }
      throw new Error(`${file}: morph ${name} has the unknown type ${type}`)
    })
    return { name, panel, type, offsets }
  })
  // The lists the program shows: passed over.
  list(() => {
    text()
    text()
    skip(1)
    for (let count = i32(); count > 0; count--) skip(u8() ? morphSize : boneSize)
  })
  const bodies = list(() => {
    text()
    text()
    const of = bone()
    skip(3)
    const shape = u8() // a ball, a box or a capsule
    const size = floats(3)
    skip(24 + 20)
    return { bone: of, shape, size, moves: u8() !== 0 }
  })
  const joints = list(() => {
    text()
    text()
    skip(1)
    const between = [index(bodySize), index(bodySize)]
    skip(24 + 24)
    const turns = floats(6)
    skip(24)
    return { between, bend: Math.max(...turns.map(Math.abs)) }
  })
  return { name, vertices, indices, textures, materials, bones, morphs, bodies, joints }
}
