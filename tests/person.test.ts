// The person who plays (src/hands/person.ts) as someone else's model: what one has to have, and
// what one may say of itself.

import { Bone, BufferGeometry, Float32BufferAttribute, Group, MeshStandardMaterial, Quaternion, Skeleton, SkinnedMesh, Uint16BufferAttribute, Vector3 } from 'three'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import { describe, expect, it } from 'vitest'
import { HandsCamera } from '../src/hands/camera'
import { drums } from '../src/hands/drum'
import { Drummer } from '../src/hands/drummer'
import { strokesOf } from '../src/hands/motion'
import { Person, personBones } from '../src/hands/person'

const FINGER_ACROSS = [0.04, 0.03, 0.01, -0.01, -0.03]

/** Where a bone is in someone of a doll's shape, arms out to the sides, palms down. */
function place(name: string): Vector3 {
  const spine = ['spine04', 'spine03', 'spine02', 'spine01', 'neck01', 'neck02', 'head'].indexOf(name)
  if (spine >= 0) return new Vector3(0, 0.9 + spine * 0.08, 0)
  const [part, letter] = name.split('_')
  const side = letter === 'R' ? 1 : -1
  const out = (x: number, across = 0) => new Vector3(side * x, 1.25, -across)
  const arm = { upperarm01: 0.15, upperarm02: 0.27, lowerarm01: 0.4, lowerarm02: 0.52, wrist: 0.64 }[part]
  if (arm) return out(arm)
  if (part.startsWith('metacarpal')) return out(0.67, FINGER_ACROSS[Number(part.at(-1))])
  const [finger, joint] = part.slice('finger'.length).split('-').map(Number)
  return finger === 1 ? out(0.66 + joint * 0.025, 0.02 + joint * 0.012) : out(0.7 + joint * 0.025, FINGER_ACROSS[finger - 1])
}

/** The least that is a person: the bones, and a mesh with a little skin around each. */
function doll({ without = [], extras = {} }: { without?: string[]; extras?: object } = {}): Group {
  const model = new Group()
  model.userData = extras
  const bones = personBones.filter((name) => !without.includes(name)).map((name) => {
    const bone = new Bone()
    bone.name = name
    return bone
  })
  const find = (name: string) => bones.find((bone) => bone.name === name)
  const chains = [['spine04', 'spine03', 'spine02', 'spine01', 'neck01', 'neck02', 'head']]
  for (const side of ['L', 'R']) {
    chains.push(['spine01', ...['upperarm01', 'upperarm02', 'lowerarm01', 'lowerarm02', 'wrist'].map((name) => `${name}_${side}`)])
    for (const n of [1, 2, 3, 4]) chains.push([`wrist_${side}`, `metacarpal${n}_${side}`])
    for (const n of [1, 2, 3, 4, 5]) chains.push([n === 1 ? `wrist_${side}` : `metacarpal${n - 1}_${side}`, ...[1, 2, 3].map((joint) => `finger${n}-${joint}_${side}`)])
  }
  for (const chain of chains) {
    for (const [i, name] of chain.slice(1).entries()) {
      const [parent, bone] = [find(chain[i]), find(name)]
      if (!parent || !bone) continue
      parent.add(bone)
      bone.position.copy(place(name)).sub(place(chain[i]))
    }
  }
  const root = find('spine04')
  if (!root) return model
  root.position.copy(place('spine04'))
  model.add(root)
  model.updateMatrixWorld(true)
  const skeleton = new Skeleton(bones)
  const points = bones.flatMap((bone) => [[0, 0.008, 0], [0, -0.008, 0], [0, 0, 0.008]].map(([x, y, z]) => place(bone.name).add(new Vector3(x, y, z))))
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(points.flatMap((p) => p.toArray()), 3))
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(points.flatMap((_, i) => [Math.floor(i / 3), 0, 0, 0]), 4))
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(points.flatMap(() => [1, 0, 0, 0]), 4))
  const skinned = new SkinnedMesh(geometry, new MeshStandardMaterial())
  skinned.bind(skeleton)
  model.add(skinned)
  return model
}

