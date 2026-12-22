import { describe, expect, it } from 'vitest'
import { cover, isPicture } from '../src/engine/picture'

describe("a chart's background picture", () => {
  it('covers the picture with its proportions kept, its middle seen', () => {
    expect(cover(1920, 1080)).toEqual({ x: 0, y: 0, width: 1920, height: 1080 })
    // Wider: all of its height. Taller: all of its width.
    const wide = cover(2000, 500)
    expect(wide.y).toBeCloseTo(0)
    expect(wide.height).toBeCloseTo(500)
    expect(wide.width).toBeCloseTo(8000 / 9)
    expect(wide.x).toBeCloseTo((2000 - 8000 / 9) / 2)
    expect(cover(640, 640)).toEqual({ x: 0, y: 140, width: 640, height: 360 })
  })

  it('is a PNG, a JPEG or a WebP', () => {
    const bytes = (text: string) => Uint8Array.from(text, (one) => one.charCodeAt(0))
    expect(isPicture(bytes('\x89PNG\r\n\x1a\n\0\0\0\r'))).toBe(true)
    expect(isPicture(bytes('\xff\xd8\xff\xe0\0\x10JFIF\0\x01'))).toBe(true)
    expect(isPicture(bytes('RIFF\x10\0\0\0WEBP'))).toBe(true)
    expect(isPicture(bytes('RIFF\x10\0\0\0WAVE'))).toBe(false)
    expect(isPicture(bytes('BM\0\0\0\0\0\0\0\0\0\0'))).toBe(false)
    expect(isPicture(bytes(''))).toBe(false)
  })
})
