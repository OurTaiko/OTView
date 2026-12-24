// A chart read (tjaparser) and one play of it (src/play: the chart playing itself, or a recorded
// play) brought to any time. Nothing is drawn here. The player asks, once a frame, where the
// notes are and how the play stands, and draws that; it asks once per chart for what will be
// heard, and schedules it on the audio clock.
//
// A play is not a function of time: its score, gauge and branches come from judging in order.
// So going to a time (`seek`) opens the play again and judges it silently up to there, which
// takes well under a frame.
//
// One seat plays, or two together (`Open.second`): 1P and 2P, each its own course, options, route
// and result, on one clock and sharing their kusudama. What is asked of a seat is 1P's unless the
// seat is named. In a remote match (`Open.remote`) they share nothing, and a kusudama has no ball:
// it is told of as the balloon it is shown as.
//
// A play can also be judged outside, by the page (`show`): the core then only asks it on.

import { BranchRoute, NoteKind, type TaikoChart, isAdlib, isKa, isLong } from 'tjaparser/chart'
import * as lines from 'tjaparser/lines'
import * as moji from 'tjaparser/moji'
import * as scroll from 'tjaparser/scroll'
import * as songInfo from 'tjaparser/songInfo'
import {
  Face,
  type Judged as PlayJudged,
  Judgment,
  type Kusudama,
  type Loaded,
  type Pair,
  type PlaySession,
  type SeatJudged,
  type Side,
  load,
  loadRead,
  loadReplay,
  pair,
  play,
  playTogether,
} from '../play'
import type { Seat } from './seat'

export { Judgment }
export type { Seat }

// The game's layout (1920×1080), as far as placing notes needs it: the judge's home, the lane's
// left edge, a note's size.
const JUDGE_X = 618
const JUDGE_Y = 386
const LANE_LEFT = 498
const DESIGN_W = 1920
const NOTE_SIZE = 192
/** Chart seconds before the first note that a play is opened at. */
const LEAD_IN = 2
/** The play is over this long after the last note. */
const END_AFTER = 2
/** The step of the run that finds what will be heard. */
const LISTEN_STEP = 1 / 240

/** A note's kind, as the game numbers them. */
export const Kind = NoteKind

export type ChartNote = { kind: number; time: number; end: number; hits: number; moji: number }

export type ChartInfo = {
  title: string
  subtitle: string
  course: string
  level: number
  /** 0 かんたん … 3 おに, 4 裏; null for a course it does not know. */
  difficulty: number | null
  hash: string
  replay: boolean
  branches: boolean
  /** The chart times the whole play runs between, the same for both seats; the ending is played after `end`. */
  begin: number
  end: number
  /** The 真打 kiwami line (ShinuchiScoring), which the score ranks are shares of. */
  kiwami: number
  /**
   * As they are shown: a kusudama without a ball is a balloon here. Of two seats at one machine
   * that is one the other has none for; in a remote match it is every one.
   */
  notes: ChartNote[]
}

/** A file before a course is chosen: its names, the WAVE it names, the courses with notes (easiest first). */
export type Song = {
  title: string
  subtitle: string
  wave: string
  /** Seconds after the song's start that its movie begins (MOVIEOFFSET). */
  movieOffset: number
  courses: { course: string; difficulty: number; level: number }[]
}

/** A note that got a result, or a hit on a long note. */
export type Judged = {
  seat: Seat
  /** Which of that seat's notes. */
  note: number
  /** 0 良, 1 可, 2 不可, 3 a long note's hit. */
  judgment: number
  missed: boolean
  /** A mine was hit. */
  exploded: boolean
  /** How late the press was, in chart ms. */
  offsetMs: number | null
  /** The seat's hits its long note has had after this step. */
  hits: number
  /** This hit popped the balloon, or broke the kusudama (for both seats, but only the one that did is told). */
  popped: boolean
}
/** A press of the drum; of 1P's where no seat is said. */
export type Press = { ka: boolean; right: boolean; seat?: Seat }
export type Step = { judged: Judged[]; presses: Press[] }

export type Bar = { x: number; y: number; branch: boolean }
export type Shown = {
  index: number
  x: number
  y: number
  tailX: number
  tailY: number
  hits: number
  /** A partner note (手つなぎ) that holds hands: the other seat shows one at its time. */
  hands: boolean
  /** Milliseconds since the window of a note nobody hit passed; −1 for one that was not missed. */
  missedMs: number
  /** A kusudama whose ball was hit, by either seat: the ball is up in its place. */
  struck: boolean
}

