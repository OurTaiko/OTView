// The boards of the cabinet are cut out along their pictures (src/hands/shapes.ts).

import { describe, expect, it } from 'vitest'
import { areaOf, mirrored, outlineOf, simplified } from '../src/hands/shapes'

const SIZE = 60
const mask = (filled: (x: number, y: number) => number) => Array.from({ length: SIZE * SIZE }, (_, i) => filled(i % SIZE, Math.floor(i / SIZE)))
/** A disc whose edge falls off over a sample, as a picture's does. */
const disc = (cx: number, cy: number, r: number) => (x: number, y: number) => Math.min(Math.max(r + 0.5 - Math.hypot(x - cx, y - cy), 0), 1)

describe('the outline of a picture', () => {
  it('runs round the largest patch and passes over the others', () => {
    const [big, small] = [disc(24, 28, 17), disc(51, 50, 5)]
    const ring = outlineOf(mask((x, y) => Math.max(big(x, y), small(x, y))), SIZE, SIZE, 0.5)
    for (const [x, y] of ring) expect(Math.abs(Math.hypot(x - 24, y - 28) - 17)).toBeLessThan(0.3)
    expect(Math.abs(areaOf(ring))).toBeCloseTo(Math.PI * 17 ** 2, -1)
  })

  it('goes round a hole on the outside only', () => {
    const [whole, hole] = [disc(30, 30, 20), disc(30, 30, 9)]
    const ring = outlineOf(mask((x, y) => whole(x, y) - hole(x, y)), SIZE, SIZE, 0.5)
    expect(Math.abs(areaOf(ring))).toBeCloseTo(Math.PI * 20 ** 2, -1)
  })

  it('goes through two patches that touch at a corner without losing its way', () => {
    const ring = outlineOf(mask((x, y) => ((x >= 10 && x < 20 && y >= 10 && y < 20) || (x >= 20 && x < 40 && y >= 20 && y < 40) ? 1 : 0)), SIZE, SIZE, 0.5)
    expect(Math.abs(areaOf(ring))).toBeGreaterThan(390)
  })

  it('is nothing where nothing is printed', () => {
    expect(outlineOf(mask(() => 0), SIZE, SIZE, 0.5)).toEqual([])
  })

  it('keeps its shape with far fewer points', () => {
    const ring = outlineOf(mask(disc(30, 30, 22)), SIZE, SIZE, 0.5)
    const fewer = simplified(ring, 0.2)
    expect(fewer.length).toBeLessThan(ring.length / 3)
    expect(Math.abs(areaOf(fewer) / areaOf(ring) - 1)).toBeLessThan(0.03)
  })
})

it('mirrors half an outline into a whole one', () => {
  const whole = mirrored([[0, 1], [2, 1], [2, -1], [0, -1]])
  expect(Math.abs(areaOf(whole))).toBeCloseTo(8)
})
