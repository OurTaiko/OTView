// One play of a chart: judges the presses and keeps the score, combo, gauge and branch route.
// A rewrite of the game's `PlaySession.cs` (OurTaikoPlay `Runtime/Core`) with `ShinuchiScore`,
// `BranchConditions`; the comments on the rules are the game's. Two seats that play together share
// their kusudama balls (`Kusudama`) and hold hands (`handPartners`); `Together` brings them on.
//
// Not here, because watching a chart has no use for them: the judge offset, custom judge windows.
//
// Where a number may be NaN or a zero's sign may show, the arithmetic is the C#'s: Math.max and
// Math.min as .NET's (NaN stays NaN, +0 is above −0), a cast to int cut toward zero and kept
// within the 32 bits.

import {
  BranchCondition,
  BranchRoute,
  NoteKind,
  chooseRoute,
  hasAllRoutes,
  isAdlib,
  isBalloon,
  isKa,
  isKadon,
  isLong,
  isMine,
  resolveRoute,
  type ChartLaneAlpha,
  type ChartNote,
  type ChartTempo,
  type TaikoChart,
} from 'tjaparser/chart'
import * as judgeShift from 'tjaparser/judgeShift'
import * as laneAlpha from 'tjaparser/laneAlpha'
import { compareTo, roundDigits, toI32 } from 'tjaparser/number'
import { TjaError } from 'tjaparser/parser'
import * as scoring from 'tjaparser/scoring'
import { SoulGauge } from './gauge'
import { Kusudama } from './kusudama'
import type { PlayRecord } from './record'

/** The standard 良, 可 and 不可 half widths in real seconds. */
export const GOOD_WINDOW = 0.0250250015258789
export const OK_WINDOW = 0.0750750045776367
export const BAD_WINDOW = 0.108441665649414
/** OpenTaiko's BigNotesWaitTime: a Kadon's second colour must follow the first within it. */
export const KADON_WAIT = 0.05
/** Autoplay strikes a drumroll this many times a second, and a balloon never faster than the second. */
export const AUTO_ROLL_RATE = 30
export const AUTO_BALLOON_MAX_RATE = 60

/** Roll is a hit on a drumroll, balloon or kusudama. */
export const Judgment = { Good: 0, Ok: 1, Bad: 2, Roll: 3 } as const
export type Judgment = (typeof Judgment)[keyof typeof Judgment]

/** A note that got a result, or a hit on a long note. */
export type Judged = {
  note: number
  judgment: Judgment
  /** Nobody pressed: the window passed, and the note scrolls on. */
  missed: boolean
  /** A mine that was hit. */
  exploded: boolean
  /**
   * How late (positive) or early the press that judged it was, in chart milliseconds; undefined
   * for autoplay, a miss, a mine and a long note's hits.
   */
  offsetMs: number | undefined
  /** The hit that finished its long note: it popped the balloon, or broke the kusudama's ball. */
  popped: boolean
}

/**
 * The timing of a play's judged presses: how many, how many early and late, and their mean and
 * standard deviation in ms (negative is early; undefined without a press, the deviation below two).
 */
export type Summary = {
  hits: number
  early: number
  late: number
  meanMs: number | undefined
  deviationMs: number | undefined
}

/**
 * A branch judgement, a #SECTION or a #LEVELHOLD, at its time. The numbers are OpenTaiko's chip
 * order at one time: notes, #LEVELHOLD, the branch judgement, #SECTION.
 */
const LEVEL_HOLD = 0
const BRANCH = 1
const SECTION = 2
type Checkpoint = { time: number; kind: number; branch: number }

const BEAT_TOLERANCE = 1e-7

/**
 * The notes' faces: at rest below 10 combo, then opening and closing their mouths together,
 * every eighth note from 10 combo and every sixteenth from 50; from 100 the open one is angry.
 */
export const Face = { Rest: 0, Open: 1, Angry: 2, Closed: 3 } as const
export type Face = (typeof Face)[keyof typeof Face]

/**
 * What a branch condition counts since the last #SECTION; big-only conditions read the second
 * tally of big notes, big drumrolls and kusudama.
 */
type Tally = { good: number; ok: number; bad: number; rolls: number; balloons: number }

function emptyTally(): Tally {
  return { good: 0, ok: 0, bad: 0, rolls: 0, balloons: 0 }
}

function clearTally(tally: Tally): void {
  tally.good = tally.ok = tally.bad = tally.rolls = tally.balloons = 0
}

/** No route decided yet, among the routes decided for the branches. */
const UNDECIDED = -1
/** No note, where an index is expected. */
const NONE = -1

