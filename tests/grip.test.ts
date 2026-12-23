// How the person holds the sticks (src/hands/grip.ts, person.ts), measured on the model itself:
// the skin as its bones move it, against the wood.

import { readFileSync } from 'node:fs'
import { type Bone, Group, SkinnedMesh, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { beforeAll, describe, expect, it } from 'vitest'
import { GRIP, STICK_LENGTH, STICK_RADIUS, drums } from '../src/hands/drum'
import { type Strokes, strokesOf } from '../src/hands/motion'
import { Person } from '../src/hands/person'

/** The model without its pictures, which only a browser can read. */
async function model(): Promise<Group> {
  const file = readFileSync(new URL('../hands/player.glb', import.meta.url))
  const length = file.readUInt32LE(12)
  const json = JSON.parse(file.toString('utf8', 20, 20 + length)) as Record<string, unknown> & { materials: object[] }
  delete json.images
  delete json.textures
  json.materials = json.materials.map(() => ({}))
  const text = Buffer.from(JSON.stringify(json))
  const padded = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, ' ')])
  const rest = file.subarray(20 + length)
  const head = Buffer.alloc(20)
  file.copy(head, 0, 0, 20)
  head.writeUInt32LE(20 + padded.length + rest.length, 8)
  head.writeUInt32LE(padded.length, 12)
  const whole = new Uint8Array(Buffer.concat([head, padded, rest]))
  return (await new GLTFLoader().parseAsync(whole.buffer, '')).scene
}

type Measured = { gaps: Map<string, number>; back: number; aside: number }

/** From each hand bone's skin to the stick (mm), and how the hand is bent from the forearm (degrees). */
function measure(person: Person, hand: number): Measured {
  const letter = hand ? 'R' : 'L'
  const stick = person.view.children[1 + hand]
  person.view.updateMatrixWorld(true)
  const inStick = stick.matrixWorld.clone().invert()
  const gaps = new Map<string, number>()
  const bones = new Map<string, Bone>()
  const point = new Vector3()
  person.view.traverse((part) => {
    if ((part as Bone).isBone) bones.set(part.name, part as Bone)
    if (!(part instanceof SkinnedMesh)) return
    const { skinIndex, skinWeight } = part.geometry.attributes
    for (let i = 0; i < skinIndex.count; i++) {
      let most = 0
      for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, most)) most = k
      const { name } = part.skeleton.bones[skinIndex.getComponent(i, most)]
      if (!name.endsWith(`_${letter}`) || !/^(finger|metacarpal|wrist)/.test(name)) continue
      part.getVertexPosition(i, point).applyMatrix4(part.matrixWorld).applyMatrix4(inStick)
      if (Math.abs(point.y) > STICK_LENGTH / 3) continue
      gaps.set(name, Math.min(gaps.get(name) ?? Infinity, (Math.hypot(point.x, point.z) - STICK_RADIUS) * 1000))
    }
  })
  const at = (name: string) => (bones.get(`${name}_${letter}`) as Bone).getWorldPosition(new Vector3())
  const wrist = at('wrist')
  const fore = wrist.clone().sub(at('lowerarm01')).normalize()
  const ahead = at('finger3-1').add(at('finger4-1')).multiplyScalar(0.5).sub(wrist).normalize()
  const across = at('finger2-1').sub(at('finger5-1'))
  across.addScaledVector(ahead, -across.dot(ahead)).normalize()
  const palm = ahead.clone().cross(across).multiplyScalar(hand ? -1 : 1)
  const degrees = (sine: number) => (Math.asin(sine) * 180) / Math.PI
  return { gaps, back: degrees(fore.dot(palm)), aside: degrees(fore.dot(across)) }
}

/** The ball of a finger, in the stick's own axes: y is along it. */
function ball(person: Person, hand: number, finger: number): Vector3 {
  const last = person.view.getObjectByName(`finger${finger}-3_${hand ? 'R' : 'L'}`) as Bone
  const end = new Vector3(...(last.userData.tail as [number, number, number]))
  return person.view.children[1 + hand].worldToLocal(last.localToWorld(end.multiplyScalar(0.5)))
}