/** The kusudama's ball that was hit last, one for the whole play. */
export type Ball = {
  /** The hits of every seat, and how many break it: the counts of those on the routes played. */
  hits: number
  required: number
  remaining: number
  /** The chart times of its first hit, its last and the one that broke it. */
  firstAt: number
  lastAt: number
  brokenAt: number | null
  brokenBy: Seat | null
  /** Whether a seat can still hit it. */
  rolling: boolean
}

/** What a seat's lane shows at a time, in the 1P lane's place, and the play's numbers as they stand. */
export type Frame = {
  score: number
  combo: number
  maxCombo: number
  good: number
  ok: number
  bad: number
  rolls: number
  /** 0–1, and the part of it that clears. */
  gauge: number
  clearLine: number
  clear: boolean
  full: boolean
  /** 0 normal, 1 expert, 2 master: the route played, and the one the lane shows, normal outside the chart's branches. */
  route: number
  laneRoute: number
  gogo: boolean
  gogoStarted: number
  judgeX: number
  judgeY: number
  laneAlpha: number
  bpm: number
  /** 0 at rest, 1 open, 2 angry, 3 closed. */
  face: number
  bars: Bar[]
  /** The notes to draw, the last one first so that the earliest ends on top. */
  notes: Shown[]
  /** The seat's hits so far on a long note, by index. */
  hitsOf(index: number): number
}

/** 0 don, 1 ka, 2 a balloon popping, 3 the kusudama opening, and 1000 + n the combo n called out (the player adds 4 and 5, the ending's sound and voice). The core's are each of a seat. */
export type Sound = { time: number; sound: number; seat?: Seat }

export type Result = {
  score: number
  good: number
  ok: number
  bad: number
  /** Mines hit: like a 不可, they keep a play from a full combo. */
  mines: number
  rolls: number
  maxCombo: number
  gauge: number
  clear: boolean
  hits: number
  early: number
  late: number
  meanMs: number | null
  deviationMs: number | null
  /** The stretches of GOGO on the routes the play takes, as [from, to]. */
  gogos: [number, number][]
}

/**
 * `route` is 0, 1 or 2 for a fixed route and anything else for the chart's own conditions;
 * `rate` is the playback rate the play is judged at. `read`: the chart itself, where the page has
 * read it already; the text is not read again then (nor a `replay` taken: that changes the chart).
 */
export type Open = {
  text: string
  course: string
  side?: Side
  read?: TaikoChart
  replay?: string | null
  route?: number
  rate?: number
  /** 2P, beside the 1P seat that the rest describes. */
  second?: Second
  /**
   * The play is one of a remote match (远程双人), shown alone or with the other's as `second`:
   * every kusudama is shown as a balloon, and the two share nothing. No seat's judging changes.
   */
  remote?: boolean
}
/**
 * The other seat of a play for two, on the same text: its course, and its recorded play (none: it
 * plays itself). Without a `side`, each seat has its own where the course has that (the game's SeatBlocks).
 */
export type Second = { course: string; side?: Side; read?: TaikoChart; replay?: string | null }
export type { Side }

/**
 * A play of the chart that the page judges itself (an editor's trial of it): what the player asks
 * of it to show it. Nothing here says where its judgments come from.
 */
export type OutsidePlay = {
  /** The play as it stands (`otview/play`), of the chart that is shown. */
  readonly session: PlaySession
  /** The notes before this chart time are not shown at all; null for the whole chart. */
  readonly from: number | null
  /** Whether the chart plays itself from here on: only then what will be heard is known ahead. */
  readonly auto: boolean
  /** The furthest it was brought to. */
  readonly reached: number
  /** Brings it on to a time: what that judged. */
  advance(time: number): readonly PlayJudged[]
  /** The same play made again as far as this one is, to be run ahead of it. */
  again(): PlaySession
}

function routeOf(value: number): BranchRoute | undefined {
  return value === 0 || value === 1 || value === 2 ? value : undefined
}

/** A subtitle without the `--` or `++` that says how a song list shows it. */
function plain(subtitle: string): string {
  return subtitle.replace(/^(?:--)+/, '').replace(/^(?:\+\+)+/, '')
}

/** What the one seat of a play judged. */
function told(judged: readonly PlayJudged[]): SeatJudged[] {
  return judged.map((event) => ({ ...event, seat: 0 }))
}

