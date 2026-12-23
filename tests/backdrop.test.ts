// The backdrop of a play of two (src/engine/backdrop.ts): what 2P's band is when its own header is not to be had.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Backdrop } from '../src/engine/backdrop'
import type { StageSource } from '../src/engine/stage-files'

// A stage file is its name here, and its picture too.
vi.mock('../src/engine/otanim', async (original) => ({
  ...(await original<typeof import('../src/engine/otanim')>()),
  readOtanim: async (bytes: Uint8Array) => {
    if (new TextDecoder().decode(bytes).startsWith('cut')) throw new Error('the file ends early')
    return { premultiplied: false, view: [0, 0, 1, 1], unit: 1, picture: bytes, parts: [], clips: [] }
  },
}))

let warned: string[] = []
beforeEach(() => {
  warned = []
  vi.spyOn(console, 'warn').mockImplementation((what: string) => void warned.push(what))
  vi.stubGlobal('createImageBitmap', async (blob: Blob) => {
    const name = await blob.text()
    if (name.startsWith('unreadable')) throw new DOMException('The source image could not be decoded.', 'InvalidStateError')
    return { width: 4, height: 4, name }
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const [HEADER, THROWN, HEADER_2P, THROWN_2P] = [0, 10, 12, 13]

/** A set of a header and what a drumroll throws; `second`: what the file of 2P's header is, if there is one. */
async function backdropOf(second?: string): Promise<{ backdrop: Backdrop; picture: (slot: number) => string | undefined }> {
  const source: StageSource = Object.assign(
    async (name: string) => {
      const body = name === 'header/sea_2p' ? second : name
      if (body === undefined) throw new Error('404')
      return new TextEncoder().encode(body)
    },
    { choose: async () => ({ header: 'sea', renda: 'fish' }), knows: async () => true },
  )
  const backdrop = await Backdrop.load(source, undefined, undefined, true)
  return { backdrop, picture: (slot) => (backdrop['files'][slot]?.texture.source.resource as { name: string } | undefined)?.name }
}

describe("2P's band", () => {
  it('is its own header where the set has one', async () => {
    const { picture } = await backdropOf('header/sea_2p')
    expect([HEADER, HEADER_2P, THROWN, THROWN_2P].map(picture)).toEqual(['header/sea', 'header/sea_2p', 'renda/fish', 'renda/fish'])
    expect(warned).toEqual([])
  })

  for (const [what, file, told] of [
    ['is not there', undefined, []],
    ['is cut short', 'cut short', ['backdrop header/sea_2p:']],
    ['has a picture that cannot be read', 'unreadable', ['backdrop header/sea_2p:']],
  ] as const)
    it(`is 1P's where its own ${what}`, async () => {
      const { backdrop, picture } = await backdropOf(file)
      expect([HEADER, HEADER_2P, THROWN, THROWN_2P].map(picture)).toEqual(['header/sea', 'header/sea', 'renda/fish', 'renda/fish'])
      for (const slot of [HEADER, HEADER_2P, THROWN, THROWN_2P]) expect(backdrop.view.children).toContain(backdrop['files'][slot]?.view)
      expect(warned).toEqual(told)
    })
})
