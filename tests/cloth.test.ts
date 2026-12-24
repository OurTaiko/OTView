// What hangs on a person (src/hands/cloth.ts), on a figure of a few bones: an arm that swings beside
// a body as wide as a barrel, and a sleeve of two rows on it.

import { Bone, Group, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { Cloth, type Hanging } from '../src/hands/cloth'

const BARREL = 0.2
const LONG = 0.05
const strokes = {}

function figure(says: Partial<Hanging> = {}) {
  const model = new Group()
  const bone = (name: string, parent: Group | Bone, x: number, y: number, z: number) => {
    const made = new Bone()
    made.name = name
    made.position.set(x, y, z)
    parent.add(made)
    return made
  }
  const root = bone('root', model, 0, 1, 0)
  const arm = bone('arm', root, 0.15, 0.1, 0)
  const bones: Hanging['bones'] = []
  const rows = [0, 0.05].map((aside, row) => {
    let above = arm
    return [0, 1, 2, 3].map((nth) => {
      above = nth ? bone(`${row}-${nth}`, above, 0, -LONG, 0) : bone(`${row}-${nth}`, above, 0, 0, aside)
      bones.push({ name: above.name, thick: 0.01, bend: 1 })
      return above
    })
  })
  const seams = rows[0].map((each, nth): [string, string] => [each.name, rows[1][nth].name])
  const hanging: Hanging = { bones, seams, body: { bottom: -0.5, top: 0.3, around: 8, reach: new Array(4 * 8).fill(BARREL) }, ...says }
  const cloth = new Cloth(hanging, model)
  // As a person does it: the arm is moved last, and nothing is worked out of where that puts it.
  const stand = (time: number) => {
    model.updateMatrixWorld(true)
    arm.rotation.set(Math.sin(time * 9) * 0.5, 0, 0)
  }
  const pose = (time: number) => {
    cloth.swing(strokes, time, stand)
    stand(time)
    cloth.hang(time)
  }
  const ends = () => {
    model.updateMatrixWorld(true)
    return rows.flat().map((each) => each.getWorldPosition(new Vector3()))
  }
  return { pose, ends }
}

/** Where it hangs after two seconds drawn so often in each. */
function after(rate: number): Vector3[] {
  const { pose, ends } = figure()
  for (let frame = 0; frame <= 2 * rate; frame++) pose(frame / rate)
  return ends()
}

const furthest = (a: Vector3[], b: Vector3[]) => Math.max(...a.map((point, nth) => point.distanceTo(b[nth])))

describe('what hangs on a person', () => {
  it('hangs the same however often it is drawn', () => {
    const once = after(60)
    for (const rate of [24, 30, 50, 144]) expect(furthest(once, after(rate)), `${rate} a second`).toBeLessThan(1e-6)
  })

  it('stays out of the body, and below where it is sewn on', () => {
    const { pose, ends } = figure()
    for (let frame = 0; frame <= 120; frame++) {
      pose(frame / 60)
      ends().forEach(({ x, y, z }, nth) => {
        if (nth % 4 < 2) return // the first of a row is the arm's, and the next is on its way out
        expect(Math.hypot(x, z)).toBeGreaterThan(BARREL - 0.005)
        expect(y).toBeLessThan(1.1)
      })
    }
  })

  it('is let settle where the time jumps', () => {
    const { pose, ends } = figure()
    pose(30)
    pose(2)
    expect(furthest(ends(), after(60))).toBeLessThan(0.01)
  })

  it('does not start over where the clock goes back a little', () => {
    const { pose, ends } = figure()
    for (let frame = 0; frame <= 120; frame++) pose(frame / 60 + 0.001)
    const before = ends()
    pose(2 - 0.001)
    expect(furthest(ends(), before)).toBeLessThan(0.02)
    pose(2 + 0.001)
    expect(furthest(ends(), before)).toBeLessThan(1e-9)
  })

  it('swings on where the page was held up for a while', () => {
    const { pose, ends } = figure()
    pose(0)
    for (const time of [0.5, 1.4, 2]) pose(time)
    expect(furthest(ends(), after(60))).toBeLessThan(1e-9)
  })

  it('is refused where the model does not say it rightly', () => {
    const body = { bottom: 0, top: 1, around: 8, reach: new Array(16).fill(0.1) }
    const bone = { name: '0-0', thick: 0, bend: 0 }
    expect(() => figure({ body })).not.toThrow()
    for (const says of [{ body: { ...body, around: 7 } }, { body: { ...body, reach: [] } }, { body: undefined }, { seams: undefined }, { bones: new Array(300).fill(bone) }, { bones: [{ name: '0-0' }] }, { bones: [{ ...bone, name: 'none' }] }])
      expect(() => figure(says as unknown as Partial<Hanging>)).toThrow()
  })
})