const faces = new Map<Face, number>([
  [Face.Rest, 0],
  [Face.Open, 1],
  [Face.Angry, 2],
  [Face.Closed, 3],
])

function loadedOf(text: string, { course, side, read, replay }: Second): Loaded {
  return replay ? loadReplay(text, course, replay, side) : read ? loadRead(read) : load(text, course, side)
}

/** When a chart's first note is (∞ without one), and when its last is over. */
function span({ notes }: TaikoChart): { first: number; last: number } {
  let first = Infinity
  let last = 0
  for (const note of notes) {
    first = Math.min(first, note.time)
    last = Math.max(last, note.time, note.endTime)
  }
  return { first, last }
}

function infoOf({ chart, hash, record, scoring }: Loaded, session: PlaySession, begin: number, end: number): ChartInfo {
  const shown = chart.notes.map((note, i) =>
    note.kind === NoteKind.Kusudama && session.kusudamaOf(i) === undefined ? { ...note, kind: NoteKind.Balloon, moji: moji.BALLOON } : note,
  )
  return {
    title: chart.title,
    subtitle: plain(chart.subtitle),
    course: chart.course,
    level: chart.level,
    difficulty: songInfo.difficultyOf(chart.course) ?? null,
    hash,
    replay: record !== undefined,
    branches: chart.branches.length > 0,
    begin,
    end,
    kiwami: scoring.kiwamiThreshold,
    notes: shown.map((note) => ({ kind: note.kind, time: note.time, end: note.endTime, hits: note.balloonHits, moji: note.moji })),
  }
}

/** What stays of a seat while its play is opened again and again, and what is shown of that. */
type SeatState = {
  readonly seat: Seat
  readonly info: ChartInfo
  readonly loaded: Loaded
  readonly clocks: scroll.ScrollClockTimeline
  session: PlaySession
  /** The first note that may still be drawn. */
  drawFrom: number
  whole: Result | null
}

/** A play as it is brought on: of one seat, or of two together. */
type Play = { sessions: readonly PlaySession[]; advance(time: number): SeatJudged[] }

export class Core {
  /** The seats that play: 1P, or both. */
  readonly seats: readonly Seat[]
  private readonly states: readonly SeatState[]
  /** The two seats' charts as they are played together; null for one seat. */
  private readonly pair: Pair | null
  /** The play is one of a remote match. */
  private readonly remote: boolean
  private play: Play
  /** The route every branch is shown on; undefined judges the chart's conditions. */
  private route: BranchRoute | undefined
  private rate: number
  /** How many times as far apart the notes are drawn (the viewer's scroll speed). */
  private spread = 1
  /** The page's own play, while that is shown; the seat's session is its then. */
  private guest: OutsidePlay | null = null
  /** The furthest the play was brought to. */
  private reached = -Infinity

  private constructor({ text, second, remote = false, route = -1, rate = 1, ...first }: Open) {
    this.route = routeOf(route)
    this.rate = rate
    this.remote = remote
    if (second) {
      // Each seat its own side where the course has it, else the single one, else 1P's.
      this.pair = pair(loadedOf(text, { ...first, side: first.side ?? 'p1' }), loadedOf(text, { ...second, side: second.side ?? 'p2' }), remote)
    } else {
      this.pair = null
    }
    const loaded: readonly Loaded[] = this.pair ? this.pair.seats : [loadedOf(text, first)]
    const spans = loaded.map(({ chart }) => span(chart))
    // A play begins with the seat whose notes come first, and is over when both seats' are.
    const start = Math.min(...spans.map((seat) => seat.first))
    const begin = Number.isFinite(start) ? Math.min(start - LEAD_IN, 0) : 0
    const end = Math.max(...spans.map((seat) => seat.last)) + END_AFTER
    this.play = this.opened(loaded)
    this.states = loaded.map((seat, i) => ({
      seat: i === 0 ? 1 : 2,
      info: infoOf(seat, this.play.sessions[i], begin, end),
      loaded: seat,
      clocks: new scroll.ScrollClockTimeline(seat.chart),
      session: this.play.sessions[i],
      drawFrom: 0,
      whole: null,
    }))
    this.seats = this.states.map(({ seat }) => seat)
    this.seek(-LEAD_IN)
  }

  /**
   * Reads a course of a TJA file; with `replay` (the game's play record as JSON), as that play
   * had it. Throws what the chart or the record is refused for.
   */
  static async open(open: Open): Promise<Core> {
    return new Core(open)
  }

