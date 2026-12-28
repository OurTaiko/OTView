import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Sound } from '../src/engine/core'
import { Transport } from '../src/engine/transport'

// What the transport puts on the audio clock, told by contexts that only write it down.

type Sung = { name: string; at: number; until: number }
let sung: Sung[] = []

class Param {
  value = 1
  setValueAtTime() {}
  linearRampToValueAtTime() {}
  cancelScheduledValues() {}
}
class Source {
  buffer: { name: string } | null = null
  playbackRate = new Param()
  onended: (() => void) | null = null
  private told: Sung | null = null
  connect() {}
  disconnect() {}
  start(at: number) {
    this.told = { name: this.buffer?.name ?? '', at, until: Infinity }
    sung.push(this.told)
  }
  stop(at = 0) {
    if (this.told) this.told.until = Math.min(this.told.until, Math.max(at, this.told.at))
  }
}
class Context {
  state = 'running'
  currentTime = 0
  baseLatency = 0
  destination = {}
  createGain = () => ({ gain: new Param(), connect() {}, disconnect() {} })
  createBufferSource = () => new Source()
  startRendering = async () => ({})
  close = async () => {}
}

const DON = 0
const KA = 1
const POP = 2
const ENDING = 4
const COMBO = 1050
const sound = (time: number, sound: number, seat?: 1 | 2): Sound => ({ time, sound, seat })
/** What is heard of what was started, in ms: cut off as it begins, it is not. */
const heard = () => sung.filter(({ at, until }) => until > at).map(({ name, at, until }) => [name, Math.round(at * 1000), until === Infinity ? 'its end' : Math.round(until * 1000)])

function transport(): Transport {
  const made = new Transport(false)
  const buffer = (name: string) => ({ name, duration: 1 }) as unknown as AudioBuffer
  for (const seat of [1, 2] as const) {
    for (const [number, name] of [[DON, 'don'], [KA, 'ka'], [POP, 'pop']] as const) made.setBuffer(number, buffer(name), seat)
    made.setBuffer(ENDING, buffer(`ending ${seat}P`), seat)
    made.setBuffer(COMBO, buffer(`fifty ${seat}P`), seat)
  }
  return made
}

beforeEach(() => {
  sung = []
  vi.stubGlobal('AudioContext', Context)
  vi.stubGlobal('OfflineAudioContext', Context)
  vi.stubGlobal('window', { setInterval: () => 0, clearInterval() {} })
})
afterEach(() => vi.unstubAllGlobals())

const cases: [string, Sound[], unknown[][]][] = [
  ['a don of both at one time is one don', [sound(0.1, DON, 1), sound(0.1, DON, 2)], [['don', 100, 'its end']]],
  ["a don a few ms after the other seat's cuts it off", [sound(0.1, DON, 1), sound(0.106, DON, 2)], [['don', 100, 106], ['don', 106, 'its end']]],
  ['a don and a ka are both heard', [sound(0.1, DON, 1), sound(0.1, KA, 2)], [['don', 100, 'its end'], ['ka', 100, 'its end']]],
  ['balloons popping one after the other share a voice', [sound(0.1, POP, 2), sound(0.15, POP, 1)], [['pop', 100, 150], ['pop', 150, 'its end']]],
  ['combos are called out by a voice for each seat', [sound(0.1, COMBO, 1), sound(0.1, COMBO, 2)], [['fifty 1P', 100, 'its end'], ['fifty 2P', 100, 'its end']]],
  ['each lane has its own ending', [sound(0.1, ENDING, 1), sound(0.1, ENDING, 2)], [['ending 1P', 100, 'its end'], ['ending 2P', 100, 'its end']]],
  ['one who plays alone cuts off his own', [sound(0.1, DON), sound(0.15, DON), sound(0.16, KA)], [['don', 100, 150], ['don', 150, 'its end'], ['ka', 160, 'its end']]],
]

describe('what two seats make heard (AudioBus.OneShot)', () => {
  for (const [what, sounds, expected] of cases) {
    it(`${what}, in a video`, async () => {
      const made = transport()
      made.setSounds(sounds)
      await made.render(0, 1)
      expect(heard()).toEqual(expected)
    })

    it(`${what}, while it plays, from any place and at any rate`, async () => {
      // 60 ms after the call is when what is played begins to be heard.
      for (const [from, rate] of [[0, 1], [0.05, 1], [0, 2]] as const) {
        sung = []
        const made = transport()
        made.setSounds(sounds)
        made.move(from, rate)
        await made.play()
        const due = (ms: unknown) => (typeof ms === 'number' ? Math.round((ms - from * 1000) / rate + 60) : ms)
        expect(heard()).toEqual(expected.map(([name, at, until]) => [name, due(at), due(until)]))
        made.destroy()
      }
    })
  }

  it('is not doubled by presses the page tells of', () => {
    const made = transport()
    made.strike(DON)
    made.strike(DON)
    expect(heard()).toEqual([['don', 0, 'its end']])
  })
})

describe('the chart time (SongClock: only a frame\'s update moves it)', () => {
  let now = 0
  /** Real time goes on, and with it the audio, which is `behind` ms late. */
  const wait = (ms: number, behind = 0) => {
    now += ms
    audio.currentTime = Math.max(0, now - behind) / 1000
  }
  let audio: Context
  beforeEach(() => {
    now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    vi.stubGlobal('AudioContext', class extends Context {
      constructor() {
        super()
        audio = this
      }
    })
  })
  afterEach(() => vi.restoreAllMocks())

  it('is the same however often it is read, until the next tick', async () => {
    const made = transport()
    await made.play()
    for (let frame = 0; frame < 30; frame++) {
      wait(16, 20)
      const time = made.tick()
      wait(1, 20)
      expect([made.time, made.time]).toEqual([time, time])
    }
  })

  it('does not go back when ticks come close together while the audio is late', async () => {
    const made = transport()
    await made.play()
    for (let frame = 0; frame < 30; frame++) {
      wait(16)
      made.tick()
    }
    let last = made.time
    for (let i = 0; i < 100; i++) {
      wait(0.1, 40)
      expect(made.tick()).toBeGreaterThanOrEqual(last)
      last = made.time
    }
  })

  it('stands until what was started is heard, then goes with the audio', async () => {
    const made = transport()
    made.move(2)
    await made.play()
    wait(40)
    expect(made.tick()).toBe(2)
    wait(40)
    expect(made.tick()).toBeCloseTo(2.02, 6)
    wait(40)
    expect(made.tick()).toBeCloseTo(2.06, 6)
  })

  it('waits for the speakers too, however late they are', async () => {
    const made = transport()
    audio.baseLatency = 0.04
    await made.play()
    for (const [ms, time] of [[90, 0], [20, 0.01], [20, 0.03]]) {
      wait(ms)
      expect(made.tick()).toBeCloseTo(time, 6)
    }
  })

  it('is told for an event between two ticks', async () => {
    const made = transport()
    await made.play()
    wait(100)
    made.tick()
    wait(10)
    expect(made.timeAt(105)).toBeCloseTo(0.045, 6)
    expect(made.time).toBeCloseTo(0.04, 6)
  })
})
