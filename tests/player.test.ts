// The player itself (src/engine/player.ts), with a renderer, a page and an audio clock that do
// nothing: which of several charts asked for is shown, and how two seats are laid and heard.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Don } from '../src/engine/don'
import { Player } from '../src/engine/player'
import { comboVoice, secondPictures } from '../src/engine/skin-files'

vi.mock('pixi.js', async (original) => {
  const pixi = await original<typeof import('pixi.js')>()
  class Application {
    stage = new pixi.Container()
    renderer = { resolution: 1 }
    canvas = document.createElement('canvas')
    async init() {}
    destroy() {}
  }
  return { ...pixi, Application }
})

const skin = join(__dirname, '../skin')
/** What the skin's server does with a file: null for as it is there. */
let answer: (name: string) => Promise<Response | null> | null = () => null
let asked: string[] = []

/** An element that takes whatever is done to it. */
const element = (): unknown => ({ classList: { add() {}, toggle() {} }, style: {}, append() {}, prepend() {}, getContext: () => context, width: 0, height: 0 })
const context = { measureText: () => ({ width: 10, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 10 }), getImageData: () => ({ data: [] }), fillText() {}, fillRect() {}, clearRect() {} }

class Audio {
  state = 'running'
  currentTime = 0
  destination = {}
  createGain = () => ({ gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} }, connect() {}, disconnect() {} })
  createBufferSource = () => ({ playbackRate: { value: 1 }, connect() {}, disconnect() {}, start() {}, stop() {} })
  decodeAudioData = async (bytes: ArrayBuffer) => ({ duration: 1, bytes })
  resume = async () => {}
  close = async () => {}
}

beforeEach(() => {
  answer = () => null
  asked = []
  vi.stubGlobal('document', { createElement: element, fonts: { check: () => true, load: async () => [] } })
  vi.stubGlobal('window', { devicePixelRatio: 1, setInterval: () => 0, clearInterval() {}, addEventListener() {}, removeEventListener() {} })
  vi.stubGlobal('requestAnimationFrame', () => 0)
  vi.stubGlobal('cancelAnimationFrame', () => {})
  vi.stubGlobal('CanvasRenderingContext2D', class {})
  vi.stubGlobal('AudioContext', Audio)
  vi.stubGlobal('createImageBitmap', async () => ({ width: 64, height: 64, close() {} }))
  vi.stubGlobal('fetch', async (url: string) => {
    const name = url.replace('https://a/skin/', '')
    asked.push(name)
    return (await answer(name)) ?? new Response(name.startsWith('https:') ? 'a song' : readFileSync(join(skin, name)))
  })
})
afterEach(() => vi.unstubAllGlobals())

const made = () => Player.create(element() as HTMLElement, { assets: 'https://a/', stage: false })
/** 120 BPM: a measure is two seconds, and the notes begin at 0. */
const course = (name: string, notes: string) => `COURSE:${name}\nLEVEL:8\nBALLOON:30\n#START\n${notes}#END\n`
const text = (title: string, second = '1111,\n') => `TITLE:${title}\nBPM:120\nOFFSET:0\n${course('Oni', '1111,\n1111,\n')}${course('Hard', second)}`
const one = (title: string) => ({ text: text(title), course: 'Oni' })
const two = (title: string, second?: string) => ({ text: text(title, second), course: 'Oni', second: { course: 'Hard' } })
const isSecond = (name: string) => secondPictures.some((picture) => name.endsWith(picture))
const outcomes = async (...asked: Promise<{ title: string }>[]) =>
  (await Promise.allSettled(asked)).map((result) => (result.status === 'fulfilled' ? result.value.title : (result.reason as Error).name))