export class PlaySession {
  /** The chart played. A play only reads it, so plays of one chart share it. */
  readonly chart: TaikoChart
  readonly scoring: scoring.ShinuchiScoring
  private readonly forced: BranchRoute | undefined
  private readonly resolvedNotes: boolean[]
  private readonly missed: boolean[]
  private readonly exploded: boolean[]
  /** Each kusudama note's ball: its own, or shared with the other seat; none where they are played as balloons. */
  private readonly kusudamas: (Kusudama | undefined)[]
  /** The notes that are kusudama. */
  readonly kusudamaNotes: readonly number[]
  /** The other seat's play and, for each partner note that has any, its partner notes at the same time. */
  private handSeat: PlaySession | undefined
  private hands: ReadonlyMap<number, readonly number[]> | undefined
  private readonly hitTimings: number[] = []
  private readonly gaugeState: SoulGauge
  private readonly goodWindow: number
  private readonly okWindow: number
  private readonly badWindow: number
  private readonly kadonWait: number
  /** The route decided for each branch; UNDECIDED while it is not. */
  private readonly selected: number[]
  private readonly timeline: Checkpoint[]
  private nextEvent = 0
  /**
   * Whether the notes are in time order, as the parser's are. Then only two groups can still
   * owe a result: the unresolved notes already reached (pending, ascending index) and the
   * notes from head on.
   */
  private readonly timeSorted: boolean
  private head = 0
  private pending: number[] = []
  private revisit: number[] = []
  private readonly all = emptyTally()
  private readonly big = emptyTally()
  /** The score a branch's `s` condition reads, which #SECTION does not reset. */
  private countedScore = 0
  private practiceStart = -Infinity
  /** The Kadon waiting for its second colour (NONE for none), its first hit and that hit's colour. */
  private kadonWaiting = NONE
  private kadonFirstHit = 0
  private kadonFirstKa = false
  /** A recorded play being shown: its presses, and the next one to judge. */
  private record: PlayRecord | undefined
  private nextInput = 0
  private judged: Judged[] = []
  /** The offset of the press being judged, for the note it resolves. */
  private pressedOffset: number | undefined
  /** The beats the notes' faces change from: at 10, at 50 and at 100 combo. */
  private readonly faceStarts = [Infinity, Infinity, Infinity]
  /** The latest Ad-Lib or mine behind a press and the first one ahead of it, as `nearestTarget` looks. */
  private nearPast = NONE
  private nearFuture = NONE
  private readonly plays = (command: ChartLaneAlpha): boolean => this.active(command.branchId, command.route)

  /** Under 2^53 by far: a chart's whole score is about a million, and a long note's hit a hundred. */
  score = 0
  combo = 0
  maxCombo = 0
  good = 0
  ok = 0
  bad = 0
  rolls = 0
  /** Ad-Libs hit 良 and 可: they score, combo and fill the gauge but are counted apart. */
  adlibGood = 0
  adlibOk = 0
  /** Mines hit: each breaks the combo and costs gauge, but is not a 不可. */
  minesHit = 0
  /** The soul gauge from 0 to 1, and in whole percent. */
  gauge = 0
  gaugePercent = 0
  isClear = false
  isGaugeFull = false
  currentBranch: BranchRoute = BranchRoute.Normal
  /** What the last branch judgement measured against its thresholds (0 on a fixed route). */
  lastBranchValue = 0
  /** A #LEVELHOLD took effect: every later branch keeps the current route. */
  isLevelHeld = false
  /** GOGO at the time last advanced to, and the chart time it last started (−∞ before any). */
  gogo = false
  gogoStarted = -Infinity
  /** #LANE_ALPHA: the lane background's opacity, 0–1. */
  laneAlpha = 1
  /** #JPOSSCROLL: where the judge is from its home, in design pixels (y down). */
  judgeShift: [number, number] = [0, 0]
  /** The gauge's clear line, 0–1. */
  readonly clearThreshold: number
  /** Notes that left the lane: hit, popped or exploded. A missed note is not one. */
  readonly gone: boolean[]
  /** The hits made on each long note. */
  readonly longHits: number[]
  /** A recorded play's presses judged since they were last taken: ka, and the right hand. */
  presses: [boolean, boolean][] = []

