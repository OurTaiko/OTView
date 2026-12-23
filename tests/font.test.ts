import { afterEach, describe, expect, it, vi } from 'vitest'
import { canListFonts, fontsOf, systemFonts } from '../src/ui/font'

afterEach(() => vi.unstubAllGlobals())

describe('a font of the visitor’s own', () => {
  it('is named as a CSS string, whatever is in its name', () => {
    expect(fontsOf('Noto Sans')).toEqual({ title: '"Noto Sans"', numbers: '"Noto Sans"', lyrics: '"Noto Sans"' })
    expect(fontsOf('a"b\\c').title).toBe('"a\\"b\\\\c"')
  })

  it('is one of the system’s families, each once', async () => {
    vi.stubGlobal('window', { queryLocalFonts: async () => [{ family: 'B' }, { family: 'A' }, { family: 'B' }] })
    expect(canListFonts()).toBe(true)
    expect(await systemFonts()).toEqual(['A', 'B'])
  })

  it('is not listed where the visitor or the browser says no', async () => {
    vi.stubGlobal('window', { queryLocalFonts: async () => Promise.reject(new DOMException('no', 'NotAllowedError')) })
    expect(await systemFonts()).toEqual([])
    vi.stubGlobal('window', {})
    expect(canListFonts()).toBe(false)
    expect(await systemFonts()).toEqual([])
  })
})
