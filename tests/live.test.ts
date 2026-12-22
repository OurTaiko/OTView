// A live play of the core: judged from presses, started from the middle, left to itself and taken
// back, and its sounds known ahead when it is.

import { describe, expect, it } from 'vitest'
import { parse } from '../src/chart'
import { Core, Judgment } from '../src/engine/core'

/** 120 BPM: a measure is two seconds; notes on every half second from 0. */
const chart = (body: string) => `TITLE:t\nBPM:120\nOFFSET:0\nCOURSE:Oni\nLEVEL:5\nBALLOON:5\n#START\n${body}\n#END\n`
const plain = chart('1111,\n1212,\n1111,\n1111,')
const branched = chart(
  ['1111,', '#BRANCHSTART p,50,90', '#N', '1000,', '#E', '1010,', '#M', '1111,', '#BRANCHSTART p,50,90', '#N', '1000,', '#E', '1010,', '#M', '1111,', '#BRANCHEND', '1111,'].join('\n'),
)

async function live(text: string, from: number | null, auto = false, before = 0): Promise<Core> {
  const core = await Core.open({ text, course: 'Oni' })
  core.attempt({ from, before, auto, rate: 1 }, from === null ? core.info.begin : from - 2)
  return core
}

describe('a live play', () => {
  it('judges presses at their own times, a little before the frame that was drawn', async () => {
    const core = await live(plain, null)
    core.advance(0.51)
    expect(core.press(false, 0.505)).toMatchObject([{ note: 1, judgment: Judgment.Good, offsetMs: expect.closeTo(5, 6) as number }])
    core.advance(0.96)
    expect(core.press(false, 0.95)).toMatchObject([{ note: 2, judgment: Judgment.Ok }])
    expect(core.standing()).toMatchObject({ good: 1, ok: 1, bad: 1 })
    core.advance(20)
    expect(core.standing()).toMatchObject({ good: 1, ok: 1, bad: 14, clear: false })
  })

  it('passes over what is before the place it starts from, and does not show it', async () => {
    const core = await live(plain, 4)
    expect(core.frame(2.1).notes.map((note) => note.index)).toEqual([8])
    expect(core.frame(3.8).notes.map((note) => note.index)).toEqual([11, 10, 9, 8])
    core.advance(3.99)
    expect(core.standing().bad).toBe(0)
    core.advance(4)
    expect(core.press(false, 4)).toMatchObject([{ note: 8, judgment: Judgment.Good }])
  })

  it('has the branches before that on the route given, and judges the later ones', async () => {
    const core = await live(branched, 3.9, true, 2)
    core.advance(3.9)
    expect(core.frame(3.9).route).toBe(2)
    // Nothing pressed until the second branch is decided: the lowest route.
    const alone = await live(branched, 1.9, false, 2)
    alone.advance(9)
    expect(alone.frame(9).route).toBe(0)
  })

  it('knows what it will make heard only while it is left to itself', async () => {
    const core = await live(plain, null)
    core.advance(0.6)
    core.press(false, 0.6)
    expect(core.rest()).toEqual([])
    core.setAuto(true)
    const drum = core.rest().filter(({ sound }) => sound < 2)
    expect(drum[0]).toEqual({ time: 1, sound: 0 })
    expect(drum).toHaveLength(14)
    expect(core.press(false, 0.7)).toEqual([])
    core.advance(3.1)
    core.setAuto(false)
    expect(core.rest()).toEqual([])
    core.advance(20)
    expect(core.standing()).toMatchObject({ good: 5, ok: 0, bad: 11 })
  })

  it('is over when the play is set somewhere', async () => {
    const core = await live(plain, null)
    core.seek(20)
    expect(core.auto).toBe(true)
    expect(core.standing()).toMatchObject({ good: 16, bad: 0 })
  })
})

it('takes a chart that is read already as it is', async () => {
  const read = parse(plain, 'Oni')
  const core = await Core.open({ text: '', course: '', read })
  expect(core.info).toEqual((await Core.open({ text: plain, course: 'Oni' })).info)
})