  private constructor(chart: TaikoChart, forced: BranchRoute | undefined, rate: number) {
    if (!Number.isFinite(rate) || rate <= 0) throw new TjaError('argument', 'The playback rate must be positive and finite.')
    if (forced === undefined && chart.branches.some((branch) => !hasAllRoutes(branch))) {
      throw new TjaError('notSupported', 'A branch without #E or #M can only be played on a fixed route, as in practice.')
    }
    const points = scoring.ShinuchiScoring.of(chart)
    if (points === undefined) throw new TjaError('argument', `Unsupported course '${chart.course}'.`)
    this.chart = chart
    this.scoring = points
    this.forced = forced
    this.gaugeState = new SoulGauge(points.routeNotes, chart.course, chart.level)
    // The course's own windows: かんたん and ふつう are wider.
    const wide = chart.course === 'Easy' || chart.course === 'Normal'
    this.goodWindow = (wide ? 0.0417083358764648 : GOOD_WINDOW) * rate
    this.okWindow = (wide ? 0.108441665649414 : OK_WINDOW) * rate
    this.badWindow = (wide ? 0.125125 : BAD_WINDOW) * rate
    this.kadonWait = KADON_WAIT * rate
    const notes = chart.notes
    const count = notes.length
    let timeSorted = true
    for (let i = 0; i < count; i++) {
      if (Number.isNaN(notes[i].time) || (i > 0 && notes[i].time < notes[i - 1].time)) timeSorted = false
    }
    this.timeSorted = timeSorted
    const timeline: Checkpoint[] = []
    chart.branches.forEach((branch, i) => timeline.push({ time: branch.decisionTime, kind: BRANCH, branch: i }))
    for (const section of chart.sections) timeline.push({ time: section.time, kind: SECTION, branch: NONE })
    for (const hold of chart.levelHolds) timeline.push({ time: hold, kind: LEVEL_HOLD, branch: NONE })
    // Stable: the authored order stays when several become ready together. By time as the game
    // orders them, with .NET's double.CompareTo: NaN first, −0 the same as +0.
    timeline.sort((a, b) => compareTo(a.time, b.time) || a.kind - b.kind)
    this.timeline = timeline
    this.resolvedNotes = new Array<boolean>(count).fill(false)
    this.missed = new Array<boolean>(count).fill(false)
    this.exploded = new Array<boolean>(count).fill(false)
    this.kusudamas = notes.map((note, i) => (note.kind === NoteKind.Kusudama ? new Kusudama([{ session: this, note: i }]) : undefined))
    this.kusudamaNotes = notes.flatMap((note, i) => (note.kind === NoteKind.Kusudama ? [i] : []))
    this.selected = new Array<number>(chart.branches.length).fill(UNDECIDED)
    this.clearThreshold = this.gaugeState.clearThreshold()
    this.gone = new Array<boolean>(count).fill(false)
    this.longHits = new Array<number>(count).fill(0)
    this.look(-Infinity)
  }

  /**
   * A play of a chart from its start. A fixed route (practice) plays every branch on that route
   * and evaluates no condition. Without one, branches are judged by their #BRANCHSTART
   * condition; a branch lacking #E or #M is then refused, not guessed.
   */
  static create(chart: TaikoChart, forced: BranchRoute | undefined, rate: number): PlaySession {
    return new PlaySession(chart, forced, rate)
  }

  /**
   * A fresh practice attempt from a chart time, without judgments, sounds or penalties for what
   * lies before it. Branches before the cursor are on the fixed route, or on `before` without one.
   */
  static practiceAt(chart: TaikoChart, time: number, forced: BranchRoute | undefined, rate: number, before: BranchRoute = BranchRoute.Normal): PlaySession {
    const session = new PlaySession(chart, forced, rate)
    session.practiceStart = time
    while (session.nextEvent < session.timeline.length && session.timeline[session.nextEvent].time <= time) {
      const checkpoint = session.timeline[session.nextEvent++]
      if (checkpoint.kind !== BRANCH) continue
      const route = resolveRoute(chart.branches[checkpoint.branch], forced ?? before)
      session.selected[checkpoint.branch] = route
      session.currentBranch = route
    }
    for (let i = 0; i < chart.notes.length; i++) {
      const note = chart.notes[i]
      const past = (isLong(note) ? note.endTime : note.time) < time - 1e-7
      session.resolvedNotes[i] = past
      // Past notes still scroll out naturally when browsing backwards and forwards.
      session.missed[i] = past && !isLong(note)
    }
    return session
  }

  /**
   * A recorded play shown again: `chart` as that play had it (`applyRecord`), the branches by
   * the chart's own conditions, and `advance` judging the record's presses as it reaches them.
   */
  static replay(chart: TaikoChart, record: PlayRecord, rate: number): PlaySession {
    const session = new PlaySession(chart, undefined, rate)
    session.record = record
    return session
  }

  /** A kusudama note's ball, shared with the other seat where two play together; undefined for any other note, and for one played as a balloon (`dropBalls`). */
  kusudamaOf(note: number): Kusudama | undefined {
    return this.kusudamas[note]
  }

  /**
   * Has every kusudama from here on be played as a balloon is: on no ball, and done at its own
   * count. What the play judges and scores is what it is with a ball of its own; only who shows
   * it can tell, by there being none (`kusudamaOf`).
   */
  dropBalls(): void {
    this.kusudamas.fill(undefined)
  }

  /** The note is on a ball that another seat's note is on too. */
  shareKusudama(note: number, ball: Kusudama): void {
    this.kusudamas[note] = ball
  }

  /** The ball broke at a time: the member still in play is done (a route not played stays as it is). */
  endKusudama(note: number, time: number): void {
    if (!this.isPending(note)) return
    this.resolvedNotes[note] = true
    // Past its tail it had only ended, whether this seat was brought on to there yet or not.
    this.gone[note] = time <= this.chart.notes[note].endTime
  }

  /** The other seat's play, and which of its partner notes are at the time of each of this one's. */
  linkHands(seat: PlaySession, partners: ReadonlyMap<number, readonly number[]>): void {
    this.handSeat = seat
    this.hands = partners
  }

  /** Whether a partner note holds hands: the other seat shows a partner note at its time. */
  holdsHands(note: number): boolean {
    const { handSeat } = this
    const partners = this.hands?.get(note)
    if (handSeat === undefined || partners === undefined) return false
    return partners.some((theirs) => handSeat.isShown(handSeat.chart.notes[theirs]))
  }

