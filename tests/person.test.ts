// The person who plays (src/hands/person.ts) as someone else's model: what one has to have, and
// what one may say of itself.

import { Bone, BufferGeometry, Float32BufferAttribute, Group, MeshStandardMaterial, Skeleton, SkinnedMesh, Uint16BufferAttribute, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { HandsCamera } from '../src/hands/camera'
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
function doll({ without = [], heads = false, extras = {} }: { without?: string[]; heads?: boolean; extras?: object } = {}): Group {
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
  const mesh = (name: string) => {
    const points = bones.flatMap((bone) => [[0, 0.008, 0], [0, -0.008, 0], [0, 0, 0.008]].map(([x, y, z]) => place(bone.name).add(new Vector3(x, y, z))))
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(points.flatMap((p) => p.toArray()), 3))
    geometry.setAttribute('skinIndex', new Uint16BufferAttribute(points.flatMap((_, i) => [Math.floor(i / 3), 0, 0, 0]), 4))
    geometry.setAttribute('skinWeight', new Float32BufferAttribute(points.flatMap(() => [1, 0, 0, 0]), 4))
    const skinned = new SkinnedMesh(geometry, new MeshStandardMaterial())
    skinned.name = name
    skinned.bind(skeleton)
    model.add(skinned)
    return skinned
  }
  mesh('body')
  if (heads) mesh('head_mesh')
  return model
}

describe("someone else's model", () => {
  it('plays with the bones alone, without saying where its fingers end', () => {
    const person = new Person(doll())
    person.pose(strokesOf([{ time: 1, key: 1 }, { time: 1.5, key: 2 }]), 1.2)
    person.view.updateMatrixWorld(true)
    for (const stick of person.view.children.slice(1)) expect(stick.position.toArray().every(Number.isFinite)).toBe(true)
    expect(person.eyes).toBeNull()
    person.dispose()
  })

  it('says which bones it lacks, and which are turned', () => {
    expect(() => new Person(doll({ without: ['finger3-3_R', 'head'] }))).toThrow(/bones head, finger3-3_R\./)
    const turned = doll()
    turned.getObjectByName('wrist_L')?.rotateX(0.5)
    expect(() => new Person(turned)).toThrow(/wrist_L.* are turned at rest/)
  })

  it('stands where it says, and is looked from only where its head can be left out', () => {
    expect(new Person(doll({ extras: { away: 0.45, eyes: 1.2 } })).eyes).toBeNull()
    const person = new Person(doll({ heads: true, extras: { away: 0.45, eyes: 1.2 } }))
    expect(person.eyes).toEqual({ up: 1.2, away: 0.45 })
    const head = person.view.getObjectByName('head_mesh') as SkinnedMesh<BufferGeometry, MeshStandardMaterial>
    person.headless = true
    expect(head.material.colorWrite).toBe(false)
    expect(head.castShadow).toBe(true)
    person.headless = false
    expect(head.material.colorWrite).toBe(true)
  })

  it('is seen without its head only from there', () => {
    const camera = new HandsCamera({ up: 1.2, away: 0.45 })
    expect(camera.camera.position.y).toBeCloseTo(1.46, 9)
    expect(camera.camera.near).toBe(0.05)
    expect(camera.inHead).toBe(true)
    camera.move({ up: 0.5 })
    expect(camera.inHead).toBe(false)
    camera.setView('side', false)
    expect(camera.inHead).toBe(false)
  })
})
