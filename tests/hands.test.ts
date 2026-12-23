// The virtual hands' strokes (src/hands/motion.ts) and sticks (src/hands/drum.ts): every recorded hit is struck at its time, on
// its surface, by its hand, and nothing depends on what was asked before.

import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { FACE_RADIUS, RIM_RADIUS, drums, holdStick, stickPose } from '../src/hands/drum'
import { lastBefore, peakFor, reachAt, strokesOf, varied, type Press } from '../src/hands/motion'

const press = (time: number, key: number): Press => ({ time, key })

describe('strokes', () => {
  it('gives each key to its hand and surface', () => {
    const [left, right] = strokesOf([press(1, 0), press(2, 1), press(3, 2), press(4, 3)])
    expect(left.map(({ time, rim }) => [time, rim])).toEqual([[1, true], [2, false]])
    expect(right.map(({ time, rim }) => [time, rim])).toEqual([[3, false], [4, true]])
  })

  it('strikes with both hands at once, and once where one side has both surfaces', () => {
    const [left, right] = strokesOf([press(1, 1), press(1, 2), press(2, 1), press(2.004, 0)])
    expect(left.map(({ time }) => time)).toEqual([1, 2])
    expect(right.map(({ time }) => time)).toEqual([1])
  })

  it('takes a record whose clock went back', () => {
    const [left] = strokesOf([press(1, 1), press(1.2, 1), press(1.15, 0), press(1.4, 1)])
    expect(left.map(({ time }) => time)).toEqual([1, 1.15, 1.2, 1.4])
  })
})

describe('reach', () => {
  // Fast rolls, a hand that waits a long while, everything between.
  const times = [0.5, 0.56, 0.62, 0.8, 1.2, 1.63, 2.1, 5, 5.031]
  const [left] = strokesOf(times.map((time, i) => press(time, i % 3 === 0 ? 0 : 1)))

  it('touches the drum at every hit and only there', () => {
    for (const stroke of left) {
      const { lift, from } = reachAt(left, stroke.time)
      expect(lift).toBeCloseTo(0, 6)
      expect(from).toBe(stroke)
      // Coming down on it, at the place it strikes.
      const before = reachAt(left, stroke.time - 1e-6)
      expect(before.lift).toBeLessThan(0.002)
      expect(before.to).toBe(stroke)
      expect(before.across).toBeCloseTo(1, 3)
    }
    for (let t = 0; t < 7; t += 0.0005) {
      const { lift } = reachAt(left, t)
      expect(lift).toBeGreaterThanOrEqual(0)
      expect(lift).toBeLessThanOrEqual(1)
      if (times.every((time) => Math.abs(time - t) > 0.003)) expect(lift).toBeGreaterThan(0.005)
    }
  })

  it('moves without a jump', () => {
    let last = reachAt(left, 0)
    for (let t = 0.0002; t < 7; t += 0.0002) {
      const now = reachAt(left, t)
      expect(Math.abs(now.lift - last.lift)).toBeLessThan(0.02)
      if (now.to === last.to) expect(Math.abs(now.across - last.across)).toBeLessThan(0.02)
      last = now
    }
  })

  it('raises the stick before the first hit and rests without any', () => {
    const [only] = strokesOf([press(3, 1)])
    expect(reachAt(only, 0).lift).toBeCloseTo(reachAt([], 0).lift, 6)
    expect(reachAt(only, 2.88).lift).toBeGreaterThan(0.95)
    expect(reachAt(only, 60).lift).toBeCloseTo(reachAt([], 0).lift, 6)
  })

  it('plays a stream from the wrists, and what stands alone with the arm', () => {
    const alternating = (from: number, gap: number, count: number) => Array.from({ length: count }, (_, i) => press(from + i * gap, i % 2 ? 1 : 2))
    // Sixteenths at 150 BPM, a rest, then a hit on its own and slow ones.
    const hands = strokesOf([...alternating(1, 0.1, 24), press(5, 1), ...alternating(6, 0.4, 6)])
    const arms = hands.flat().sort((a, b) => a.time - b.time).map(({ arm }) => arm)
    expect(arms[0]).toBe(1)
    // Over a few hits, not at one.
    for (let i = 1; i < 24; i++) expect(arms[i - 1] - arms[i]).toBeLessThan(0.3)
    for (const arm of arms.slice(5, 24)) expect(arm).toBeLessThan(0.1)
    for (const arm of arms.slice(24)) expect(arm).toBe(1)
    let last = reachAt(hands[0], 0).arm
    for (let t = 0.001; t < 9; t += 0.001) {
      const { arm } = reachAt(hands[0], t)
      expect(Math.abs(arm - last)).toBeLessThan(0.03)
      last = arm
    }
  })

  it('strikes big notes with both arms alike, however close the two hands are', () => {
    const [left, right] = strokesOf(Array.from({ length: 8 }, (_, i) => [press(1 + i * 0.4, 1), press(1.01 + i * 0.4, 2)]).flat())
    for (const { arm } of [...left, ...right]) expect(arm).toBe(1)
  })

  it('raises a roll less than a slow beat', () => {
    expect(peakFor(0.05)).toBeLessThan(peakFor(0.15))
    expect(peakFor(0.15)).toBeLessThan(peakFor(0.4))
  })
})

