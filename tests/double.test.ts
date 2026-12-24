// Two seats on one core. tests/double/ holds plays for two made in the game (OurTaikoPlay
// 05c0c889, Play.Double): the charts, each seat's recorded play, and in game.json what the game
// had at some chart times: [time, 1P, 2P, the kusudama], a seat as [score, combo, 良, 可, 不可,
// drumroll hits, gauge points of 10000, route] and the kusudama as [hits, hits needed, broken at].

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { parse } from 'tjaparser'
import type { TaikoChart } from 'tjaparser/chart'
import { Core, Kind, type Open, type Seat, type Second } from '../src/engine/core'
import { PlaySession } from '../src/play'
import { handPartners } from '../src/play/partners'

type SeatRow = [number, number, number, number, number, number, number, string]
type Shot = [number, SeatRow, SeatRow, [number, number, number | null] | null]
type Game = { name: string; courses: [string, string]; end: number; shots: Shot[] }

const folder = join(dirname(fileURLToPath(import.meta.url)), 'double')
const file = (name: string) => readFileSync(join(folder, name), 'utf8')
const games = JSON.parse(file('game.json')) as Game[]
const ROUTES = ['Normal', 'Expert', 'Master']

function chartOf(game: Game): Open {
  const [course, other] = game.courses
  return {
    text: file(`${game.name}.tja`),
    course,
    replay: file(`${game.name}-replay-1p.json`),
    second: { course: other, replay: file(`${game.name}-replay-2p.json`) },
  }
}
const mix = games[0]

function rowOf(core: Core, time: number, seat: Seat): SeatRow {
  const { score, combo, good, ok, bad, rolls, gauge, route } = core.frame(time, seat)
  return [score, combo, good, ok, bad, rolls, Math.round(gauge * 1e6) / 100, ROUTES[route]]
}

/** Everything the core says of a time. */
function all(core: Core, time: number) {
  return {
    seats: core.seats.map((seat) => {
      const { hitsOf, ...frame } = core.frame(time, seat)
      return { frame, hits: core.infoOf(seat).notes.map((_, i) => hitsOf(i)), standing: core.standing(seat), measures: core.measures(seat), beat: core.beatAt(time, seat) }
    }),
    ball: core.ball(time),
  }
}

describe.each(games)('a play for two of the game: $name', (game) => {
  const matches = (core: Core, [time, first, second, ball]: Shot) => {
    expect({ time, first: rowOf(core, time, 1), second: rowOf(core, time, 2) }).toEqual({ time, first, second })
    // (The game's table names its one ball before it is struck too.)
    if (!ball || ball[0] === 0) return expect(core.ball(time)).toBe(null)
    const { hits, required, brokenAt } = core.ball(time)!
    expect([time, hits, required]).toEqual([time, ball[0], ball[1]])
    if (ball[2] === null) expect(brokenAt).toBe(null)
    else expect(brokenAt).toBeCloseTo(ball[2], 6)
  }

  it('comes to what the game had, played through', async () => {
    const core = await Core.open(chartOf(game))
    expect(core.seats).toEqual([1, 2])
    let time = core.info.begin
    for (const shot of game.shots) {
      for (; time < shot[0]; time += 1 / 60) core.advance(time)
      core.advance(shot[0])
      matches(core, shot)
    }
  })

  it('comes to it when set there', async () => {
    const core = await Core.open(chartOf(game))
    for (const shot of [...game.shots].reverse()) {
      core.seek(shot[0])
      matches(core, shot)
    }
  })

  it('ends when the game does, each seat with its own result', async () => {
    const core = await Core.open(chartOf(game))
    expect(core.info.end).toBeCloseTo(game.end, 6)
    expect(core.infoOf(2).end).toBe(core.info.end)
    core.timeline()
    const [, first, second] = game.shots[game.shots.length - 1]
    for (const [seat, row] of [[1, first], [2, second]] as const) {
      const { score, good, ok, bad, rolls } = core.result(seat)!
      expect([score, good, ok, bad, rolls]).toEqual([row[0], row[2], row[3], row[4], row[5]])
    }
  })
})

