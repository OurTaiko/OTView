// A chart read (tjaparser) and one play of it (src/play: the chart playing itself, or a recorded
// play) brought to any time. Nothing is drawn here. The player asks, once a frame, where the
// notes are and how the play stands, and draws that; it asks once per chart for what will be
// heard, and schedules it on the audio clock.
//
// A play is not a function of time: its score, gauge and branches come from judging in order.
// So going to a time (`seek`) opens the play again and judges it silently up to there, which
// takes well under a frame.
//
// A play can also be judged outside, by the page (`show`): the core then only asks it on.

import { BranchRoute, NoteKind, type TaikoChart, isAdlib, isBalloon, isKa, isLong } from 'tjaparser/chart'
import * as lines from 'tjaparser/lines'
import * as scroll from 'tjaparser/scroll'
import * as songInfo from 'tjaparser/songInfo'
import { Face, type Judged as PlayJudged, Judgment, type Loaded, type PlaySession, type Side, load, loadRead, loadReplay, play } from '../play'

export { Judgment }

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
  /** The chart times a play runs between; the ending is played after `end`. */
  begin: number
  end: number
  /** The 真打 kiwami line (ShinuchiScoring), which the score ranks are shares of. */
  kiwami: number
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
  note: number
  /** 0 良, 1 可, 2 不可, 3 a long note's hit. */
  judgment: number
  missed: boolean
  /** A mine was hit. */
  exploded: boolean
  /** How late the press was, in chart ms. */
  offsetMs: number | null
  /** The hits its long note has had after this step. */
  hits: number
}
/** A press of the drum. */
export type Press = { ka: boolean; right: boolean }
export type Step = { judged: Judged[]; presses: Press[] }

export type Bar = { x: number; y: number; branch: boolean }
export type Shown = { index: number; x: number; y: number; tailX: number; tailY: number; hits: number }

/** What the lane shows at a time, and the play's numbers as they stand. */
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
  /** 0 normal, 1 expert, 2 master. */
  route: number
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
  /** Hits so far on a long note, by index. */
  hitsOf(index: number): number
}

/** 0 don, 1 ka, 2 a balloon popping, 3 the kusudama opening, and 1000 + n the combo n called out (the player adds 4 and 5, the ending's sound and voice). */
export type Sound = { time: number; sound: number }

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
export type Open = { text: string; course: string; side?: Side; read?: TaikoChart; replay?: string | null; route?: number; rate?: number }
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

const faces = new Map<Face, number>([
  [Face.Rest, 0],
  [Face.Open, 1],
  [Face.Angry, 2],
  [Face.Closed, 3],
])

export class Core {
  readonly info: ChartInfo
  private readonly loaded: Loaded
  private readonly clocks: scroll.ScrollClockTimeline
  private session: PlaySession
  /** The route every branch is shown on; undefined judges the chart's conditions. */
  private route: BranchRoute | undefined
  private rate: number
  /** How many times as far apart the notes are drawn (the viewer's scroll speed). */
  private spread = 1
  /** The first note that may still be drawn. */
  private drawFrom = 0
  /** When the last note is over. */
  private readonly last: number
  private whole: Result | null = null
  /** The page's own play, while that is shown; `session` is its then. */
  private guest: OutsidePlay | null = null
  /** The furthest the play was brought to. */
  private reached = -Infinity