it('finds the last before a time', () => {
  const items = [press(1, 0), press(2, 0), press(2, 1), press(3, 0)]
  expect([0, 1, 1.5, 2, 2.5, 9].map((time) => lastBefore(items, time))).toEqual([-1, 0, 0, 2, 2, 3])
})

it('varies a stroke always the same way', () => {
  const stroke = { n: 7 }
  expect(varied(stroke, 0, 0)).toBe(varied({ n: 7 }, 0, 0))
  expect(varied(stroke, 0, 0)).not.toBe(varied(stroke, 1, 0))
  for (let n = 0; n < 200; n++) expect(Math.abs(varied({ ...stroke, n }, 1, 2))).toBeLessThanOrEqual(1)
})

describe('rolls', () => {
  const kinds = (presses: Press[]) => strokesOf(presses).flatMap((hand) => hand.flatMap(({ roll }) => (roll ? [roll] : [])))
  /** Keys one after another: L and R for the side, d and k for the surface. */
  const line = (keys: string, ...gaps: number[]) => {
    let time = 1
    return keys.split(' ').map((key, i) => press((time += i ? gaps[(i - 1) % gaps.length] : 0), { Lk: 0, Ld: 1, Rd: 2, Rk: 3 }[key] as number))
  }

  it('finds two hits of one swing on one surface, from the rim and to it', () => {
    expect(kinds(line('Rd Rd Ld Ld Rd Rd', 0.04, 0.06))).toEqual(['same', 'same', 'same'])
    expect(kinds(line('Rk Rk Lk Lk', 0.04, 0.06))).toEqual(['same', 'same'])
    // Extreme End at 82.6 s, as it was played.
    expect(kinds(line('Rk Rd Lk Ld Rk Rd Lk Ld', 0.045, 0.045, 0.039, 0.072, 0.05, 0.056, 0.05))).toEqual(['kd', 'kd', 'kd', 'kd'])
    expect(kinds(line('Rd Rk Ld Lk', 0.066, 0.066))).toEqual(['dk', 'dk'])
  })

  it('takes hands that alternate for what they are, however fast', () => {
    for (const gap of [0.03, 0.05, 0.1]) {
      expect(kinds(line('Rd Lk Rd Lk Rd Lk Rd Lk', gap))).toEqual([])
      expect(kinds(line('Rd Ld Rd Ld Rd Ld Rd Ld', gap))).toEqual([])
    }
  })

  it('asks more of the harder ones when they stand alone', () => {
    const alone = (keys: string, gap: number) => kinds(line(`Ld ${keys} Ld`, 0.1, gap, 0.1))
    expect([alone('Rd Rd', 0.065), alone('Rk Rd', 0.065), alone('Rd Rk', 0.065)]).toEqual([['same'], [], []])
    expect([alone('Rd Rd', 0.056), alone('Rk Rd', 0.056), alone('Rd Rk', 0.056)]).toEqual([['same'], ['kd'], []])
    expect([alone('Rd Rd', 0.045), alone('Rk Rd', 0.045), alone('Rd Rk', 0.045)]).toEqual([['same'], ['kd'], ['dk']])
    // No quicker than the hands change around it.
    expect(kinds(line('Ld Rd Rd Ld', 0.04, 0.06, 0.04))).toEqual([])
  })

  it('takes more hits on one side for as many swings of two', () => {
    const second = (presses: Press[]) => strokesOf(presses)[1].map(({ roll }) => Boolean(roll))
    expect(second(line('Ld Rd Rd Rd Rd Ld', 0.05))).toEqual([false, true, false, true])
    // Two fingers of a hand on a keyboard, a don and a ka in turn.
    expect(kinds(line('Rd Rk Rd Rk Rd Rk', 0.06))).toEqual(['dk', 'dk', 'dk'])
    // The odd one is the one that stands further off.
    expect(second(line('Ld Rd Rd Rd Ld', 0.06, 0.06, 0.04, 0.06))).toEqual([false, false, true])
    expect(second(line('Ld Rd Rd Rd Ld', 0.06, 0.04, 0.06, 0.06))).toEqual([false, true, false])
  })

  it('does not take a drum that answers twice or slow hits for a roll', () => {
    expect(kinds(line('Ld Rd Rd Ld', 0.1, 0.016, 0.1))).toEqual([])
    expect(kinds(line('Rd Rd Ld Ld', 0.1))).toEqual([])
  })

  it('makes both hits with one swing', () => {
    const [, right] = strokesOf(line('Rd Rd Ld Ld Rd Rd Ld Ld Rd Rd', 0.04, 0.06))
    const top = (from: number, to: number) => Math.max(...Array.from({ length: 99 }, (_, i) => reachAt(right, from + ((to - from) * (i + 1)) / 100).lift))
    const [, second, third, fourth] = right
    expect(top(third.time, fourth.time)).toBeLessThan(top(second.time, third.time) / 3)
    const at = (time: number) => holdStick(reachAt(right, time), 1, drums[1], stickPose()).tip
    expect(at(third.time).distanceTo(at(fourth.time))).toBeLessThan(1e-6)
  })
})