describe('what two seats make heard', () => {
  it('has each seat its presses, and the kusudama breaking once', async () => {
    const core = await Core.open(chartOf(mix))
    const heard = core.timeline()
    for (const seat of core.seats) expect(heard.filter((sound) => sound.seat === seat && sound.sound < 2).map(({ time }) => time).sort((a, b) => a - b)).toEqual(core.presses(seat).map(({ time }) => time).sort((a, b) => a - b))
    const { brokenAt, brokenBy } = (core.seek(20), core.ball(20)!)
    const broken = heard.filter(({ sound }) => sound === 3)
    expect(broken).toHaveLength(1)
    expect(broken[0].seat).toBe(brokenBy)
    expect(Math.abs(broken[0].time - brokenAt!)).toBeLessThan(1 / 100)
    // 2P's balloon, and 1P's kusudama that 2P has none for.
    expect(heard.filter(({ sound }) => sound === 2).map(({ seat }) => seat)).toEqual([2, 1])
    for (let i = 1; i < heard.length; i++) expect(heard[i].time).toBeGreaterThanOrEqual(heard[i - 1].time)
  })

  it('tells who judged what, and which hit broke the ball', async () => {
    const core = await Core.open(chartOf(mix))
    core.seek(17.9)
    const { judged, presses } = core.advance(20)
    expect(new Set(judged.map(({ seat }) => seat))).toEqual(new Set([1, 2]))
    expect(presses.filter(({ seat }) => seat === 2)).toHaveLength(core.presses(2).filter(({ time }) => time > 17.9 && time <= 20).length)
    const popped = judged.filter((event) => event.popped)
    expect(popped).toHaveLength(1)
    expect(core.infoOf(popped[0].seat).notes[popped[0].note].kind).toBe(Kind.Kusudama)
  })
})

/** 120 BPM: a measure is two seconds, and the notes begin at 0. */
const head = (course: string, balloon: string) => `COURSE:${course}\nLEVEL:8\nBALLOON:${balloon}\n#START\n`
const songOf = (first: string, second: string) => `TITLE:t\nBPM:120\nOFFSET:0\n${first}#END\n${second}#END\n`
const record = (inputs: [number, number][]) => JSON.stringify({ version: 1, audio_offset_ms: 0, visual_offset_ms: 0, inputs })
/** Dons, evenly from one time to another, in ms. */
const dons = (count: number, from: number, to: number): [number, number][] => Array.from({ length: count }, (_, i) => [from + ((to - from) * i) / Math.max(1, count - 1), 1])

describe('a play for two comes to the same however it is brought on', () => {
  const ball = '9000000000000008,\n'
  const branchy = songOf(
    head('Oni', '1,7,12,30,4,9') + `1111,\n${ball}#BRANCHSTART p,50,90\n#N\n${ball}#E\n${ball}#M\n9000000800001000,\n#BRANCHEND\nA0B0,\n${ball}`,
    head('Hard', '10,3,8,5,1,2') + `#BRANCHSTART r,1,40\n#N\n1212,\n${ball}${ball}#E\n1212,\n${ball}0000,\n#M\n1212,\n5008,\n${ball}#BRANCHEND\nB0A0,\n${ball}`,
  )
  const texts: [string, string, string, string, string, string][] = [
    ["the game's chart", file('mix.tja'), 'Oni', 'Oni', file('mix-replay-1p.json'), file('mix-replay-2p.json')],
    ['one with branches and uneven balls', branchy, 'Oni', 'Hard', record(dons(90, 0, 11000)), record(dons(60, 10, 10500))],
  ]
  for (const [name, text, course, other, one, two] of texts) {
    for (const [first, second] of [[one, two], [one, null], [null, two], [null, null]]) {
      it(`${name}, 1P ${first ? 'recorded' : 'by itself'} and 2P ${second ? 'recorded' : 'by itself'}`, async () => {
        const open = () => Core.open({ text, course, replay: first, second: { course: other, replay: second } })
        const [fine, coarse, sought] = await Promise.all([open(), open(), open()])
        const { begin, end } = fine.info
        let broken = 0
        let at = begin
        for (let time = begin; time < end; time += 0.731) {
          for (; at < time; at += 1 / 144) fine.advance(at)
          fine.advance(time)
          coarse.advance(time)
          sought.seek(time)
          const here = all(fine, time)
          expect(all(coarse, time)).toEqual(here)
          expect(all(sought, time)).toEqual(here)
          if (here.ball?.brokenAt != null) broken++
        }
        expect(broken).toBeGreaterThan(0)
        // And so what the whole play comes to, found on the way to its sounds.
        fine.timeline()
        sought.seek(end)
        for (const seat of fine.seats) expect({ ...fine.result(seat), gogos: [] }).toEqual(sought.standing(seat))
      })
    }
  }
})

