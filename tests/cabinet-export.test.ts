import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { personBones } from '../src/hands/person'
import { drumData } from '../tools/cabinet/drum-data'
import { drumPoses } from '../tools/cabinet/drum-poses'
import { readGlb, type Gltf } from '../tools/cabinet/glb'
import { packed } from '../tools/cabinet/packing'

const root = join(import.meta.dirname, '..')
const player = readFileSync(join(root, 'hands/player.glb'))

test('the drum data says where everything the game asks for is', async () => {
  const data = (await drumData(player)) as Gltf
  expect(Object.keys(data)).toEqual(['about', 'seats', 'screen', 'drum', 'stick', 'stroke', 'motion', 'person', 'grip'])
  for (const [seat, side] of [['1', -1], ['2', 1]] as const) {
    const { stand, turn, lane, facing, face } = data.seats[seat]
    expect(Math.sign(stand[0])).toBe(side)
    expect(Math.sign(turn)).toBe(side)
    expect(lane).toHaveLength(3)
    expect(face).toHaveLength(16)
    expect(Object.keys(facing)).toEqual(['yaw', 'pitch'])
  }
  expect(JSON.stringify(data)).not.toContain('null')
})

test('the poses to compare with cover every key, both seats and enough times', async () => {
  const poses = (await drumPoses(player)) as Gltf
  expect(new Set(poses.presses.map(({ key }: Gltf) => key))).toEqual(new Set([0, 1, 2, 3]))
  expect(poses.presses.length).toBeGreaterThanOrEqual(60)
  expect(poses.seats.map(({ seat }: Gltf) => seat)).toEqual([1, 2])
  for (const { samples } of poses.seats) {
    expect(samples.length).toBeGreaterThanOrEqual(200)
    for (const { turns, left, right } of samples) {
      expect(turns).toHaveLength(poses.bones.length)
      // The stick is in the hand: on the line between its ends.
      for (const { tip, end, grip } of [left, right]) {
        const apart = (a: number[], b: number[]) => Math.hypot(...a.map((n, k) => n - b[k]))
        expect(apart(tip, grip) + apart(grip, end)).toBeCloseTo(apart(tip, end), 3)
      }
    }
  }
})

test('packed rectangles are inside the square and apart', () => {
  const sizes = Array.from({ length: 40 }, (_, i) => ({ width: 5 + ((i * 7) % 23), height: 4 + ((i * 11) % 19) }))
  const places = packed(sizes, 128) ?? []
  expect(places).toHaveLength(40)
  for (const [i, a] of places.entries()) {
    expect(a).toMatchObject(sizes[i])
    expect(a.x >= 0 && a.y >= 0 && a.x + a.width <= 128 && a.y + a.height <= 128).toBe(true)
    for (const b of places.slice(i + 1)) expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y).toBe(true)
  }
  expect(packed(sizes, 64)).toBeNull()
})

// The models are made in a browser: what `pnpm export:cabinet` last wrote is looked at, if anything.
const made = join(root, 'reference/out/cabinet')
const MODELS = ['cabinet.glb', 'cabinet_far.glb', 'cabinet.png', 'player_low.glb']

describe.skipIf(MODELS.some((name) => !existsSync(join(made, name))))('the exported models', () => {
  // (a Buffer's slice is no copy)
  const read = (name: string) => readGlb(new Uint8Array(readFileSync(join(made, name))))
  const trianglesOf = ({ json }: { json: Gltf }) => json.meshes.reduce((sum: number, { primitives: [{ indices }] }: Gltf) => sum + json.accessors[indices].count / 3, 0)
  const floats = ({ json, bin }: ReturnType<typeof read>, accessor: number, size: number) => {
    const { bufferView, count } = json.accessors[accessor]
    const { byteOffset = 0 } = json.bufferViews[bufferView]
    return new Float32Array(bin.slice(byteOffset, byteOffset + count * size * 4).buffer)
  }
  /** Width and height of a PNG. */
  const sizeOf = (png: Uint8Array) => [16, 20].map((at) => new DataView(png.buffer, png.byteOffset).getUint32(at))

  test.each([
    ['cabinet.glb', 20000],
    ['cabinet_far.glb', 3000],
  ])('%s', (name, most) => {
    const model = read(name)
    const { json } = model
    expect(trianglesOf(model)).toBeLessThanOrEqual(most)
    expect(json.meshes.map((mesh: Gltf) => mesh.name).sort()).toEqual(['body', 'lamps', 'rim_1p', 'rim_2p', 'screen', 'skin_1p', 'skin_2p', 'sticks'])
    expect(json.images).toEqual([{ uri: 'cabinet.png' }])
    expect(json.extensionsRequired).toBeUndefined()
    for (const { name: mesh, primitives } of json.meshes) {
      const uv = floats(model, primitives[0].attributes.TEXCOORD_0, 2)
      expect(uv.every((n) => n >= 0 && n <= 1)).toBe(true)
      // What is played is drawn on the whole of the screen.
      if (mesh === 'screen') for (const axis of [0, 1]) for (const end of [0, 1]) expect(uv.filter((_, i) => i % 2 === axis)).toContain(end)
    }
  })

  test('cabinet.png', () => expect(sizeOf(readFileSync(join(made, 'cabinet.png')))).toEqual([2048, 2048]))

  test('player_low.glb', () => {
    const [low, whole] = [read('player_low.glb'), readGlb(player)]
    expect(trianglesOf(low)).toBeLessThanOrEqual(3000)
    // The same bones in the same places under the same ones.
    const bones = ({ json }: typeof low) => json.nodes.filter(({ mesh }: Gltf) => mesh === undefined)
    expect(bones(low)).toEqual(bones(whole))
    expect(low.json.skins[0].joints).toEqual(whole.json.skins[0].joints)
    expect(bones(low).map(({ name }: Gltf) => name)).toEqual(expect.arrayContaining([...personBones]))
    const [{ mimeType, bufferView }] = low.json.images
    expect(low.json.images).toHaveLength(1)
    expect(mimeType).toBe('image/png')
    expect(low.json.extensionsUsed).toBeUndefined()
    const { byteOffset, byteLength } = low.json.bufferViews[bufferView]
    expect(sizeOf(low.bin.slice(byteOffset, byteOffset + byteLength))).toEqual([512, 512])
    for (const { primitives } of low.json.meshes) {
      const { byteOffset: from, byteLength: length } = low.json.bufferViews[low.json.accessors[primitives[0].attributes.WEIGHTS_0].bufferView]
      const weights = low.bin.slice(from, from + length)
      for (let i = 0; i < length; i += 4) expect(weights[i] + weights[i + 1] + weights[i + 2] + weights[i + 3]).toBe(255)
    }
  })
})