  /** Milliseconds since the window of a note nobody hit passed; −1 for a note that was not missed. */
  missedMs(note: number, time: number): number {
    return this.missed[note] ? Math.max(0, (time - this.chart.notes[note].time - this.badWindow) * 1000) : -1
  }

  /** Whether each note has its result. */
  resolved(): readonly boolean[] {
    return this.resolvedNotes
  }

  private active(branchId: number, route: BranchRoute): boolean {
    return branchId < 0 || this.selected[branchId] === route
  }

  /** Whether a note is played: outside any branch, or on the route its branch was decided for. */
  isActive(note: ChartNote): boolean {
    return this.active(note.branchId, note.route)
  }

  /**
   * Drawn in normal play: the active route, and before a branch is judged the route played so
   * far (Normal at first), which OpenTaiko shows until the judgement swaps it.
   */
  isShown(note: ChartNote): boolean {
    if (note.branchId < 0) return true
    const decided = this.selected[note.branchId]
    if (decided !== UNDECIDED) return note.route === decided
    return note.route === resolveRoute(this.chart.branches[note.branchId], this.forced ?? this.currentBranch)
  }

  /**
   * The route the lane's label and colour show at a time. A branch can be decided before it
   * starts, so that its notes can be drawn; the lane follows the branch itself, and is Normal
   * wherever there is none.
   */
  displayBranchAt(time: number): BranchRoute {
    const { branches } = this.chart
    for (let i = branches.length - 1; i >= 0; i--) {
      const branch = branches[i]
      if (time < branch.time || time >= branch.endTime) continue
      const decided = this.selected[branch.id]
      return decided !== UNDECIDED ? (decided as BranchRoute) : resolveRoute(branch, this.forced ?? BranchRoute.Normal)
    }
    return BranchRoute.Normal
  }

  /**
   * Whether GOGO is on at a time, and when it last started: the latest #GOGOSTART / #GOGOEND
   * reached on the played route.
   */
  gogoStateAt(time: number): [boolean, number] {
    let on = false
    let started = -Infinity
    for (const gogo of this.chart.gogos) {
      if (gogo.time > time) break
      if (!this.active(gogo.branchId, gogo.route)) continue
      on = gogo.on
      if (on) started = gogo.time
    }
    return [on, started]
  }

  private tempoAt(time: number): ChartTempo | undefined {
    const tempos = this.chart.tempos
    // The tempos reached: those before the first one after the time.
    let low = 0
    let high = tempos.length
    while (low < high) {
      const mid = low + ((high - low) >> 1)
      if (tempos[mid].time <= time) low = mid + 1
      else high = mid
    }
    for (let i = low - 1; i >= 0; i--) {
      if (this.active(tempos[i].branchId, tempos[i].route)) return tempos[i]
    }
    return undefined
  }

  /** The tempo at a time on the route played. */
  bpmAt(time: number): number {
    const tempo = this.tempoAt(time)
    return tempo === undefined ? this.chart.bpm : tempo.bpm
  }

  /** The beat at a chart time: authored beat anchors keep the phase through OFFSET, tempo changes and delays. */
  beatAt(time: number): number {
    const tempo = this.tempoAt(time)
    return tempo === undefined ? ((time + this.chart.offset) * this.chart.bpm) / 60 : tempo.beat + (Math.max(0, time - tempo.resumeTime) * tempo.bpm) / 60
  }

  /** The face the notes show at a time with the combo as it stands (the game's NoteExpression). */
  faceAt(time: number): Face {
    const beat = this.beatAt(time)
    if (!Number.isFinite(beat)) return Face.Rest
    const starts = this.faceStarts
    let start: number
    let steps: number
    let face: Face
    if (this.combo >= 100 && beat + BEAT_TOLERANCE >= starts[2]) {
      start = starts[2]
      steps = 4
      face = Face.Angry
    } else if (this.combo >= 50 && beat + BEAT_TOLERANCE >= starts[1]) {
      start = starts[1]
      steps = 4
      face = Face.Open
    } else if (this.combo >= 10 && beat + BEAT_TOLERANCE >= starts[0]) {
      start = starts[0]
      steps = 2
      face = Face.Open
    } else {
      return Face.Rest
    }
    const step = Math.max(0, Math.floor((beat - start + BEAT_TOLERANCE) * steps))
    return step % 2 === 0 ? face : Face.Closed
  }

  /** What the lane shows at a time, and the play's numbers as they stand. */
  look(time: number): void {
    const gauge = this.gaugeState
    this.gauge = gauge.value()
    this.gaugePercent = gauge.percent()
    this.isClear = gauge.isClear()
    this.isGaugeFull = gauge.isFull()
    // As gogoStateAt, without its pair.
    let on = false
    let started = -Infinity
    for (const gogo of this.chart.gogos) {
      if (gogo.time > time) break
      if (!this.active(gogo.branchId, gogo.route)) continue
      on = gogo.on
      if (on) started = gogo.time
    }
    this.gogo = on
    this.gogoStarted = started
    const alphas = this.chart.laneAlphas
    this.laneAlpha = alphas.length === 0 ? laneAlpha.INITIAL : laneAlpha.at(alphas, time, this.plays)
    this.judgeShift = judgeShift.at(this.chart.judgeMoves, time)
  }