  /** What a file says of itself before a course is chosen. */
  static async song(text: string): Promise<Song> {
    const info = songInfo.read(lines.read(text))
    const courses: Song['courses'] = []
    for (const block of info.blocks) {
      if (block.hasNotes && !courses.some((course) => course.difficulty === block.difficulty)) {
        courses.push({ course: block.course, difficulty: block.difficulty, level: block.level })
      }
    }
    courses.sort((a, b) => a.difficulty - b.difficulty)
    return { title: info.title, subtitle: plain(info.subtitle), wave: info.wave, movieOffset: info.movieOffset, courses }
  }

  dispose(): void {}

  private of(seat: Seat): SeatState {
    const state = this.states[seat - 1]
    if (!state) throw new RangeError(`There is no seat ${seat} in this play.`)
    return state
  }

  get info(): ChartInfo {
    return this.of(1).info
  }

  infoOf(seat: Seat): ChartInfo {
    return this.of(seat).info
  }

  /** The play from its start. A recorded one is always judged by the chart's conditions. */
  private opened(loaded: readonly Loaded[]): Play {
    if (this.pair) return playTogether(this.pair, this.route, this.rate)
    const session = play(loaded[0], this.route, this.rate)
    if (this.remote) session.dropBalls()
    return { sessions: [session], advance: (time) => told(session.advance(time, !session.recorded)) }
  }

  private reopened(): Play {
    return this.opened(this.states.map(({ loaded }) => loaded))
  }

  private put(play: Play): void {
    this.play = play
    this.states.forEach((state, i) => {
      state.session = play.sessions[i]
      state.drawFrom = 0
    })
  }

  /** The play at a time, with everything before it judged and nothing shown of that. No longer the page's own play. */
  seek(time: number): void {
    this.guest = null
    this.put(this.reopened())
    this.play.advance(time)
    for (const { session } of this.states) session.presses.length = 0
    this.reached = time
  }

  /** The page's own play from here on, as far as it is. It is of one seat: a play of two takes none. */
  show(play: OutsidePlay): void {
    if (this.pair) throw new Error("A play for two seats cannot show the page's own play.")
    if (this.remote) play.session.dropBalls()
    this.guest = play
    this.put({ sessions: [play.session], advance: (time) => told(play.advance(time)) })
  }

  get outside(): OutsidePlay | null {
    return this.guest
  }

  /** The furthest time the play was brought to. */
  get at(): number {
    return this.guest?.reached ?? this.reached
  }

  /** Whether the chart plays itself (at the 1P seat). */
  get auto(): boolean {
    return this.autoOf(1)
  }

  autoOf(seat: Seat): boolean {
    return this.guest ? this.guest.auto : !this.of(seat).session.recorded
  }

  /** What the page's own play will make heard from here on: nothing, unless it is left to itself. */
  rest(): Sound[] {
    const { guest } = this
    if (!guest?.auto) return []
    const session = guest.again()
    return this.listen({ sessions: [session], advance: (time) => told(session.advance(time, true)) }, guest.reached).heard
  }

  /** What a seat's play comes to as it stands. */
  standing(seat: Seat = 1): Result {
    return this.resultOf(this.of(seat).session, [])
  }

  /**
   * Another fixed route (of the seats that play themselves) or playback rate; the play is then at `time` as if it had been played
   * that way from the start.
   */
  retune(route: number, rate: number, time: number): void {
    this.route = routeOf(route)
    this.rate = rate
    this.seek(time)
  }

  /** Drawn as another chart was: the viewer's scroll speed goes with the viewer, not the chart. */
  take(other: Core): void {
    this.spread = other.spread
  }

  /** How many times as far apart the notes are drawn; the judging does not change. */
  setSpread(spread: number): void {
    this.spread = Math.min(10, Math.max(0.1, spread))
  }

  /** Brings the play on to a time: what that judged, and the recorded presses made by then. */
  advance(time: number): Step {
    const judged = this.play.advance(time).map((event) => this.toldOf(event))
    this.reached = Math.max(this.reached, time)
    const presses: Press[] = []
    for (const { seat, session } of this.states) {
      for (const [ka, right] of session.presses) presses.push({ ka, right, seat })
      session.presses.length = 0
    }
    return { judged, presses }
  }

