// The face and the hair of the person who plays (src/hands/face.ts, hair.ts): both are worked out of
// the play and the time alone.

import { Bone, Group } from 'three'
import { describe, expect, it } from 'vitest'
import { blinkAt, Gaze } from '../src/hands/face'
import { Hair } from '../src/hands/hair'
import { strokesOf } from '../src/hands/motion'

const times = (from: number, to: number, step = 1 / 60) => Array.from({ length: Math.round((to - from) / step) }, (_, i) => from + i * step)
/** Strokes of one hand (1 the left, 2 the right), ten a second. */
const run = (key: number, from: number, to: number) => times(from, to, 0.1).map((time) => ({ time, key }))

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
    const together = times(0, 60).filter((time) => blinkAt(time, 0) > 0 && blinkAt(time, 1) > 0)
    expect(together.length).toBeLessThan(30)
  })
})

describe('the eyes', () => {
  const gaze = new Gaze(strokesOf([...run(1, 3, 4), ...run(2, 6, 7)]))

  it('look to the busy hand, up from the drum, and ahead before and after', () => {
    expect(gaze.at(3.2).yaw).toBeGreaterThan(0.1)
    expect(gaze.at(3.2).pitch).toBeGreaterThan(0)
    expect(gaze.at(6.2).yaw).toBeLessThan(-0.1)
    expect(gaze.at(1)).toEqual({ yaw: 0, pitch: 0 })
    expect(gaze.at(20)).toEqual({ yaw: 0, pitch: 0 })
  })

  it('rest between jumps', () => {
    const looks = times(2, 8).map((time) => gaze.at(time).yaw)
    const moving = looks.filter((yaw, i) => i && yaw !== looks[i - 1]).length
    expect(moving).toBeGreaterThan(0)
    expect(moving / looks.length).toBeLessThan(0.3)
  })

  it('are not held to the side of a hand that does everything', () => {
    const one = new Gaze(strokesOf(run(1, 1, 20)))
    for (const time of times(5, 15, 0.5)) expect(Math.abs(one.at(time).yaw)).toBeLessThan(0.1)
  })

  it('look ahead where nothing is played', () => {
    expect(new Gaze(strokesOf([])).at(3)).toEqual({ yaw: 0, pitch: 0 })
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