  /**
   * Brings the play up to a chart time: #LEVELHOLD, branch judgements and #SECTION resets in
   * order, the notes whose window passed judged, and with `auto` the notes struck by autoplay.
   * A recorded play's presses due by then are judged first, each at its own time. What was
   * judged comes back in order.
   */
  advance(time: number, auto: boolean): Judged[] {
    if (this.record !== undefined) {
      for (let at = this.nextInputAt; at !== undefined && at <= time; at = this.nextInputAt) this.pressNext()
      auto = false
    }
    this.run(time, auto)
    this.look(time)
    return this.takeJudged()
  }

  /** Whether it is a recorded play, judged by its own presses. */
  get recorded(): boolean {
    return this.record !== undefined
  }

  /** When the next press of a recorded play is; undefined when none is left. */
  get nextInputAt(): number | undefined {
    const input = this.record?.inputs[this.nextInput]
    return input === undefined ? undefined : input[0] / 1000
  }

  /** Judges the next press of a recorded play at its own time. */
  pressNext(): void {
    const input = this.record?.inputs[this.nextInput]
    if (input === undefined) return
    this.nextInput++
    const [ms, kind] = input
    const ka = kind === 0 || kind === 3
    this.press(ka, ms / 1000)
    this.presses.push([ka, kind >= 2])
  }

  /** When the next #LEVELHOLD, branch judgement or #SECTION is; undefined when none is left. */
  get nextCheckpointAt(): number | undefined {
    return this.timeline[this.nextEvent]?.time
  }

  /**
   * A press of don or ka at a chart time, after advancing the play to it: the judgment of the
   * note it went to (a mine hit is Bad), Roll for a hit on a long note, undefined for an empty
   * hit or a Kadon's first colour; and everything the step judged.
   */
  hit(ka: boolean, time: number): [Judgment | undefined, Judged[]] {
    const result = this.press(ka, time)
    this.look(time)
    return [result, this.takeJudged()]
  }

  /** What was judged since this was last asked, in order. */
  takeJudged(): Judged[] {
    const judged = this.judged
    this.judged = []
    return judged
  }

  /** `advance` without a recorded play's presses, and without `look`. */
  run(time: number, auto: boolean): void {
    // A long frame is split at each reset and decision: future hits must not affect an earlier
    // checkpoint. Notes due at the same time come first, as in OpenTaiko.
    const timeline = this.timeline
    while (this.nextEvent < timeline.length && timeline[this.nextEvent].time <= time) {
      const checkpoint = timeline[this.nextEvent++]
      this.advanceNotes(checkpoint.time, auto)
      if (checkpoint.kind === LEVEL_HOLD) {
        this.isLevelHeld = true
      } else if (checkpoint.kind === BRANCH) {
        this.selectBranch(checkpoint.branch)
      } else {
        // Like OpenTaiko, a #SECTION on any route of a branch resets the counts.
        clearTally(this.all)
        clearTally(this.big)
      }
    }
    this.advanceNotes(time, auto)
  }

  /** The value of a branch's condition, compared against its thresholds when it is decided. */
  private branchValue(id: number): number {
    const branch = this.chart.branches[id]
    const t = branch.bigOnly ? this.big : this.all
    const notes = t.good + t.ok + t.bad
    switch (branch.condition) {
      // p: 良 = 1, 可 = 0.5, 不可 and misses = 0.
      case BranchCondition.Accuracy:
        return percent(t.good + t.ok * 0.5, notes)
      // pp: the share of 良.
      case BranchCondition.PercentPerfect:
        return percent(t.good, notes)
      case BranchCondition.JudgePerfect:
        return t.good
      case BranchCondition.JudgeGood:
        return t.ok
      case BranchCondition.JudgeBad:
        return t.bad
      // r: drumroll, balloon and kusudama hits.
      case BranchCondition.Drumroll:
        return t.rolls
      case BranchCondition.BalloonHits:
        return t.balloons
      // s: the score so far, from notes, drumrolls and balloons alike.
      case BranchCondition.Score:
        return this.countedScore
      default:
        return 0
    }
  }

  private selectBranch(id: number): void {
    const value = this.forced !== undefined ? 0 : this.branchValue(id)
    const branch = this.chart.branches[id]
    // A #LEVELHOLD reached, or an empty or unreadable condition, keeps the route played so far
    // (Normal at first). Else the thresholds of the route being played decide.
    const kept = this.isLevelHeld || branch.condition === BranchCondition.None
    const chosen = resolveRoute(branch, this.forced ?? (kept ? this.currentBranch : chooseRoute(branch, value, this.currentBranch)))
    if (branch.holdRoutes[chosen]) this.isLevelHeld = true
    this.selected[id] = chosen
    // Counts carry on into the next branch; only #SECTION resets them.
    this.currentBranch = chosen
    this.lastBranchValue = value
  }