describe('the shared kusudama', () => {
  const text = songOf(head('Oni', '3') + '9000000000000008,\n1,\n', head('Hard', '4') + '9000000000000008,\n1,\n')
  const open = (first: [number, number][], second: [number, number][]) =>
    Core.open({ text, course: 'Oni', replay: record(first), second: { course: 'Hard', replay: record(second) } })

  it('is not broken by one hit too few', async () => {
    const core = await open(dons(4, 100, 400), dons(2, 150, 350))
    core.seek(1)
    expect(core.ball(1)).toEqual({ hits: 6, required: 7, remaining: 1, firstAt: 0.1, lastAt: 0.4, brokenAt: null, brokenBy: null, rolling: true })
    expect(core.frame(1).notes.find(({ index }) => index === 0)).toMatchObject({ struck: true, hits: 4 })
    expect(core.frame(1, 2).notes.find(({ index }) => index === 0)).toMatchObject({ struck: true, hits: 2 })
    core.seek(1.9)
    expect(core.ball(1.9)).toMatchObject({ remaining: 1, rolling: false })
    expect(core.timeline().filter(({ sound }) => sound === 3)).toEqual([])
  })

  it('is broken by the last hit for both, whose later dons do nothing', async () => {
    const core = await open(dons(4, 100, 400), [...dons(3, 150, 450), [600, 1]])
    core.seek(1)
    expect(core.ball(1)).toMatchObject({ hits: 7, brokenAt: 0.45, brokenBy: 2, rolling: false })
    expect([core.frame(1).rolls, core.frame(1, 2).rolls]).toEqual([4, 3])
    expect(core.frame(1).notes.map(({ index }) => index)).toEqual([1])
  })

  it('takes two hits at one time 1P first', async () => {
    const [six, last] = [dons(3, 100, 300), [400, 1] as [number, number]]
    const core = await open([...six, last], [...six, last])
    core.seek(1)
    expect(core.ball(1)).toMatchObject({ hits: 7, brokenAt: 0.4, brokenBy: 1 })
    expect([core.frame(1).rolls, core.frame(1, 2).rolls]).toEqual([4, 3])
  })

  it('is a balloon where the other seat has none, and the chart given stays as it was', async () => {
    const alone = songOf(head('Oni', '3') + '9000000000000008,\n1,\n', head('Hard', '4') + '1,\n1,\n')
    const read = parse(alone, 'Oni')
    const two = await Core.open({ text: alone, course: 'Oni', read, second: { course: 'Hard' } })
    expect(two.info.notes[0].kind).toBe(Kind.Balloon)
    two.seek(3)
    expect(two.ball(3)).toBe(null)
    expect(two.timeline().filter(({ sound }) => sound === 2 || sound === 3)).toMatchObject([{ sound: 2, seat: 1 }])
    const one = await Core.open({ text: alone, course: 'Oni', read })
    expect(one.info.notes[0].kind).toBe(Kind.Kusudama)
    one.seek(3)
    expect(one.ball(3)).toMatchObject({ hits: 3, required: 3, brokenBy: 1 })
    expect(one.info.hash).toBe(two.info.hash)
  })
})