describe.each([1, 2] as const)('the stick at seat %i', (seat) => {
  const drum = drums[seat]
  const inFace = drum.face.clone().invert()
  // Every key, slow and fast, one hand and both.
  const presses = [0.4, 0.9, 1.0, 1.1, 1.17, 1.24, 1.6, 2.4, 2.47, 2.9].flatMap((time, i) => (i === 6 ? [press(time, 1), press(time, 2)] : [press(time, (i * 3 + 1) % 4)]))
  // And the three rolls, hand after hand.
  for (const [i, [first, second]] of [[2, 2], [3, 2], [2, 3], [3, 3]].entries()) {
    for (let n = 0; n < 4; n++) for (const [k, key] of [first, second].entries()) presses.push(press(3.3 + (i * 4 + n) * 0.1 + k * 0.045, n % 2 ? key : 3 - key))
  }
  const strokes = strokesOf(presses)

  it('strikes the skin or the rim, on its own side, at 26° to the face', () => {
    let struck = 0
    strokes.forEach((hand, side) => {
      for (const stroke of hand) {
        const { tip, direction } = holdStick(reachAt(hand, stroke.time), side, drum, stickPose())
        const at = tip.clone().applyMatrix4(inFace)
        expect(Math.sign(at.x)).toBe(side ? 1 : -1)
        expect(at.y).toBeGreaterThan(0)
        const far = Math.hypot(at.x, at.y)
        if (stroke.rim) expect(far).toBeCloseTo(RIM_RADIUS, 4)
        else expect(far).toBeLessThan(FACE_RADIUS * 0.7)
        expect(Math.abs(at.z)).toBeLessThan(0.01)
        expect(Math.asin(-direction.dot(drum.out))).toBeCloseTo((26 * Math.PI) / 180, 4)
        struck++
      }
    })
    expect(struck).toBe(presses.length)
  })

  it('points up the face, out to the rim, and opens outward as it is raised', () => {
    /** Degrees in from straight up the face, as the player looks down on it. */
    const inward = (hand: number, time: number) => {
      const { direction } = holdStick(reachAt(strokes[hand], time), hand, drum, stickPose())
      const { x, y } = direction.clone().transformDirection(inFace)
      return (Math.atan2(hand ? -x : x, y) * 180) / Math.PI
    }
    strokes.forEach((hand, side) => {
      for (const { time, rim } of hand) {
        if (rim) expect(inward(side, time)).toBeLessThan(-3)
        else expect(inward(side, time)).toBeGreaterThan(4)
        expect(Math.abs(inward(side, time))).toBeLessThan(12)
      }
      // Waiting high before the first.
      expect(inward(side, hand[0].time - 0.12)).toBeLessThan(inward(side, hand[0].time) - 10)
    })
  })

  it('never goes through the drum on its way', () => {
    strokes.forEach((hand, side) => {
      for (let time = 0; time < 5.5; time += 1 / 480) {
        const { tip, grip } = holdStick(reachAt(hand, time), side, drum, stickPose())
        expect(tip.applyMatrix4(inFace).z).toBeGreaterThan(-0.001)
        expect(grip.applyMatrix4(inFace).z).toBeGreaterThan(0.1)
      }
    })
  })
  it('strikes the drum on its side of the cabinet, the right hand on the right', () => {
    const middle = (hand: number) => {
      const struck = strokes[hand].map(({ time }) => holdStick(reachAt(strokes[hand], time), hand, drum, stickPose()).tip)
      return struck.reduce((sum, tip) => sum.add(tip), new Vector3()).divideScalar(struck.length)
    }
    const [left, right] = [middle(0), middle(1)]
    for (const at of [left, right]) expect(at.distanceTo(drum.centre)).toBeLessThan(RIM_RADIUS)
    expect(Math.sign(drum.centre.x)).toBe(seat === 1 ? -1 : 1)
    expect(right.x).toBeGreaterThan(left.x)
  })
})