describe.each([1, 2] as const)('the grip at seat %i', (seat) => {
  const drum = drums[seat]
  let person: Person
  // Don and ka of both hands: struck, on the way, raised.
  const strokes = strokesOf([1, 0, 1, 2, 3, 2].map((key, i) => ({ time: 1 + i * 0.5, key })))
  const times = [1, 1.2, 1.4, 1.5, 1.7, 1.9, 2, 2.4, 2.5, 2.7, 2.9, 3, 3.3, 3.5]

  beforeAll(async () => {
    person = new Person(await model(), drum)
  })

  it('has every finger on the stick and none of them in it', () => {
    for (const time of times) {
      person.pose(strokes, time)
      for (const hand of [0, 1]) {
        const { gaps } = measure(person, hand)
        const letter = hand ? 'R' : 'L'
        for (const finger of [1, 2, 3, 4, 5]) {
          const outer = Math.min(...[2, 3].map((joint) => gaps.get(`finger${finger}-${joint}_${letter}`) ?? Infinity))
          expect(outer, `finger ${finger}${letter} at ${time}`).toBeLessThan(1)
        }
        // Flesh gives under the wood, most in the crease of a bent joint.
        for (const [name, gap] of gaps) expect(gap, `${name} at ${time}`).toBeGreaterThan(-5)
      }
    }
  })

  it('pinches the stick between thumb and forefinger', () => {
    for (const time of times) {
      person.pose(strokes, time)
      person.view.updateMatrixWorld(true)
      for (const hand of [0, 1]) {
        const [thumb, forefinger] = [1, 2].map((finger) => ball(person, hand, finger))
        expect(Math.abs(thumb.y - forefinger.y), `along at ${time}`).toBeLessThan(0.025)
        // Across the wood from each other, not both on one side of it.
        const facing = thumb.setY(0).angleTo(forefinger.setY(0))
        expect(facing, `hand ${hand} at ${time}`).toBeGreaterThan((130 * Math.PI) / 180)
      }
    }
  })

  it('has the stick in the palm as it strikes', () => {
    for (const [hand, time] of [[0, 1], [0, 1.5], [1, 2.5], [1, 3]]) {
      person.pose(strokes, time)
      const { gaps } = measure(person, hand)
      const palm = [...gaps].filter(([name]) => name.startsWith('metacarpal')).map(([, gap]) => gap)
      expect(Math.min(...palm)).toBeLessThan(1)
    }
  })

  // Every kind of roll, hand after hand, eight swings of each.
  const rolled = strokesOf(
    [[2, 2], [3, 2], [2, 3], [3, 3]].flatMap((keys, kind) =>
      Array.from({ length: 16 }, (_, i) => ({ time: 9 + kind * 0.8 + (i >> 1) * 0.1 + (i % 2) * 0.045, key: (i >> 1) % 2 ? keys[i % 2] : 3 - keys[i % 2] })),
    ),
  )

  it('keeps the upper arm still in a stream, and the stick off the drum between its hits', () => {
    const stream = strokesOf(Array.from({ length: 32 }, (_, i) => ({ time: 1 + i * 0.1, key: i % 2 ? 1 : 2 })))
    const slow = strokesOf(Array.from({ length: 8 }, (_, i) => ({ time: 1 + i * 0.4, key: i % 2 ? 1 : 2 })))
    const inFace = drum.face.clone().invert()
    /** How far the upper arm swings (degrees) and the tip rises (metres). */
    const swing = (hands: Strokes) => {
      const [arm, tips]: [Vector3[], number[]] = [[], []]
      for (let time = 2; time < 3.4; time += 0.01) {
        person.pose(hands, time)
        person.view.updateMatrixWorld(true)
        const at = (name: string) => (person.view.getObjectByName(name) as Bone).getWorldPosition(new Vector3())
        arm.push(at('lowerarm01_R').sub(at('upperarm01_R')))
        tips.push(person.view.children[2].localToWorld(new Vector3(0, GRIP, 0)).applyMatrix4(inFace).z)
      }
      return { arm: (Math.max(...arm.map((a) => a.angleTo(arm[0]))) * 180) / Math.PI, tips }
    }
    const [fast, calm] = [swing(stream), swing(slow)]
    expect(fast.arm).toBeLessThan(4)
    expect(calm.arm).toBeGreaterThan(8)
    expect(Math.min(...fast.tips)).toBeGreaterThan(-0.001)
    // It is still a stroke, not a tremble.
    expect(Math.max(...fast.tips)).toBeGreaterThan(0.08)
  })

  it('brings the forearms from below, not from the sides', () => {
    const inFace = drum.face.clone().invert()
    for (let time = 1; time < 3.5; time += 0.05) {
      person.pose(strokes, time)
      person.view.updateMatrixWorld(true)
      for (const [side, letter] of [[-1, 'L'], [1, 'R']] as const) {
        const at = (name: string) => (person.view.getObjectByName(`${name}_${letter}`) as Bone).getWorldPosition(new Vector3())
        // From where the person faces, which is the drum.
        const { x, z } = at('wrist').sub(at('lowerarm01')).applyAxisAngle(new Vector3(0, 1, 0), -drum.turn)
        const { x: across } = at('wrist').applyMatrix4(inFace)
        expect(Math.abs((Math.atan2(-side * x, -z) * 180) / Math.PI), `at ${time}`).toBeLessThan(30)
        // Both in front of the drum's own width.
        expect(side * across).toBeGreaterThan(0.05)
        expect(side * across).toBeLessThan(0.25)
      }
    }
  })

  it('makes a roll between surfaces by the wrist, without the hand flying', () => {
    let [last, fastest]: [Vector3 | null, number] = [null, 0]
    for (let time = 9; time < 12.3; time += 0.002) {
      person.pose(rolled, time)
      person.view.updateMatrixWorld(true)
      const wrist = (person.view.getObjectByName('wrist_R') as Bone).getWorldPosition(new Vector3())
      if (last) fastest = Math.max(fastest, wrist.distanceTo(last) / 0.002)
      last = wrist
    }
    expect(fastest).toBeLessThan(2)
  })

  it('bends the wrist no further than a wrist goes', () => {
    const stream = strokesOf(Array.from({ length: 24 }, (_, i) => ({ time: 5 + i * 0.13, key: [1, 2, 0, 3][i % 4] })))
    for (let time = 0; time < 12.3; time += 0.02) {
      person.pose(time < 4.5 ? strokes : time < 8.5 ? stream : rolled, time)
      for (const hand of [0, 1]) {
        const { back, aside } = measure(person, hand)
        expect(Math.abs(back), `back at ${time}`).toBeLessThan(45)
        // Towards the little finger it goes further than towards the thumb.
        expect(aside, `aside at ${time}`).toBeLessThan(35)
        expect(aside, `aside at ${time}`).toBeGreaterThan(-25)
      }
    }
  })
})
