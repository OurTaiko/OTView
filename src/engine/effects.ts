// What moves after a hit, as the game's clips and paths have it (its Generated/Clips, NoteArcPath,
// GaugeHitEffectLayout): notes flying to the soul gauge, the burst where they land, the ring and
// the face at the judge, the points added, the numbers' stretch, the change of a branch's route.
// Those that belong to the chart are timed on the chart's clock (`time`); the numbers and the
// drum run on the play's own clock (`now`: real seconds that only pass while it plays). Both
// stand still while the play is paused.

import { Judgment, Kind, type ChartNote, type Frame, type Judged, type Press } from './core'
import { curve } from './painter'

export const JUDGE_X = 618
export const JUDGE_Y = 386

/** How many of the gauge's 50 cells are lit. */
export function cells(gauge: number): number {
  return Math.min(Math.max(Math.floor(gauge * 50), 0), 50)
}

/**
 * How far a changed number's digits grow upwards (TextStretch.anim): up for 50 ms, then down in
 * steps of 16.57 ms past its rest.
 */
export function stretch(since: number): number {
  if (since < 0) return 0
  if (since < 0.05) return 2 + since * 200
  if (since < 0.166) return 10 - 2 * Math.floor((since - 0.05) / 0.01657)
  return 0
}

/**
 * The kusudama's motion (KusudamaMotion.cs), in seconds since its first hit (`shown`), its last
 * one (`hit`) and since it broke (`popped`).
 */
export const ball = {
  /** It drops in and settles; the counter shows from then on. */
  DROP: 0.33333,
  /** Broken, it stays and then fades: gone after this. */
  GONE: 0.816,
  easeOut: (t: number) => t * (2 - t),
  /** How far it has come down. */
  drop(shown: number): number {
    if (shown <= 0) return 0
    if (shown < 0.25) return 1080 * ball.easeOut(shown / 0.25)
    if (shown < ball.DROP) return 1080 - 150 * ((shown - 0.25) / (ball.DROP - 0.25)) ** 2
    return 930
  },
  /** Where 連打!! is from its place: up after the drop, a little back, bobbing every second. */
  caption(shown: number): number {
    const t = shown - ball.DROP
    let moved = -360
    if (t <= 0) moved = 0
    else if (t < 0.11667) moved = -420 * ball.easeOut(t / 0.11667)
    else if (t < 0.23334) moved = -420 + 60 * ball.easeOut((t - 0.11667) / 0.11667)
    const phase = Math.max(shown, 0) % 1
    return moved + 120 * (phase < 0.5 ? phase : 1 - phase)
  },
  captionAlpha(shown: number, popped: number | null): number {
    const fading = popped === null ? 0 : Math.min(Math.max(popped / 0.2, 0), 1)
    return Math.min(Math.min(Math.max((shown - ball.DROP) / 0.08333, 0), 1), 1 - fading)
  },
  /** Each hit swells it. */
  size: (hit: number) =>
    curve(
      [
        [0, 1],
        [0.1, 1.05],
        [0.2, 1.05],
        [0.3, 1],
      ],
      hit,
    ),
  /** Which of its five pictures: whole, then opening a tenth of a second each. */
  open: (popped: number | null) => (popped === null ? 0 : Math.min(Math.max(Math.ceil(popped / 0.1), 0), 4)),
  alpha: (popped: number | null) => 1 - (popped === null ? 0 : Math.min(Math.max((popped - 0.666) / 0.15, 0), 1)),
}

/** A flying note: 30 frames of 16.67 ms along a curve from the judge to the soul. */
export const ARC_FRAME = 0.01667
export const ARC_SECONDS = 30 * ARC_FRAME

/**
 * The note's centre in the lane's own coordinates, `progress` (0–1) of the way. A judge moved by
 * #JPOSSCROLL (`shift`) is where it leaves from; the displacement fades along the way.
 */
export function arc(progress: number, shiftX: number, shiftY: number): [number, number] {
  // NoteArcPath.Position: a cubic whose handles go with their ends, so a moved judge moves the
  // way the note leaves and not where it lands.
  const t = Math.min(Math.max(progress, 0), 1)
  const u = 1 - t
  const [a, b] = [3 * u * u * t, 3 * u * t * t]
  const [near, far] = [u * u * u + a, b + t * t * t]
  return [near * (618 + shiftX) + a * 196.8 + far * 1834 - b * 300.4, near * (110 + shiftY) - a * 474.8 + far * -30 - b * 419.3]
}