describe('a remote match', () => {
  const ball = '9000000000000008,\n'
  // Kusudama in both and in only one, partner notes, branches that part (2P's on the big rolls alone), and 2P's song over long before 1P's.
  const text = songOf(
    head('Oni', '4,7,12,30,4,9') + `A0B0,\n${ball}#BRANCHSTART p,50,90\n#N\n${ball}#E\n${ball}#M\n9000000800001000,\n#BRANCHEND\nA0B0,\n5008,\n${ball}1111,\n7008,\n${ball}`,
    head('Hard', '5,3,8,5,1,2') + `B0A0,\n${ball}#BRANCHSTART R,1,40\n#N\n1212,\n#E\n${ball}#M\n5008,\n#BRANCHEND\nB0A0,\n1212,\n`,
  )
  /** What the core says of one seat at a time, as if it were the only one; and what of that is not how a kusudama is shown. */
  const one = (core: Core, time: number, seat: Seat) => {
    const { hitsOf, ...frame } = core.frame(time, seat)
    return { frame, hits: core.infoOf(seat).notes.map((_, i) => hitsOf(i)), standing: core.standing(seat), measures: core.measures(seat), beat: core.beatAt(time, seat), ball: core.ball(time) }
  }
  const played = ({ frame, ball: _, ...rest }: ReturnType<typeof one>) => ({ ...rest, frame: { ...frame, notes: frame.notes.map((note) => ({ ...note, struck: false })) } })
  const records = [record(dons(90, 0, 17000)), record(dons(60, 10, 10500))] as const
  for (const [first, second] of [[records[0], records[1]], [records[0], null], [null, records[1]], [null, null]]) {
    for (const rate of [1, 1.5]) {
      it(`has each seat as it is alone, 1P ${first ? 'recorded' : 'by itself'} and 2P ${second ? 'recorded' : 'by itself'}, rate ${rate}`, async () => {
        const open = () => Core.open({ text, course: 'Oni', replay: first, rate, remote: true, second: { course: 'Hard', replay: second } })
        const single = (remote?: boolean) =>
          Promise.all([Core.open({ text, course: 'Oni', replay: first, rate, remote }), Core.open({ text, course: 'Hard', replay: second, rate, remote })])
        const [both, sought, balloons, kusudamas] = await Promise.all([open(), open(), single(true), single()])
        const { begin, end } = both.info
        expect(end).toBe(balloons[0].info.end)
        expect(end).toBeGreaterThan(balloons[1].info.end + 5)
        const balls = [0, 0]
        let at = begin
        for (let time = begin; time < end; time += 0.373) {
          for (; at < time; at += 1 / 60) both.advance(at)
          both.advance(time)
          sought.seek(time)
          for (const i of [0, 1]) {
            const seat = (i + 1) as Seat
            balloons[i].seek(time)
            kusudamas[i].seek(time)
            const alone = one(balloons[i], time, 1)
            expect(alone.ball).toBe(null)
            expect(one(both, time, seat), `seat ${seat} at ${time}`).toEqual(alone)
            expect(one(sought, time, seat), `seat ${seat} set at ${time}`).toEqual(alone)
            // Shown as a kusudama it is the same play.
            const drawn = one(kusudamas[i], time, 1)
            expect(played(alone), `seat ${seat} as a kusudama at ${time}`).toEqual(played(drawn))
            if (drawn.ball) balls[i]++
          }
        }
        expect(balls.every((count) => count > 0)).toBe(true)
        // And what is heard of each, and what each comes to.
        const heard = both.timeline()
        expect(heard.some(({ sound }) => sound === 3)).toBe(false)
        for (const i of [0, 1]) {
          const seat = (i + 1) as Seat
          const alone = balloons[i].timeline()
          const own = heard.filter((sound) => sound.seat === seat)
          expect(own.map(({ sound }) => sound)).toEqual(alone.map(({ sound }) => sound))
          // What is not a recorded press is found to a step of the run through the play.
          own.forEach(({ time }, k) => expect(Math.abs(time - alone[k].time)).toBeLessThanOrEqual(1 / 240 + 1e-9))
          // A balloon bursts where a kusudama would have opened.
          const opened = kusudamas[i].timeline()
          expect(opened.some(({ sound }) => sound === 3)).toBe(true)
          expect(alone).toEqual(opened.map((sound) => (sound.sound === 3 ? { ...sound, sound: 2 } : sound)))
          expect(balloons[i].result()).toEqual(kusudamas[i].result())
          expect({ ...both.result(seat), gogos: [] }).toEqual({ ...balloons[i].result(), gogos: [] })
          expect({ ...both.infoOf(seat), begin, end }).toEqual({ ...balloons[i].info, begin, end })
        }
      })
    }
  }

  it('shows every kusudama as a balloon, each seat its own, and no hands held', async () => {
    const song = songOf(head('Oni', '3') + '9000000000000008,\nA0B0,\n', head('Hard', '5') + '9000000000000008,\nA0B0,\n')
    const read = parse(song, 'Oni')
    const open = (remote?: boolean) =>
      Core.open({ text: song, course: 'Oni', read, remote, second: { course: 'Hard', replay: record(dons(4, 150, 450)) } })
    const [core, local] = await Promise.all([open(true), open()])
    // As one written as a balloon is, its text too.
    const { notes: [seven] } = (await Core.open({ text: song.replaceAll('9', '7'), course: 'Oni' })).info
    expect(core.info.notes[0]).toEqual(seven)
    expect(seven).toMatchObject({ kind: Kind.Balloon, hits: 3 })
    expect(core.infoOf(2).notes[0].kind).toBe(Kind.Balloon)
    // The chart is what it was.
    expect(read.notes[0].kind).toBe(Kind.Kusudama)
    expect(core.info.hash).toBe(local.info.hash)
    expect(core.timeline().filter(({ sound }) => sound === 2 || sound === 3)).toMatchObject([{ sound: 2, seat: 1 }])
    core.seek(1)
    expect(core.ball(1)).toBe(null)
    expect(core.frame(1, 2).notes.find(({ index }) => index === 0)).toMatchObject({ hits: 4, struck: false })
    core.seek(1.95)
    for (const seat of core.seats) expect(core.frame(1.95, seat).notes.some(({ hands }) => hands)).toBe(false)
    // Not said to be remote, they sat at one machine.
    expect(local.info.notes[0].kind).toBe(Kind.Kusudama)
    local.seek(1.95)
    expect(local.ball(1.95)).toMatchObject({ required: 8 })
    for (const seat of local.seats) expect(local.frame(1.95, seat).notes.some(({ hands }) => hands)).toBe(true)
  })

  it('counts its kusudama as big ones at a branch, as it did when played', async () => {
    for (const [condition, routes] of [['R,2,4', [2, 1]], ['RB,4,7', [1, 0]]] as const) {
      const block = `9000000000000008,\n0,\n#BRANCHSTART ${condition}\n#N\n1,\n#E\n11,\n#M\n1111,\n#BRANCHEND\n`
      const song = songOf(head('Oni', '9') + block, head('Hard', '9') + block)
      const [first, second] = [record(dons(6, 100, 900)), record(dons(3, 100, 900))]
      for (const core of [
        await Core.open({ text: song, course: 'Oni', replay: first, remote: true, second: { course: 'Hard', replay: second } }),
        await Core.open({ text: song, course: 'Oni', replay: first, remote: true }),
        await Core.open({ text: song, course: 'Oni', replay: first }),
      ]) {
        core.seek(core.info.end)
        expect(core.seats.map((seat) => core.frame(core.info.end, seat).route)).toEqual(routes.slice(0, core.seats.length))
      }
    }
  })
})

