// The virtual hands' strokes (src/hands/motion.ts) and sticks (src/hands/drum.ts): every recorded hit is struck at its time, on
// its surface, by its hand, and nothing depends on what was asked before.

import { Matrix4 } from 'three'
import { describe, expect, it } from 'vitest'
import { FACE_RADIUS, RIM_RADIUS, faceMatrix, holdStick, out, stickPose } from '../src/hands/drum'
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
  const stroke = { time: 1, rim: false, n: 7 }
  expect(varied(stroke, 0, 0)).toBe(varied({ ...stroke, time: 9 }, 0, 0))
  expect(varied(stroke, 0, 0)).not.toBe(varied(stroke, 1, 0))
  for (let n = 0; n < 200; n++) expect(Math.abs(varied({ ...stroke, n }, 1, 2))).toBeLessThanOrEqual(1)
})

describe('the stick', () => {
  const inFace = new Matrix4().copy(faceMatrix).invert()
  // Every key, slow and fast, one hand and both.
  const presses = [0.4, 0.9, 1.0, 1.1, 1.17, 1.24, 1.6, 2.4, 2.47, 2.9].flatMap((time, i) => (i === 6 ? [press(time, 1), press(time, 2)] : [press(time, (i * 3 + 1) % 4)]))
  const strokes = strokesOf(presses)

  it('strikes the skin or the rim, on its own side, at 30° to the face', () => {
    let struck = 0
    strokes.forEach((hand, side) => {
      for (const stroke of hand) {
        const { tip, direction } = holdStick(reachAt(hand, stroke.time), side, stickPose())
        const at = tip.clone().applyMatrix4(inFace)
        expect(Math.sign(at.x)).toBe(side ? 1 : -1)
        expect(at.y).toBeGreaterThan(0)
        const far = Math.hypot(at.x, at.y)
        if (stroke.rim) expect(far).toBeCloseTo(RIM_RADIUS, 4)
        else expect(far).toBeLessThan(FACE_RADIUS * 0.7)
        expect(Math.abs(at.z)).toBeLessThan(0.01)
        expect(Math.asin(-direction.dot(out))).toBeCloseTo(Math.PI / 6, 4)
        struck++
      }
    })
    expect(struck).toBe(presses.length)
  })

  it('never goes through the drum on its way', () => {
    strokes.forEach((hand, side) => {
      for (let time = 0; time < 4; time += 1 / 480) {
        const { tip, grip } = holdStick(reachAt(hand, time), side, stickPose())
        expect(tip.applyMatrix4(inFace).z).toBeGreaterThan(-0.001)
        expect(grip.applyMatrix4(inFace).z).toBeGreaterThan(0.1)
      }
    })
  })
})