/**
 * The sparks a big note leaves where it has passed (NoteArcView.ShowTrails): nine of them, the
 * first five frames into the flight and one every three after, each at a point of the way and
 * thirteen frames long. They outlast the flight.
 */
export const trail = {
  COUNT: 9,
  FRAMES: 13,
  /** How many frames into the flight the n-th spark starts. */
  starts: (n: number) => 5 + 3 * n,
  /** How far along the way it is. */
  progress: (n: number) => (2.58 + 3.085 * n) / 30,
  /** Frames from a big note's leaving until its last spark is out. */
  LASTS: 5 + 3 * 8 + 13,
}

/** A note on its way to the gauge: its sprite in the notes' atlas. */
export type Flying = { sprite: string; start: number; shiftX: number; shiftY: number }
/** Where a big note left from and when, for its sparks. */
export type Trail = { start: number; shiftX: number; shiftY: number }
/** A hit at the judge, for the face and the ring. */
export type Hit = { good: boolean; big: boolean; start: number }
/** A long note being hit: when its first and last hits were, and when it burst. */
export type Long = { note: number; first: number; last: number; popped: number | null }

/** Six misses in a row darken the band over the lane. */
const DARK_AFTER = 6

export class Effects {
  flying: Flying[] = []
  trails: Trail[] = []
  /** The last note that reached the gauge, and when. */
  landed: { sprite: string; at: number } | null = null
  hit: Hit | null = null
  /** The last big hit, for the rays around the ring: a small hit after it does not end them. */
  rays: { good: boolean; start: number } | null = null
  /** Points added to the score, and when (`now`). */
  additions: { points: number; at: number }[] = []
  scoreChanged: number | null = null
  comboChanged: number | null = null
  /** The route the lane showed before this one, and when it changed. */
  branchChanged: { before: number; at: number } | null = null
  /** The balloon, the drumroll and the kusudama whose counters are up. */
  balloon: Long | null = null
  roll: Long | null = null
  ball: Long | null = null
  /** The combo last called out (50, then each hundred), and when. */
  called: { combo: number; at: number } | null = null
  /** The gauge cell that last lit up, counted from 1, and when. */
  cell: { cell: number; at: number } | null = null
  /** When the gauge became full, while it is. */
  fullSince: number | null = null
  /** The last judgment's text over the judge, and when (`now`). */
  judged: { judgment: number; at: number } | null = null
  /** How late (positive) a recorded play's last press was in ms, and when (`now`). */
  timing: { offset: number; at: number } | null = null
  /** When each half of the drum was last struck (`now`): don left, don right, ka left, ka right. */
  struck: (number | null)[] = [null, null, null, null]
  /** Drumroll hits since they were last asked for. */
  rolled = 0
  private missed = 0
  private lastKa = false
  private rightHand = false
  private cells: number
  private score: number
  private combo: number
  private branch: number

  /** Nothing moving, the numbers as the play has them now. */
  constructor(frame: Frame) {
    this.score = frame.score
    this.combo = frame.combo
    this.branch = frame.route
    this.cells = cells(frame.gauge)
    this.fullSince = frame.full ? Number.NEGATIVE_INFINITY : null
  }

  get dark(): boolean {
    return this.missed >= DARK_AFTER
  }

  /** A press of a recorded or a live play: the drum shows it. */
  press(press: Press, now: number): void {
    this.lastKa = press.ka
    this.struck[(press.ka ? 2 : 0) + (press.right ? 1 : 0)] = now
  }

