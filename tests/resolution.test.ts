import { describe, expect, it } from 'vitest'
import { densityOf, pixelsOf } from '../src/engine/resolution'

describe("the canvas's pixels", () => {
  it("are the screen's own in a small box, up to two to a CSS pixel", () => {
    expect(pixelsOf(640, 360, 1, false)).toEqual([640, 360])
    expect(pixelsOf(640, 360, 2, false)).toEqual([1280, 720])
    expect(pixelsOf(640, 360, 3, false)).toEqual([1280, 720])
    expect(pixelsOf(640, 360, 2, true)).toEqual([1280, 720])
  })

  it('stop growing with the box', () => {
    for (const [width, height, ratio] of [[1512, 850.5, 2], [2560, 1440, 1], [2560, 1440, 2], [3840, 2160, 1]] as const) {
      expect(pixelsOf(width, height, ratio, false)).toEqual([2560, 1440])
      expect(pixelsOf(width, height, ratio, true)).toEqual([1920, 1080])
    }
  })

  it("keep a box's own shape", () => {
    expect(pixelsOf(2560, 720, 2, false)).toEqual([2560, 720])
    expect(pixelsOf(1000, 2880, 1, false)).toEqual([500, 1440])
  })

  it('are some even in a box that is not laid out yet, or on a screen that does not tell', () => {
    expect(pixelsOf(0, 0, 2, false)).toEqual([1, 1])
    expect(densityOf(undefined as unknown as number)).toBe(1)
  })
})