  private advanceNotes(time: number, auto: boolean): void {
    const notes = this.chart.notes
    if (!this.timeSorted) {
      for (let i = 0; i < notes.length; i++) this.advanceNote(i, time, auto)
      return
    }
    // Same index order as a full scan: every pending note is before head.
    const pending = this.pending
    const revisit = this.revisit
    revisit.length = 0
    for (let k = 0; k < pending.length; k++) {
      if (this.advanceNote(pending[k], time, auto)) revisit.push(pending[k])
    }
    for (; this.head < notes.length && notes[this.head].time <= time; this.head++) {
      if (this.advanceNote(this.head, time, auto)) revisit.push(this.head)
    }
    this.pending = revisit
    this.revisit = pending
  }

  /**
   * Brings note `i` up to a time: autoplay strikes it, and a window that passed resolves it.
   * Returns whether the note may still need a later visit: unresolved and active, or on a
   * branch not decided yet.
   */
  private advanceNote(i: number, time: number, auto: boolean): boolean {
    const resolved = this.resolvedNotes
    if (resolved[i]) return false
    const note = this.chart.notes[i]
    if (!this.active(note.branchId, note.route)) return this.selected[note.branchId] === UNDECIDED
    if (note.time > time) return true
    if (isLong(note)) {
      if (auto && time >= this.practiceStart) {
        const expected = autoLongHits(note, time, this.practiceStart)
        while (!resolved[i] && this.longHits[i] < expected) this.hitLong(i, autoStrikeAt(note, this.longHits[i], this.practiceStart))
      }
      if (time > note.endTime && !resolved[i]) resolved[i] = true
    } else if (auto && !isMine(note)) {
      // Autoplay leaves a mine alone.
      this.resolve(i, Judgment.Good)
    } else if (isAdlib(note) || isMine(note)) {
      // An Ad-Lib or mine nobody hit past its 可 window just goes: never 不可, never a miss.
      if (time - note.time > this.okWindow) resolved[i] = true
    } else if (time - note.time > this.badWindow) {
      this.missed[i] = true
      this.resolve(i, Judgment.Bad)
    }
    return !resolved[i]
  }

  private press(ka: boolean, time: number): Judgment | undefined {
    this.run(time, false)
    const notes = this.chart.notes
    // Don and ka are separate lanes, so a press judges the front of its own colour's lane
    // regardless of a pending note of the other colour. A Kadon is in both lanes.
    let target = this.nextInLane(ka, 0)
    if (target !== NONE && time > notes[target].time + this.okWindow) {
      // A front note already past 可 yields to the next note of its lane once that one is
      // within 可, unless any other pending note lies between them.
      const next = this.nextInLane(ka, target + 1)
      if (next !== NONE && time > notes[next].time - this.okWindow && !this.pendingBetween(target, next)) target = next
    }
    const kadonCompletes = target !== NONE && this.kadonWaits(target, time) && this.kadonFirstKa !== ka
    const nearest = kadonCompletes ? NONE : this.nearestTarget(target, time)
    if (nearest !== NONE) {
      // A mine hit is shown as 不可.
      if (isMine(notes[nearest])) {
        this.explode(nearest)
        return Judgment.Bad
      }
      const result = Math.abs(notes[nearest].time - time) <= this.goodWindow ? Judgment.Good : Judgment.Ok
      const offsetMs = (time - notes[nearest].time) * 1000
      this.pressedOffset = offsetMs
      this.hitTimings.push(offsetMs)
      this.resolve(nearest, result)
      return result
    }
    if (target !== NONE) {
      // OpenTaiko's swap note: the other colour within the wait completes it, judged at the first hit.
      const completes = this.kadonWaits(target, time) && this.kadonFirstKa !== ka
      const judgedAt = completes ? this.kadonFirstHit : time
      const delta = Math.abs(notes[target].time - judgedAt)
      if (delta <= this.badWindow) {
        const result = delta <= this.goodWindow ? Judgment.Good : delta <= this.okWindow ? Judgment.Ok : Judgment.Bad
        if (isKadon(notes[target]) && !completes && (result !== Judgment.Bad || this.kadonWaits(target, time))) {
          // A good or ok first hit waits; the same colour again is an empty hit. A wait that
          // ran out starts over, and the note is missed once its window passes.
          if (!this.kadonWaits(target, time)) {
            this.kadonWaiting = target
            this.kadonFirstHit = time
            this.kadonFirstKa = ka
          }
          return undefined
        }
        if (this.kadonWaiting === target) this.kadonWaiting = NONE
        const offsetMs = (judgedAt - notes[target].time) * 1000
        this.pressedOffset = offsetMs
        this.hitTimings.push(offsetMs)
        this.resolve(target, result)
        return result
      }
    }
    const roll = this.hittableLong(ka, time)
    if (roll === NONE) return undefined
    this.hitLong(roll, time)
    return Judgment.Roll
  }

  /** `nearestTarget`'s look at one note: an Ad-Lib or mine still to play, within 可 of the press. */
  private consider(i: number, time: number): void {
    const note = this.chart.notes[i]
    if (!this.isPending(i) || !(isAdlib(note) || isMine(note))) return
    const d = note.time - time
    if (Math.abs(d) > this.okWindow) return
    if (d <= 0) this.nearPast = i
    else if (this.nearFuture === NONE) this.nearFuture = i
  }