  /**
   * Starts what a judged note starts. `auto`: the chart is playing itself, striking with
   * alternate hands.
   */
  judge(event: Judged, note: ChartNote, frame: Frame, time: number, now: number, auto: boolean): void {
    const ka = note.kind === Kind.Ka || note.kind === Kind.BigKa
    if (auto && !event.missed) {
      this.struck[(ka ? 2 : 0) + (this.rightHand ? 1 : 0)] = now
      this.rightHand = !this.rightHand
    }
    if (event.judgment !== Judgment.Roll && !event.missed) this.judged = { judgment: event.judgment, at: now }
    if (event.offsetMs !== null) this.timing = { offset: event.offsetMs, at: now }

    const isBalloon = note.kind === Kind.Balloon || note.kind === Kind.Kusudama
    if (event.judgment === Judgment.Bad) this.missed += 1
    else if (event.judgment === Judgment.Roll) {
      const slot = note.kind === Kind.Balloon ? 'balloon' : note.kind === Kind.Kusudama ? 'ball' : 'roll'
      if (slot === 'roll') this.rolled += 1
      const before = this[slot]
      const first = before && before.note === event.note ? before.first : time
      const popped = isBalloon && event.hits >= note.hits ? time : null
      this[slot] = { note: event.note, first, last: time, popped }
    } else this.missed = 0

    const good = event.judgment === Judgment.Good || event.judgment === Judgment.Ok
    if (good) {
      const big = note.kind === Kind.BigDon || note.kind === Kind.BigKa || note.kind === Kind.Kadon
      this.hit = { good: event.judgment === Judgment.Good, big, start: time }
      if (big) this.rays = { good: event.judgment === Judgment.Good, start: time }
    }
    const small = this.lastKa ? 'Note2' : 'Note1'
    let sprite: string
    if (good) {
      const byKind: Record<number, string> = {
        [Kind.Don]: 'Note1',
        [Kind.Ka]: 'Note2',
        [Kind.BigDon]: 'Note3',
        [Kind.BigKa]: 'Note4',
        [Kind.Kadon]: 'Note16',
        [Kind.AdLib]: small,
      }
      const found = byKind[note.kind]
      if (!found) return
      sprite = found
    } else if (event.judgment !== Judgment.Roll || note.kind === Kind.Kusudama) return
    else if (note.kind === Kind.Balloon) {
      if (event.hits !== note.hits) return
      sprite = 'Note3'
    } else if (note.kind === Kind.BigRoll) sprite = this.lastKa ? 'Note4' : 'Note3'
    else sprite = small
    const from = { start: time, shiftX: frame.judgeX - JUDGE_X, shiftY: frame.judgeY - JUDGE_Y }
    this.flying.push({ sprite, ...from })
    // Big ones (a popped balloon flies as one) leave sparks behind.
    if (sprite === 'Note3' || sprite === 'Note4' || sprite === 'Note16') this.trails.push(from)
  }

  /**
   * The chart was replaced under a play that goes on: the numbers are the new play's without
   * anything starting, what is in the air flies on, and a long note being hit is `find`'s in the new
   * chart (null: it is gone).
   */
  rebase(frame: Frame, find: (note: number) => number | null): void {
    this.score = frame.score
    this.combo = frame.combo
    this.branch = frame.route
    this.cells = cells(frame.gauge)
    if (this.cell && this.cell.cell !== this.cells) this.cell = null
    this.fullSince = frame.full ? (this.fullSince ?? Number.NEGATIVE_INFINITY) : null
    for (const slot of ['balloon', 'roll', 'ball'] as const) {
      const long = this[slot]
      if (!long) continue
      const note = find(long.note)
      this[slot] = note === null ? null : { ...long, note }
    }
  }

  /** After a step of the play: what changed starts moving, what is over goes. */
  follow(frame: Frame, time: number, now: number): void {
    if (frame.score !== this.score) {
      if (frame.score > this.score) this.additions.push({ points: frame.score - this.score, at: now })
      this.score = frame.score
      this.scoreChanged = now
    }
    if (this.additions.length && now - this.additions[0].at >= 0.4467) this.additions = this.additions.filter(({ at }) => now - at < 0.4467)
    if (frame.combo !== this.combo) {
      this.combo = frame.combo
      this.comboChanged = now
      if (frame.combo === 50 || (frame.combo > 0 && frame.combo % 100 === 0)) this.called = { combo: frame.combo, at: time }
    }
    const lit = cells(frame.gauge)
    if (lit !== this.cells) {
      this.cell = lit > this.cells ? { cell: lit, at: time } : null
      this.cells = lit
    }
    this.fullSince = frame.full ? (this.fullSince ?? time) : null
    if (frame.route !== this.branch) {
      this.branchChanged = { before: this.branch, at: time }
      this.branch = frame.route
    }
    if (this.flying.length && time - this.flying[0].start >= ARC_SECONDS) {
      for (const note of this.flying) {
        if (time - note.start >= ARC_SECONDS) this.landed = { sprite: note.sprite, at: note.start + ARC_SECONDS }
      }
      this.flying = this.flying.filter((note) => time - note.start < ARC_SECONDS)
    }
    if (this.trails.length && time - this.trails[0].start >= trail.LASTS * ARC_FRAME) {
      this.trails = this.trails.filter((left) => time - left.start < trail.LASTS * ARC_FRAME)
    }
  }
}