describe("someone else's model", () => {
  it('plays with the bones alone, without saying where its fingers end', () => {
    const person = new Person(doll(), drums[1])
    person.pose(strokesOf([{ time: 1, key: 1 }, { time: 1.5, key: 2 }]), 1.2)
    person.view.updateMatrixWorld(true)
    for (const stick of person.view.children.slice(1)) expect(stick.position.toArray().every(Number.isFinite)).toBe(true)
    expect(person.eyes).toBeNull()
    person.dispose()
  })

  it('says which bones it lacks, and which are turned', () => {
    expect(() => new Person(doll({ without: ['finger3-3_R', 'head'] }), drums[1])).toThrow(/bones head, finger3-3_R\./)
    const turned = doll()
    turned.getObjectByName('wrist_L')?.rotateX(0.5)
    expect(() => new Person(turned, drums[1])).toThrow(/wrist_L.* are turned at rest/)
  })

  it('stands and is looked from where it says', () => {
    for (const drum of [drums[1], drums[2]]) {
      const person = new Person(doll({ extras: { away: 0.45, eyes: 1.2 } }), drum)
      expect(person.eyes).toEqual({ up: 1.2, away: 0.45 })
      const [model] = person.view.children
      expect(model.position.distanceTo(drum.centre.clone().setY(0))).toBeCloseTo(0.45, 9)
      // The drum is straight ahead of them.
      expect(model.worldToLocal(drum.centre.clone().setY(0)).x).toBeCloseTo(0, 9)
    }
  })

  it('has its right hand on the right at either drum', () => {
    const strokes = strokesOf([{ time: 1, key: 1 }, { time: 1.5, key: 2 }])
    for (const drum of [drums[1], drums[2]]) {
      const person = new Person(doll(), drum)
      person.pose(strokes, 1.5)
      person.view.updateMatrixWorld(true)
      const at = (name: string) => (person.view.getObjectByName(name) as Bone).getWorldPosition(new Vector3())
      expect(at('wrist_R').sub(at('wrist_L')).dot(drum.across)).toBeGreaterThan(0.05)
      person.dispose()
    }
  })

  it('bends its elbows the right way, whichever way arms that are all but straight at rest bend', () => {
    const strokes = strokesOf([{ time: 1, key: 1 }, { time: 1.5, key: 2 }])
    /** How the forearms are turned with the elbows at rest so far off the line from shoulder to wrist. */
    const turned = (up: number, forward: number) => {
      const model = doll()
      for (const side of ['L', 'R']) {
        ;(model.getObjectByName(`lowerarm01_${side}`) as Bone).position.add(new Vector3(0, up, -forward))
        ;(model.getObjectByName(`lowerarm02_${side}`) as Bone).position.sub(new Vector3(0, up, -forward))
      }
      const person = new Person(model, drums[1])
      person.pose(strokes, 1.2)
      person.view.updateMatrixWorld(true)
      return ['L', 'R'].map((side) => (person.view.getObjectByName(`lowerarm01_${side}`) as Bone).getWorldQuaternion(new Quaternion()))
    }
    const straight = turned(0, 0)
    for (const [up, forward] of [[0.01, 0], [-0.01, 0], [0, 0.01], [0, -0.01]])
      turned(up, forward).forEach((turn, nth) => expect(turn.angleTo(straight[nth])).toBeLessThan(0.2))
  })

  it('moves its eyes, lids and hair where it has them, the same whenever it comes to a time', () => {
    const model = doll()
    const head = model.getObjectByName('head') as Bone
    const add = (name: string) => {
      const bone = Object.assign(new Bone(), { name })
      head.add(bone)
      return bone
    }
    const [eye, hair, turned] = ['eye_L', 'hair_後髪', 'eye_R'].map(add)
    turned.rotation.x = 0.5
    const mesh = model.children.find((part) => part instanceof SkinnedMesh) as SkinnedMesh
    mesh.geometry.morphAttributes.position = [mesh.geometry.attributes.position.clone()]
    mesh.updateMorphTargets()
    mesh.morphTargetDictionary = { blink: 0 }
    const person = new Person(model, drums[1])
    const strokes = strokesOf([1, 1.1, 1.2, 1.3, 1.4].map((time) => ({ time, key: 1 })))
    const at = (time: number) => {
      person.pose(strokes, time)
      return [eye.rotation.y, hair.rotation.x, mesh.morphTargetInfluences?.[0]]
    }
    const busy = at(0.95)
    expect(busy[0]).not.toBe(0)
    expect(busy[1]).not.toBe(0)
    expect(at(1.76)[2]).toBe(1)
    expect(at(0.95)).toEqual(busy)
    // One that comes turned would not be turned the same way, so it is let be.
    expect(turned.rotation.x).toBe(0.5)
    person.dispose()
  })

  it('has what hangs from a wide sleeve under the elbow, however the arm is turned', () => {
    const model = doll()
    const bone = (name: string) => model.getObjectByName(name) as Bone
    const worldOf = (name: string) => bone(name).getWorldPosition(new Vector3())
    for (const side of ['L', 'R']) {
      const [upper, lower] = ['sleeve01', 'sleeve02'].map((name) => Object.assign(new Bone(), { name: `${name}_${side}` }))
      const above = bone(`upperarm01_${side}`).parent as Bone
      above.add(upper)
      upper.position.copy(bone(`upperarm01_${side}`).position)
      upper.add(lower)
      lower.position.copy(worldOf(`lowerarm01_${side}`)).sub(worldOf(`upperarm01_${side}`))
    }
    const person = new Person(model, drums[1])
    const strokes = strokesOf([1, 1.3, 1.6].flatMap((time) => [{ time, key: 1 }, { time: time + 0.15, key: 2 }]))
    for (const time of [0, 1, 1.2, 1.45, 3]) {
      person.pose(strokes, time)
      for (const side of ['L', 'R']) {
        const [shoulder, elbow, wrist] = ['upperarm01', 'lowerarm01', 'wrist'].map((name) => worldOf(`${name}_${side}`))
        // Away from where the forearm goes: what hangs there is neither in the crook nor against the body.
        const out = elbow.clone().sub(shoulder).normalize().add(elbow.clone().sub(wrist).normalize()).normalize()
        for (const name of ['sleeve01', 'sleeve02']) {
          const hangs = new Vector3(0, -1, 0).applyQuaternion(bone(`${name}_${side}`).getWorldQuaternion(new Quaternion()))
          expect(hangs.dot(out), `${name}_${side} at ${time}`).toBeGreaterThan(0.4)
        }
        expect(worldOf(`sleeve01_${side}`).distanceTo(shoulder)).toBeLessThan(0.02)
        expect(worldOf(`sleeve02_${side}`).distanceTo(elbow)).toBeLessThan(0.03)
      }
    }
    person.dispose()
  })

  it('can be two people, who each play their own and see their own hands', () => {
    const model = doll()
    const [one, two] = [drums[1], drums[2]].map((drum) => new Person(clone(model), drum))
    const sticks = (person: Person) => person.view.children.slice(1).flatMap((stick) => stick.position.toArray())
    one.pose(strokesOf([]), 1)
    two.pose(strokesOf([]), 1)
    const waiting = sticks(two)
    one.pose(strokesOf([{ time: 1, key: 1 }]), 1)
    expect(sticks(two)).toEqual(waiting)
    const worn = (person: Person) => {
      const shown: boolean[] = []
      person.view.traverse((part) => void (part instanceof SkinnedMesh && shown.push(part.visible && (part.material as MeshStandardMaterial).colorWrite)))
      return shown
    }
    const before = worn(two)
    one.seenByThemselves = true
    expect(worn(one)).not.toEqual(before)
    expect(worn(two)).toEqual(before)
    one.dispose()
    two.dispose()
  })

  it('sees its own hands alone, which fade out before the elbows, and the shadow of all of it', () => {
    const person = new Person(doll(), drums[1])
    const meshes: SkinnedMesh<BufferGeometry, MeshStandardMaterial>[] = []
    person.view.traverse((part) => {
      if (part instanceof SkinnedMesh) meshes.push(part as SkinnedMesh<BufferGeometry, MeshStandardMaterial>)
    })
    /** How much is seen of the skin of each bone that has any in sight. */
    const seen = () => {
      const most = new Map<string, number>()
      for (const { visible, material, geometry, skeleton } of meshes) {
        if (!visible || !material.colorWrite) continue
        const { skinIndex, position, color } = geometry.attributes
        for (let i = 0; i < (geometry.index?.count ?? position.count); i++) {
          const vertex = geometry.index?.getX(i) ?? i
          const { name } = skeleton.bones[skinIndex.getX(vertex)]
          most.set(name, Math.max(most.get(name) ?? 0, material.vertexColors ? color.getW(vertex) : 1))
        }
      }
      return most
    }
    const casting = () => meshes.filter((mesh) => mesh.visible && mesh.castShadow)
    const whole = seen()
    const shadow = casting()
    expect([...whole.keys()].sort()).toEqual([...personBones].sort())

    person.seenByThemselves = true
    const own = seen()
    expect([...own.keys()].sort()).toEqual(personBones.filter((name) => /^(lowerarm02|wrist|metacarpal|finger)/.test(name)).sort())
    for (const [name, much] of own) expect(much, name).toBe(1)
    expect(casting()).toEqual(shadow)

    person.seenByThemselves = false
    expect(seen()).toEqual(whole)
    person.dispose()
  })

  it('is seen by itself from its own seat only, the other whole', () => {
    const model = doll()
    const [one, two] = ([1, 2] as const).map((seat) => new Drummer(new Person(clone(model), drums[seat]), seat))
    /** The meshes in sight that have a head. */
    const headed = ({ person }: Drummer) => {
      let count = 0
      person.view.traverse((part) => {
        if (part instanceof SkinnedMesh && part.visible && (part.material as MeshStandardMaterial).colorWrite && !(part.material as MeshStandardMaterial).vertexColors) count++
      })
      return count > 0
    }
    const camera = new HandsCamera()
    const looked = () => {
      for (const drummer of [one, two]) drummer.pose(0, camera)
      return [headed(one), headed(two)]
    }
    camera.setView('player', false, 1, true)
    expect(looked()).toEqual([false, true])
    camera.setView('player', true, 2, true)
    expect(looked()).toEqual([true, false])
    camera.setView('side', false, 2, true)
    expect(looked()).toEqual([true, true])
    for (const { person } of [one, two]) person.dispose()
  })

  it('sees itself so only from where its head is', () => {
    const camera = new HandsCamera({ 1: { up: 1.2, away: 0.45 } })
    expect(camera.camera.position.y).toBeCloseTo(1.46, 9)
    expect(camera.inHead).toBe(true)
    camera.move({ up: 0.5 })
    expect(camera.inHead).toBe(false)
    camera.setView('side', false)
    expect(camera.inHead).toBe(false)
    // The other seat's person has eyes of their own.
    camera.setView('player', false, 2)
    expect(camera.camera.position.y).toBeCloseTo(1.66, 9)
    expect(camera.inHead).toBe(true)
  })
})