  private toldOf({ seat: index, note, judgment, missed, exploded, offsetMs, popped }: SeatJudged): Judged {
    const { seat, session } = this.states[index]
    return { seat, note, judgment, missed, exploded, offsetMs: offsetMs ?? null, hits: session.longHits[note], popped }
  }

  /** What the page's own play just judged, as the picture takes it. */
  told(judged: readonly PlayJudged[]): Judged[] {
    return told(judged).map((event) => this.toldOf(event))
  }

  /** The kusudama's ball that was hit last, whichever seat's lane it is of; null before any was. */
  ball(time: number): Ball | null {
    let last: Kusudama | null = null
    for (const { session } of this.states) {
      for (const note of session.kusudamaNotes) {
        const ball = session.kusudamaOf(note)
        if (ball?.lastAt !== undefined && ball.lastAt > (last?.lastAt ?? -Infinity)) last = ball
      }
    }
    if (last?.firstAt === undefined || last.lastAt === undefined) return null
    const { hits, required, firstAt, lastAt, brokenAt, brokenBy } = last
    return {
      hits,
      required,
      remaining: Math.max(0, required - hits),
      firstAt,
      lastAt,
      brokenAt: brokenAt ?? null,
      brokenBy: this.states.find(({ session }) => session === brokenBy)?.seat ?? null,
      rolling: last.rolling(time),
    }
  }

  frame(time: number, seat: Seat = 1): Frame {
    const state = this.of(seat)
    const { session: s, clocks } = state
    const chart = s.chart
    const judgeX = JUDGE_X + s.judgeShift[0]
    const judgeY = JUDGE_Y + s.judgeShift[1]
    const travel = scroll.MEASURE_WIDTH * this.spread
    const bars: Bar[] = []
    for (const bar of chart.bars) {
      if (!bar.display || !s.isShown(bar)) continue
      const [dx, dy] = scroll.distance(bar, time, clocks, travel)
      const x = judgeX + dx
      if (x >= LANE_LEFT && x <= DESIGN_W) bars.push({ x, y: judgeY + dy, branch: bar.isBranchStart })
    }
    // Notes that are over (hit, or scrolled out) leave the front of the list for good.
    const notes = chart.notes
    while (state.drawFrom < notes.length) {
      const i = state.drawFrom
      const note = notes[i]
      const over = s.isShown(note) ? time > Math.max(note.endTime, note.time) + 2 || s.gone[i] : time > note.endTime
      if (!over) break
      state.drawFrom += 1
    }
    const shown: Shown[] = []
    const skipped = (this.guest?.from ?? -Infinity) - 1e-7
    for (let i = notes.length - 1; i >= state.drawFrom; i--) {
      const note = notes[i]
      const long = isLong(note)
      // What a play from the middle passed over is not there at all.
      if ((long ? note.endTime : note.time) < skipped) continue
      if (s.gone[i] || !s.isShown(note) || isAdlib(note) || !note.display || !scroll.appeared(note, time) || (long && time > note.endTime)) continue
      const [dx, dy] = scroll.distance(note, time, clocks, travel)
      const x = judgeX + dx
      const y = judgeY + dy
      let tailX = x
      let tailY = y
      if (long) {
        const [tx, ty] = scroll.tailDistance(note, time, clocks, travel)
        tailX = judgeX + tx
        tailY = judgeY + ty
      }
      if (Math.min(x, tailX) > DESIGN_W + NOTE_SIZE || Math.max(x, tailX) < -NOTE_SIZE * 2) continue
      shown.push({
        index: i,
        x,
        y,
        tailX,
        tailY,
        hits: s.longHits[i],
        hands: s.holdsHands(i),
        missedMs: s.missedMs(i, time),
        struck: (s.kusudamaOf(i)?.hits ?? 0) > 0,
      })
    }
    return {
      score: s.score,
      combo: s.combo,
      maxCombo: s.maxCombo,
      good: s.good,
      ok: s.ok,
      bad: s.bad,
      rolls: s.rolls,
      gauge: s.gauge,
      clearLine: s.clearThreshold,
      clear: s.isClear,
      full: s.isGaugeFull,
      route: s.currentBranch,
      laneRoute: s.displayBranchAt(time),
      gogo: s.gogo,
      gogoStarted: s.gogoStarted,
      judgeX,
      judgeY,
      laneAlpha: s.laneAlpha,
      bpm: s.bpmAt(time),
      face: faces.get(s.faceAt(time)) ?? 0,
      bars,
      notes: shown,
      hitsOf: (index) => s.longHits[index] ?? 0,
    }
  }

