// A play that is judged outside, as the core shows it: brought on with the clock, its earlier notes
// not there, and its sounds known ahead only when it is left to itself.

import { describe, expect, it } from 'vitest'
import { parse, type TaikoChart } from 'tjaparser'
import { Core, Judgment, type OutsidePlay } from '../src/engine/core'
import { PlaySession } from '../src/play'

/** 120 BPM: a measure is two seconds; notes on every half second from 0. */
const text = 'TITLE:t\nBPM:120\nOFFSET:0\nCOURSE:Oni\nLEVEL:5\n#START\n1111,\n1212,\n1111,\n1111,\n#END\n'

type Guest = OutsidePlay & { auto: boolean; reached: number }

/** The plainest play there can be: nobody presses, or the chart plays itself all along. */
function guest(chart: TaikoChart, from: number | null, auto: boolean, at: number): Guest {
  const opened = () => (from === null ? PlaySession.create(chart, undefined, 1) : PlaySession.practiceAt(chart, from, undefined, 1))
  const play: Guest = {
    session: opened(),
    from,
    auto,
    reached: at,
    advance(time) {
      play.reached = Math.max(play.reached, time)
      return play.session.advance(time, play.auto)
    },
    again() {
      const session = opened()
      session.advance(play.reached, play.auto)
      return session
    },
  }
  play.advance(at)
  return play
}

async function shown(from: number | null, auto = false) {
  const read = parse(text, 'Oni')
  const core = await Core.open({ text: '', course: '', read })
  const play = guest(read, from, auto, from === null ? core.info.begin : from - 2)
  core.show(play)
  return { core, play }
}

describe('a play judged outside', () => {
  it('is brought on by the core, and what it judged by itself is told as the picture takes it', async () => {
    const { core, play } = await shown(null)
    expect(core.outside).toBe(play)
    expect(core.advance(0.2).judged).toMatchObject([{ note: 0, judgment: Judgment.Bad, missed: true, hits: 0 }])
    const [, judged] = play.session.hit(false, 0.505)
    expect(core.told(judged)).toMatchObject([{ note: 1, judgment: Judgment.Good, offsetMs: expect.closeTo(5, 6) as number }])
    expect(core.frame(0.51)).toMatchObject({ good: 1, bad: 1, combo: 1 })
    expect(core.at).toBe(0.2)
    core.advance(20)
    expect(core.standing()).toMatchObject({ good: 1, bad: 15, clear: false })
  })

  it('does not show what is before the place it starts from', async () => {
    const { core } = await shown(4)
    expect(core.frame(2.1).notes.map((note) => note.index)).toEqual([8])
    expect(core.frame(3.8).notes.map((note) => note.index)).toEqual([11, 10, 9, 8])
  })

  it('has its sounds known ahead only while it is left to itself', async () => {
    const { core, play } = await shown(null)
    core.advance(0.6)
    expect(core.auto).toBe(false)
    expect(core.rest()).toEqual([])
    play.auto = true
    expect(core.auto).toBe(true)
    const drum = core.rest().filter(({ sound }) => sound < 2)
    expect(drum[0]).toEqual({ time: 1, sound: 0, seat: 1 })
    expect(drum).toHaveLength(14)
  })

  it('is gone when the chart is set somewhere: that plays itself again', async () => {
    const { core } = await shown(null)
    core.seek(20)
    expect(core.outside).toBe(null)
    expect(core.auto).toBe(true)
    expect(core.standing()).toMatchObject({ good: 16, bad: 0 })
  })
})

it('takes a chart that is read already as it is', async () => {
  const core = await Core.open({ text: '', course: '', read: parse(text, 'Oni') })
  expect(core.info).toEqual((await Core.open({ text, course: 'Oni' })).info)
})