  /**
   * The judged-from-nearest notes, the Ad-Lib and the mine: either colour, taken only within 可
   * (a press in their 不可 range goes on as if they were not there). The latest past one hides
   * the older notes; a past note after it within 可 comes first; past and future then go to the
   * nearer when the past one is an Ad-Lib or mine, else to the past note unless only it is 不可.
   * NONE when the press goes to `target` as before.
   */
  private nearestTarget(target: number, time: number): number {
    const notes = this.chart.notes
    this.nearPast = NONE
    this.nearFuture = NONE
    let from = 0
    if (this.timeSorted) {
      for (let k = 0; k < this.pending.length; k++) this.consider(this.pending[k], time)
      from = this.head
    }
    for (let i = from; i < notes.length && (!this.timeSorted || notes[i].time <= time + this.okWindow); i++) this.consider(i, time)
    const past = this.nearPast
    let future = this.nearFuture
    if (past === NONE && future === NONE) return NONE

    const offset = target !== NONE ? notes[target].time - time : Infinity
    const note = Math.abs(offset) <= this.badWindow
    const noteBad = Math.abs(offset) > this.okWindow
    const notePast = note && offset <= 0 && (past === NONE || notes[target].time > notes[past].time)
    if (notePast && !noteBad) return NONE
    // The note itself may be the first future one.
    const noteFirst = note && offset > 0 && (future === NONE || notes[target].time < notes[future].time)
    // Only a 不可 past note, or none: the first future one (the note itself gives NONE).
    if (noteFirst) future = NONE
    if (past === NONE) return future
    if (!noteFirst && future === NONE) return past
    const futureOffset = noteFirst ? offset : notes[future].time - time
    return futureOffset < time - notes[past].time ? future : past
  }

  private kadonWaits(i: number, time: number): boolean {
    return this.kadonWaiting === i && this.isPending(i) && time - this.kadonFirstHit < this.kadonWait
  }

  /** Whether a note is played and has no result yet. */
  isPending(i: number): boolean {
    const note = this.chart.notes[i]
    return !this.resolvedNotes[i] && this.active(note.branchId, note.route)
  }

  private pendingBetween(first: number, last: number): boolean {
    for (let i = first + 1; i < last; i++) {
      if (this.isPending(i)) return true
    }
    return false
  }

  private canHitLong(i: number, ka: boolean, time: number): boolean {
    const n = this.chart.notes[i]
    return this.isPending(i) && isLong(n) && time >= Math.max(n.time, this.practiceStart) && time <= n.endTime && (!isBalloon(n) || !ka)
  }

  /**
   * Earliest long note this press can count for. A hittable one has started, so it is pending
   * or among the started notes from head.
   */
  private hittableLong(ka: boolean, time: number): number {
    const notes = this.chart.notes
    let from = 0
    if (this.timeSorted) {
      for (let k = 0; k < this.pending.length; k++) {
        if (this.canHitLong(this.pending[k], ka, time)) return this.pending[k]
      }
      from = this.head
    }
    for (let i = from; i < notes.length && (!this.timeSorted || notes[i].time <= time); i++) {
      if (this.canHitLong(i, ka, time)) return i
    }
    return NONE
  }

  private isLaneNote(i: number, ka: boolean): boolean {
    const n = this.chart.notes[i]
    return this.isPending(i) && !isLong(n) && !isAdlib(n) && !isMine(n) && (isKa(n) === ka || isKadon(n))
  }

  /**
   * Earliest pending don (ka = false) or ka note from index `start`; big notes share the lane,
   * a Kadon is in both. Ad-Libs and mines are left to `nearestTarget`.
   */
  private nextInLane(ka: boolean, start: number): number {
    const notes = this.chart.notes
    if (this.timeSorted) {
      for (let k = 0; k < this.pending.length; k++) {
        const i = this.pending[k]
        if (i >= start && this.isLaneNote(i, ka)) return i
      }
      start = Math.max(start, this.head)
    }
    for (let i = start; i < notes.length; i++) {
      if (this.isLaneNote(i, ka)) return i
    }
    return NONE
  }

  private report(i: number, judgment: Judgment, popped = false): void {
    // A long note is gone once it is done (a balloon popped); another note once it is hit.
    this.gone[i] = judgment === Judgment.Roll ? this.resolvedNotes[i] : !this.missed[i]
    this.judged.push({ note: i, judgment, missed: this.missed[i], exploded: this.exploded[i], offsetMs: this.pressedOffset, popped })
    this.pressedOffset = undefined
  }

  /** One hit on long note `i`, at a chart time. */
  private hitLong(i: number, time: number): void {
    const note = this.chart.notes[i]
    const balloon = isBalloon(note)
    this.longHits[i]++
    this.rolls++
    this.score += scoring.LONG_HIT_POINTS
    // r counts every roll hit, balloons and kusudama included; rb only the balloons.
    this.all.rolls++
    if (balloon) this.all.balloons++
    if (note.kind === NoteKind.BigRoll || note.kind === NoteKind.Kusudama) {
      this.big.rolls++
      if (balloon) this.big.balloons++
    }
    this.countedScore += scoring.LONG_HIT_POINTS
    const ball = this.kusudamas[i]
    const popped = ball !== undefined ? ball.hit(this, time) : balloon && this.longHits[i] === note.balloonHits
    if (popped) this.resolvedNotes[i] = true
    this.report(i, Judgment.Roll, popped)
  }