  /** The chart's beat at a time on the route a seat plays (the game's PlaySession.BeatAt). */
  beatAt(time: number, seat: Seat = 1): number {
    return this.of(seat).session.beatAt(time)
  }

  /** The times of the bar lines on the route a seat is shown, in order. */
  measures(seat: Seat = 1): number[] {
    const { session } = this.of(seat)
    const times: number[] = []
    for (const bar of session.chart.bars) if (session.isShown(bar)) times.push(bar.time)
    times.sort((a, b) => a - b)
    return times.filter((time, i) => i === 0 || time !== times[i - 1])
  }

  /**
   * Everything the play will make heard, from its start to its end, in order. Found by playing
   * it through once, which also leaves each seat's `result`. The play being shown is not touched.
   */
  timeline(): Sound[] {
    const play = this.reopened()
    const time = Math.min(0, ...this.states.map(({ loaded }) => span(loaded.chart).first)) - LEAD_IN
    play.advance(time)
    // A recorded play's presses are heard when they were made.
    const pressed = this.states.flatMap(({ seat, loaded }) =>
      (loaded.record?.inputs ?? []).map(([ms, kind]): Sound => ({ time: ms / 1000, sound: kind === 0 || kind === 3 ? 1 : 0, seat })),
    )
    const { heard, gogos } = this.listen(play, time)
    this.states.forEach((state, i) => {
      state.whole = this.resultOf(play.sessions[i], gogos[i])
    })
    return [...pressed, ...heard].sort((a, b) => a.time - b.time)
  }

  /** Plays on from `time` to the end: what that makes heard, and each seat's stretches of GOGO. */
  private listen(play: Play, time: number): { heard: Sound[]; gogos: [number, number][][] } {
    const { end } = this.info
    const heard: Sound[] = []
    const { sessions } = play
    const combos = sessions.map(({ combo }) => combo)
    const gogos: [number, number][][] = sessions.map(() => [])
    const on = sessions.map(() => false)
    while (time < end) {
      time += LISTEN_STEP
      for (const event of play.advance(time)) {
        const { seat, session, info } = this.states[event.seat]
        const note = session.chart.notes[event.note]
        const roll = event.judgment === Judgment.Roll
        // The chart playing itself strikes a note on its time, and a long one as it goes.
        if (!sessions[event.seat].recorded && !event.missed) heard.push({ time: roll ? time : note.time, sound: isKa(note) ? 1 : 0, seat })
        if (event.popped) heard.push({ time, sound: info.notes[event.note].kind === Kind.Kusudama ? 3 : 2, seat })
      }
      sessions.forEach((session, i) => {
        session.presses.length = 0
        if (session.gogo !== on[i]) {
          on[i] = session.gogo
          if (session.gogo) gogos[i].push([session.gogoStarted, end])
          else if (gogos[i].length > 0) gogos[i][gogos[i].length - 1][1] = time
        }
        if (session.combo !== combos[i]) {
          combos[i] = session.combo
          if (session.combo === 50 || (session.combo > 0 && session.combo % 100 === 0)) heard.push({ time, sound: 1000 + session.combo, seat: this.states[i].seat })
        }
      })
    }
    return { heard: heard.sort((a, b) => a.time - b.time), gogos }
  }

  private resultOf(session: PlaySession, gogos: [number, number][]): Result {
    const timing = session.summary()
    return {
      score: session.score,
      good: session.good,
      ok: session.ok,
      bad: session.bad,
      mines: session.minesHit,
      rolls: session.rolls,
      maxCombo: session.maxCombo,
      gauge: session.gauge,
      clear: session.isClear,
      hits: timing.hits,
      early: timing.early,
      late: timing.late,
      meanMs: timing.meanMs ?? null,
      deviationMs: timing.deviationMs ?? null,
      gogos,
    }
  }

  /**
   * Every press of a seat's recorded play, in the order recorded, in chart seconds and with the game's
   * keys (0 left ka, 1 left don, 2 right don, 3 right ka); none when the chart plays itself.
   */
  presses(seat: Seat = 1): { time: number; key: number }[] {
    return (this.of(seat).loaded.record?.inputs ?? []).map(([ms, key]) => ({ time: ms / 1000, key }))
  }

  /** What a seat's whole play comes to; null before `timeline` has run. */
  result(seat: Seat = 1): Result | null {
    return this.of(seat).whole
  }
}
