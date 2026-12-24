// The face and the hair of the person who plays (src/hands/face.ts, hair.ts): both are worked out of
// the time alone.

import { Bone, Group, Plane, Quaternion, Ray, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { LANE_HEIGHT, LANE_TOP, layouts } from '../src/engine/layout'
import type { Seat } from '../src/engine/seat'
import { screenBox } from '../src/hands/cabinet'
import { drums } from '../src/hands/drum'
import { blinkAt, Face, spotAt } from '../src/hands/face'
import { Hair } from '../src/hands/hair'

const times = (from: number, to: number, step = 1 / 60) => Array.from({ length: Math.round((to - from) / step) }, (_, i) => from + i * step)

describe('the lids', () => {
  it('shut now and then, and are open for the most part', () => {
    const shut = times(0, 60).map((time) => blinkAt(time))
    expect(Math.min(...shut)).toBe(0)
    expect(Math.max(...shut)).toBe(1)
    expect(shut.filter((much) => much > 0).length / shut.length).toBeLessThan(0.1)
    const blinks = shut.filter((much, i) => much > 0 && !shut[i - 1]).length
    expect(blinks).toBeGreaterThan(8)
    expect(blinks).toBeLessThan(22)
    expect(blinkAt(-5)).toBe(0)
  })

  it('of two people do not shut together', () => {
    const together = times(0, 60).filter((time) => blinkAt(time, 1) > 0 && blinkAt(time, 2) > 0)
    expect(together.length).toBeLessThan(30)
  })
})

describe('the eyes', () => {
  /** Where on the screen's picture (1920×1080) somebody at a drum looks, their body turned as it is there. */
  const looksAt = (seat: Seat, time: number) => {
    const body = new Group()
    body.position.copy(drums[seat].before(0, 1.4, 0.5))
    body.rotation.y = drums[seat].turn
    const eyes = [-0.03, 0.03].map((x) => Object.assign(new Bone(), { name: 'eye' }).translateX(x))
    body.add(...eyes)
    body.updateMatrixWorld(true)
    new Face(eyes, [], seat).pose(time)
    body.updateMatrixWorld(true)
    const way = new Vector3(0, 0, -1).applyQuaternion(eyes[0].getWorldQuaternion(new Quaternion()))
    const seen = new Ray(body.position, way).intersectPlane(new Plane(new Vector3(0, 0, 1), -screenBox.min.z), new Vector3()) as Vector3
    const { min, max } = screenBox
    return { x: ((seen.x - min.x) / (max.x - min.x)) * 1920, y: ((max.y - seen.y) / (max.y - min.y)) * 1080 }
  }

  it('are on their own lane, the upper for 1P and the lower for 2P, from the judge on', () => {
    for (const seat of [1, 2] as const)
      for (const time of times(-1, 30, 0.13)) {
        const { x, y } = looksAt(seat, time)
        const top = LANE_TOP + layouts[seat].down
        expect(y).toBeGreaterThan(top + 60)
        expect(y).toBeLessThan(top + LANE_HEIGHT - 60)
        expect(x).toBeGreaterThan(600)
        expect(x).toBeLessThan(1220)
      }
  })

  it('jump along it and rest between, not both people as one', () => {
    const spots = times(0, 30).map((time) => spotAt(time, 1))
    const moving = spots.filter((x, i) => i && x !== spots[i - 1]).length
    expect(moving / spots.length).toBeGreaterThan(0.05)
    expect(moving / spots.length).toBeLessThan(0.25)
    expect(times(0, 30).map((time) => spotAt(time, 2))).not.toEqual(spots)
  })
})

describe('the hair', () => {
  it('stirs a little, the same at the same time, and the locks about the face less', () => {
    const lock = (name: string) => {
      const model = new Group()
      const bones = [0, 1, 2].map((nth) => Object.assign(new Bone(), { name: `hair_${name}_${nth}` }))
      bones.reduce((above: Group | Bone, bone) => (above.add(bone), bone), model)
      return bones
    }
    const [back, front] = [lock('後髪'), lock('前髪')]
    const hair = new Hair([...back, ...front])
    const turns = (bones: Bone[], time: number) => (hair.pose(time), bones.map(({ rotation }) => rotation.x))
    const at = turns(back, 7)
    turns(back, 1)
    expect(turns(back, 7)).toEqual(at)
    expect(new Set(at).size).toBe(3)
    const most = (bones: Bone[]) => Math.max(...times(0, 20).flatMap((time) => turns(bones, time).map(Math.abs)))
    expect(most(back)).toBeGreaterThan(0.005)
    expect(most(back)).toBeLessThan(0.02)
    expect(most(front)).toBeLessThan(most(back) / 2)
  })
})