  /**
   * A mine hit: the combo breaks and the gauge takes the mine's damage, but it scores nothing
   * and is not counted as 不可 (nor by branch conditions). Shown as 不可.
   */
  private explode(i: number): void {
    this.resolvedNotes[i] = true
    this.exploded[i] = true
    this.minesHit++
    this.combo = 0
    this.faceStarts.fill(Infinity)
    this.gaugeState.applyMine()
    this.report(i, Judgment.Bad)
  }

  /** Gives note `i` its result: the counts, combo, score, gauge and branch statistics follow. */
  private resolve(i: number, result: Judgment): void {
    this.resolvedNotes[i] = true
    const note = this.chart.notes[i]
    // The route whose gauge increments a note uses: its own inside a branch section, the route
    // being played elsewhere.
    const route = note.branchId >= 0 ? note.route : this.currentBranch
    const points = result === Judgment.Good ? this.scoring.goodPoints : result === Judgment.Ok ? this.scoring.okPoints : 0
    if (result === Judgment.Bad) {
      this.bad++
      this.combo = 0
      this.faceStarts.fill(Infinity)
    } else {
      if (isAdlib(note)) {
        if (result === Judgment.Good) this.adlibGood++
        else this.adlibOk++
      } else if (result === Judgment.Good) {
        this.good++
      } else {
        this.ok++
      }
      this.combo++
      this.maxCombo = Math.max(this.maxCombo, this.combo)
      // From the next whole beat.
      const tier = this.combo === 10 ? 0 : this.combo === 50 ? 1 : this.combo === 100 ? 2 : NONE
      if (tier !== NONE) this.faceStarts[tier] = Math.ceil(note.beat - BEAT_TOLERANCE)
    }
    this.score += points
    this.gaugeState.apply(result === Judgment.Good ? 0 : result === Judgment.Ok ? 1 : 2, route)
    this.count(this.all, result)
    if (note.kind === NoteKind.BigDon || note.kind === NoteKind.BigKa) this.count(this.big, result)
    this.countedScore += points
    this.report(i, result)
  }

  private count(tally: Tally, result: Judgment): void {
    if (result === Judgment.Good) tally.good++
    else if (result === Judgment.Ok) tally.ok++
    else tally.bad++
  }

  /** How early or late the judged presses were, as OurTaikoView_Web reports a finished replay. */
  summary(): Summary {
    let early = 0
    let late = 0
    let count = 0
    let mean = 0
    let m2 = 0
    for (const offset of this.hitTimings) {
      if (offset < 0) early++
      else if (offset > 0) late++
      const delta = offset - mean
      count++
      mean += delta / count
      m2 += delta * (offset - mean)
    }
    // .NET Math.Round(value, 2): to even, by scaling.
    return {
      hits: count,
      early,
      late,
      meanMs: count > 0 ? roundDigits(mean, 2) : undefined,
      deviationMs: count > 1 ? roundDigits(Math.sqrt(Math.max(0, m2 / count)), 2) : undefined,
    }
  }
}

/** Truncated percentage, as the reference player compares p. */
function percent(points: number, notes: number): number {
  return notes === 0 ? 0 : Math.max(0, Math.min(100, toI32((points / notes) * 100)))
}

/**
 * Autoplay's rate on a long note from `start`: a drumroll at AUTO_ROLL_RATE, the first hit on
 * the start. A balloon or kusudama is struck evenly so that its last needed hit lands on the
 * tail, however slow that is, but never faster than AUTO_BALLOON_MAX_RATE. A count of 1 breaks
 * on the first hit; 0 never breaks.
 */
export function autoLongRate(note: ChartNote, start: number): number {
  if (!isBalloon(note) || note.balloonHits <= 1) return AUTO_ROLL_RATE
  const length = note.endTime - start
  if (length <= 0) return AUTO_BALLOON_MAX_RATE
  return Math.min(AUTO_BALLOON_MAX_RATE, (note.balloonHits - 1) / length)
}

/**
 * How many hits autoplay has made on a long note by a time, from its start (or the practice
 * start); not stopped at a balloon's count.
 */
export function autoLongHits(note: ChartNote, time: number, practiceStart: number): number {
  const start = Math.max(note.time, practiceStart)
  // The epsilon keeps a hit due exactly on a time (the tail above all) from rounding away.
  return toI32(Math.max(0, Math.min(time, note.endTime) - start) * autoLongRate(note, start) + 1e-9) + 1
}

/**
 * When autoplay's hit after `made` others on a long note is due, from its start (or the practice
 * start). The last one is due on the tail, not where rounding puts it.
 */
export function autoStrikeAt(note: ChartNote, made: number, practiceStart: number): number {
  const start = Math.max(note.time, practiceStart)
  return Math.max(start, Math.min(note.endTime, start + made / autoLongRate(note, start)))
}