describe('of several charts asked for at once', () => {
  it('the last is shown, whatever was asked with and is waited for', async () => {
    const asks = {
      'two seats twice': (player: Player) => [player.replace(two('a')), player.replace(two('b'))],
      'one seat after two': (player: Player) => [player.replace(two('a')), player.replace(one('b'))],
      'two seats after one': (player: Player) => [player.replace(one('a')), player.replace(two('b'))],
      'opened after replaced': (player: Player) => [player.replace(two('a')), player.open(two('b'))],
      'replaced after opened': (player: Player) => [player.open(two('a')), player.replace(two('b'))],
      'opened twice': (player: Player) => [player.open(two('a')), player.open(one('b'))],
    }
    for (const [what, ask] of Object.entries(asks))
      for (const opened of [true, false]) {
        const player = await made()
        if (opened) await player.open(one('first'))
        const told = await outcomes(...ask(player))
        // (One lane in the place of another waits for nothing: it was shown before the last was.)
        const first = opened && what === 'two seats after one' ? 'a' : 'AbortError'
        expect([what, opened, told]).toEqual([what, opened, [first, 'b']])
        expect([what, player.state.info?.title]).toEqual([what, 'b'])
        player.destroy()
      }
  })

  it('one that cannot be read takes nothing from the one before it', async () => {
    const player = await made()
    await player.open(one('first'))
    const told = await outcomes(player.replace(two('a')), player.replace({ text: 'nothing', course: 'Oni' }))
    expect([told[0], player.state.info?.title]).toEqual(['a', 'a'])
    expect(told[1]).not.toBe('AbortError')
  })
})

describe('a chart for two that cannot have the pictures of the second', () => {
  it('leaves the one shown as it is', async () => {
    const player = await made()
    await player.open({ ...one('first'), files: { music: { urls: ['https://a/first.ogg'] } } })
    await player['arriving']
    const before = player.state
    answer = async (name) => (isSecond(name) ? new Response(null, { status: 404 }) : null)
    const files = { music: { urls: ['https://a/other.ogg'] } }
    for (const show of [player.open({ ...two('other'), files }), player.replace(two('other'))]) await expect(show).rejects.toThrow('404')
    expect(player.state).toEqual(before)
    // And nothing of the other was fetched, which would have stopped the first's.
    expect(asked.filter((name) => name.endsWith('.ogg') && name.startsWith('https:'))).toEqual(['https://a/first.ogg'])
    answer = () => null
    expect((await player.open(two('other'))).title).toBe('other')
  })
})

describe('two seats', () => {
  const don = (): Don => ({ canvas: element() as HTMLCanvasElement, running: 'Normal', has: () => true, setMotion() {}, setBpm() {}, draw: () => false, jumped() {}, resize() {} })

  it("have 2P's Don at rest when somebody sits there again", async () => {
    const player = await made()
    player.setDon(don())
    player.setDon(don(), 2)
    await player.open(two('a', '7008,\n'))
    const actor = player['dons'].get(2)!
    const state = { time: 0.5, beat: 1, bpm: 120, gogo: false, clear: false, full: false, combo: 0, ballBroken: false }
    actor.judged({ judgment: 3, missed: false, kind: 7, popped: false, end: 1.5 }, state)
    actor.update(state)
    const holds = () => actor['figure']['holding']
    expect(holds()).toBe(true)
    await player.replace(one('b'))
    await player.replace(two('c'))
    expect(holds()).toBe(false)
    // Nor does it take the balloon up again.
    actor.update(state)
    expect(holds()).toBe(false)
  })

  it('are called out by a voice each', async () => {
    const player = await made()
    const set = vi.spyOn(player['transport'], 'setBuffer')
    const notes = '1111111111111111,\n'.repeat(4)
    await player.open({ text: `TITLE:t\nBPM:120\nOFFSET:0\n${course('Oni', notes)}${course('Hard', notes)}`, course: 'Oni', second: { course: 'Hard' } })
    await player['hearing']
    const file = (seat: 1 | 2) => readFileSync(join(skin, 'Sounds', comboVoice(50, seat)!))
    expect(file(1).equals(file(2))).toBe(false)
    for (const seat of [1, 2] as const) {
      const buffer = set.mock.calls.find((call) => call[0] === 1050 && call[2] === seat)?.[1] as unknown as { bytes: ArrayBuffer }
      expect(file(seat).equals(Buffer.from(buffer.bytes))).toBe(true)
    }
  })

  it("have 1P's notes over 2P's, the texts over the notes, and 2P's change of level under 1P's cover", async () => {
    const player = await made()
    await player.open(two('a'))
    const [first, second] = player['views'].map(({ lane }) => lane)
    const middle = player['middle'].children
    const order = [first.low, first.level, second.low, second.level, second.notes, first.notes, first.words, second.words, first.high, second.high]
    expect(order.map((layer) => middle.indexOf(layer)), 'back to front').toEqual(order.map((_, i) => i))
    // Alone, the sign is over the cover's edge.
    await player.replace(one('b'))
    const [{ lane }] = player['views']
    expect([lane.low, lane.notes, lane.words, lane.high, lane.level].map((layer) => middle.indexOf(layer))).toEqual([0, 1, 2, 3, 4])
  })
})