describe('two seats of different charts', () => {
  it('run from the earlier beginning to the later end', async () => {
    const text = `TITLE:t\nBPM:120\nOFFSET:5\n${head('Oni', '')}1111,\n0,\n0,\n1111,\n#END\n${head('Hard', '')}0,\n1111,\n#END\n`
    const core = await Core.open({ text, course: 'Oni', second: { course: 'Hard' } })
    const [first, second] = [core.info, core.infoOf(2)]
    expect(first.begin).toBeCloseTo(first.notes[0].time - 2, 9)
    expect(first.end).toBeCloseTo(first.notes[7].time + 2, 9)
    expect([second.begin, second.end]).toEqual([first.begin, first.end])
    expect(second.notes[3].time).toBeLessThan(first.notes[4].time)
    // The one that is done stands as it is while the other goes on.
    core.seek(first.end)
    expect(core.standing(2)).toMatchObject({ good: 4, bad: 0 })
    expect(core.standing(1)).toMatchObject({ good: 8, bad: 0 })
    core.timeline()
    expect([core.result(1)!.good, core.result(2)!.good]).toEqual([8, 4])
  })

  it('hold hands where both show a partner note', async () => {
    const branch = (n: string, m: string) => `0,\n0,\n#BRANCHSTART p,101,101\n#N\n${n},\n#E\n${n},\n#M\n${m},\n#BRANCHEND\n`
    const text = songOf(head('Oni', '') + `A030,\nA0B0,\n${branch('A0A0', 'A0A0').slice(6)}`, head('Hard', '') + `B0A0,\n1010,\n${branch('B010', '10A0').slice(6)}`)
    const core = await Core.open({ text, course: 'Oni', second: { course: 'Hard' } })
    const hands = (seat: Seat, time: number) => {
      core.seek(time)
      return core.frame(time, seat).notes.filter((note) => note.hands).map(({ index }) => index).sort((a, b) => a - b)
    }
    // Both at 0 (a don with a ka); 1P's big don at 1 is no partner note; nobody faces 1P's at 2 and 3.
    expect([hands(1, -0.1), hands(2, -0.1)]).toEqual([[0], [0]])
    const branched = core.info.notes.flatMap(({ time }, i) => (time >= 4 ? [i] : []))
    const shown = hands(1, 3.9)
    // On the route the other seat shows, only the first of the measure.
    expect(shown.map((i) => core.info.notes[i].time)).toEqual([4])
    expect(branched).toContain(shown[0])
    const alone = await Core.open({ text, course: 'Oni' })
    alone.seek(-0.1)
    expect(alone.frame(-0.1).notes.every((note) => !note.hands)).toBe(true)
  })

  it('hold hands less than a millisecond apart, before and after', () => {
    const chart = (...times: number[]) => ({ notes: times.map((time) => ({ time, partner: true })) }) as unknown as TaikoChart
    const own = chart(1, 2, 3, 4)
    expect([...handPartners(own, chart(0.9991, 2.0009, 2.9989, 4.0011))]).toEqual([[0, [0]], [1, [1]]])
  })

  it('read their own sides where the course has them', async () => {
    const sides = 'TITLE:t\nBPM:120\nCOURSE:Oni\nLEVEL:8\n#START\n1,\n#END\n#START P1\n11,\n#END\n#START P2\n1111,\n#END\n'
    const counts = async (second?: Second, side?: 'single') => {
      const core = await Core.open({ text: sides, course: 'Oni', side, second })
      return core.seats.map((seat) => core.infoOf(seat).notes.length)
    }
    expect(await counts()).toEqual([1])
    expect(await counts({ course: 'Oni' })).toEqual([2, 4])
    expect(await counts({ course: 'Oni', side: 'p1' }, 'single')).toEqual([1, 2])
  })
})

it("a play for two takes no play of the page's own, and one for one has no second seat", async () => {
  const two = await Core.open({ text: file('combo.tja'), course: 'Oni', second: { course: 'Oni' } })
  const session = PlaySession.create(parse(file('combo.tja'), 'Oni'), undefined, 1)
  expect(() => two.show({ session, from: null, auto: true, reached: 0, advance: () => [], again: () => session })).toThrow(/two seats/)
  expect(two.outside).toBe(null)
  const one = await Core.open({ text: file('combo.tja'), course: 'Oni' })
  expect(one.seats).toEqual([1])
  expect(() => one.frame(0, 2)).toThrow(RangeError)
})