  private constructor({ text, course, side, read, replay, route = -1, rate = 1 }: Open) {
    this.loaded = replay ? loadReplay(text, course, replay, side) : read ? loadRead(read) : load(text, course, side)
    this.route = routeOf(route)
    this.rate = rate
    this.session = this.reopened()
    const chart = this.loaded.chart
    this.clocks = new scroll.ScrollClockTimeline(chart)
    let first = Infinity
    let last = 0
    for (const note of chart.notes) {
      if (note.time < first) first = note.time
      if (note.time > last) last = note.time
      if (note.endTime > last) last = note.endTime
    }
    this.last = last
    this.info = {
      title: chart.title,
      subtitle: plain(chart.subtitle),
      course: chart.course,
      level: chart.level,
      difficulty: songInfo.difficultyOf(chart.course) ?? null,
      hash: this.loaded.hash,
      replay: this.replay,
      branches: chart.branches.length > 0,
      begin: Number.isFinite(first) ? Math.min(first - LEAD_IN, 0) : 0,
      end: last + END_AFTER,
      kiwami: this.loaded.scoring.kiwamiThreshold,
      notes: chart.notes.map((note) => ({ kind: note.kind, time: note.time, end: note.endTime, hits: note.balloonHits, moji: note.moji })),
    }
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

  private get replay(): boolean {
    return this.loaded.record !== undefined
  }

  /** A recorded play is always judged by the chart's conditions. */
  private reopened(): PlaySession {
    return play(this.loaded, this.replay ? undefined : this.route, this.rate)
  }

  /** The play at a time, with everything before it judged and nothing shown of that. No longer the page's own play. */
  seek(time: number): void {
    this.guest = null
    this.session = this.reopened()
    this.session.advance(time, !this.replay)
    this.session.presses.length = 0
    this.drawFrom = 0
    this.reached = time
  }

  /** The page's own play from here on, as far as it is. */
  show(play: OutsidePlay): void {
    this.guest = play
    this.session = play.session
    this.drawFrom = 0
  }

  get outside(): OutsidePlay | null {
    return this.guest
  }

  /** The furthest time the play was brought to. */
  get at(): number {
    return this.guest?.reached ?? this.reached
  }

  /** Whether the chart plays itself. */
  get auto(): boolean {
    return this.guest ? this.guest.auto : !this.replay
  }

  /** What the page's own play will make heard from here on: nothing, unless it is left to itself. */
  rest(): Sound[] {
    const { guest } = this
    return guest?.auto ? this.listen(guest.again(), guest.reached, true).heard : []
  }

  /** What the play comes to as it stands. */
  standing(): Result {
    return this.resultOf(this.session, [])
  }

  /**
   * Another fixed route or playback rate; the play is then at `time` as if it had been played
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
    const session = this.session
    const judged = this.guest ? this.guest.advance(time) : session.advance(time, !this.replay)
    this.reached = Math.max(this.reached, time)
    const step: Step = { judged: [], presses: [] }
    for (const [ka, right] of session.presses) step.presses.push({ ka, right })
    session.presses.length = 0
    step.judged = this.told(judged)
    return step
  }

  /** What the play shown just judged, as the picture takes it. */
  told(judged: readonly PlayJudged[]): Judged[] {
    const { session } = this
    return judged.map((event) => ({
      note: event.note,
      judgment: event.judgment,
      missed: event.missed,
      exploded: event.exploded,
      offsetMs: event.offsetMs ?? null,
      hits: session.longHits[event.note],
    }))
  }

  frame(time: number): Frame {
    const s = this.session
    const chart = this.loaded.chart
    const judgeX = JUDGE_X + s.judgeShift[0]
    const judgeY = JUDGE_Y + s.judgeShift[1]
    const travel = scroll.MEASURE_WIDTH * this.spread
    const bars: Bar[] = []
    for (const bar of chart.bars) {
      if (!bar.display || !s.isShown(bar)) continue
      const [dx, dy] = scroll.distance(bar, time, this.clocks, travel)
      const x = judgeX + dx
      if (x >= LANE_LEFT && x <= DESIGN_W) bars.push({ x, y: judgeY + dy, branch: bar.isBranchStart })
    }
    // Notes that are over (hit, or scrolled out) leave the front of the list for good.
    const notes = chart.notes
    while (this.drawFrom < notes.length) {
      const i = this.drawFrom
      const note = notes[i]
      const over = s.isShown(note) ? time > Math.max(note.endTime, note.time) + 2 || s.gone[i] : time > note.endTime
      if (!over) break
      this.drawFrom += 1
    }
    const shown: Shown[] = []
    const skipped = (this.guest?.from ?? -Infinity) - 1e-7
    for (let i = notes.length - 1; i >= this.drawFrom; i--) {
      const note = notes[i]
      const long = isLong(note)
      // What a play from the middle passed over is not there at all.
      if ((long ? note.endTime : note.time) < skipped) continue
      if (s.gone[i] || !s.isShown(note) || isAdlib(note) || !note.display || !scroll.appeared(note, time) || (long && time > note.endTime)) continue
      const [dx, dy] = scroll.distance(note, time, this.clocks, travel)
      const x = judgeX + dx
      const y = judgeY + dy
      let tailX = x
      let tailY = y
      if (long) {
        const [tx, ty] = scroll.tailDistance(note, time, this.clocks, travel)
        tailX = judgeX + tx
        tailY = judgeY + ty
      }
      if (Math.min(x, tailX) > DESIGN_W + NOTE_SIZE || Math.max(x, tailX) < -NOTE_SIZE * 2) continue
      shown.push({ index: i, x, y, tailX, tailY, hits: s.longHits[i] })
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

  /** The chart's beat at a time on the route played (the game's PlaySession.BeatAt). */
  beatAt(time: number): number {
    return this.session.beatAt(time)
  }

  /** The times of the bar lines on the route shown, in order. */
  measures(): number[] {
    const times: number[] = []
    for (const bar of this.loaded.chart.bars) if (this.session.isShown(bar)) times.push(bar.time)
    times.sort((a, b) => a - b)
    return times.filter((time, i) => i === 0 || time !== times[i - 1])
  }

  /**
   * Everything the play will make heard, from its start to its end, in order. Found by playing
   * it through once, which also leaves `result`. The play being shown is not touched.
   */
  timeline(): Sound[] {
    const session = play(this.loaded, this.replay ? undefined : this.route, this.rate)
    let time = 0
    for (const note of this.loaded.chart.notes) if (note.time < time) time = note.time
    time -= LEAD_IN
    session.advance(time, false)
    // A recorded play's presses are heard when they were made.
    const pressed = (this.loaded.record?.inputs ?? []).map(([ms, kind]): Sound => ({ time: ms / 1000, sound: kind === 0 || kind === 3 ? 1 : 0 }))
    const { heard, gogos } = this.listen(session, time, !this.replay)
    this.whole = this.resultOf(session, gogos)
    return [...pressed, ...heard].sort((a, b) => a.time - b.time)
  }

  /** Plays a session on from `time` to the end: what it makes heard, and its stretches of GOGO. */
  private listen(session: PlaySession, time: number, auto: boolean): { heard: Sound[]; gogos: [number, number][] } {
    const chart = this.loaded.chart
    const end = this.last + END_AFTER
    const heard: Sound[] = []
    let combo = session.combo
    const gogos: [number, number][] = []
    let gogo = false
    while (time < end) {
      time += LISTEN_STEP
      for (const event of session.advance(time, auto)) {
        const note = chart.notes[event.note]
        const roll = event.judgment === Judgment.Roll
        // The chart playing itself strikes a note on its time, and a long one as it goes.
        if (auto && !event.missed) heard.push({ time: roll ? time : note.time, sound: isKa(note) ? 1 : 0 })
        if (roll && isBalloon(note) && session.longHits[event.note] === note.balloonHits) {
          heard.push({ time, sound: note.kind === NoteKind.Kusudama ? 3 : 2 })
        }
      }
      session.presses.length = 0
      if (session.gogo !== gogo) {
        gogo = session.gogo
        if (gogo) gogos.push([session.gogoStarted, end])
        else if (gogos.length > 0) gogos[gogos.length - 1][1] = time
      }
      if (session.combo !== combo) {
        combo = session.combo
        if (combo === 50 || (combo > 0 && combo % 100 === 0)) heard.push({ time, sound: 1000 + combo })
      }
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
   * Every press of a recorded play, in the order recorded, in chart seconds and with the game's
   * keys (0 left ka, 1 left don, 2 right don, 3 right ka); none when the chart plays itself.
   */
  presses(): { time: number; key: number }[] {
    return (this.loaded.record?.inputs ?? []).map(([ms, key]) => ({ time: ms / 1000, key }))
  }

  /** What the whole play comes to; null before `timeline` has run. */
  result(): Result | null {
    return this.whole
  }
}
