// src/play against the game's own `PlaySession` (C#, through reference/play): generated charts
// with every kind of note and branch, played by autoplay, by generated presses, from a practice
// start and as a recorded play, at several rates; and two such charts of one song by two seats at
// once, sharing their kusudama and holding hands, or in a remote match,
// each as it is alone. After every step the two must agree on
// everything a play keeps and on everything the step judged.
//
// Frames and presses at random times never land on an edge, so each chart is also played with
// steps exactly on its own times and presses exactly on the edges of the windows. A few charts
// written by hand cover the courses and levels the generated ones are never of, and the soul
// gauge is compared by itself for every count of notes. Every chart is compared as it is read,
// and what a recorded play's JSON is read as.
//
// The C# side is one run of reference/play over everything at once: the jobs are written to
// reference/out/play/jobs.jsonl, the game's answers come back in answers.bin, and the same jobs
// are then played here and compared number by number. A job that differs is left beside them
// as failed-*.json (one line reference/play takes) with its chart as failed-*.tja.

import { execFileSync, spawnSync } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync, writeSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import * as canonical from 'tjaparser/canonical'
import { BranchRoute, NoteKind, isBalloon, isKa, isKadon, isLong, type ChartNote, type NoteRef, type TaikoChart } from 'tjaparser/chart'
import * as lines from 'tjaparser/lines'
import { TjaError } from 'tjaparser/parser'
import * as songInfo from 'tjaparser/songInfo'
import {
  BAD_WINDOW,
  GOOD_WINDOW,
  Judgment,
  KADON_WAIT,
  OK_WINDOW,
  header,
  load,
  loadReplay,
  pair,
  play,
  playTogether,
  practice,
  readRecord,
  type Judged,
  type Kusudama,
  type Loaded,
  type Pair,
  type PlaySession,
  type Side,
} from '../src/play'
import { MAXIMUM_POINTS, SoulGauge } from '../src/play/gauge'

const here = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const project = join(here, 'reference/play')
const out = join(here, 'reference/out/play')
// The checkouts reference/play compiles, read-only: the sibling ones, or those these name.
const parserCheckout = resolve(here, process.env.TJAPARSER ?? '../TJAParser')
const gameCheckout = resolve(here, process.env.OURTAIKOPLAY ?? '../OurTaikoPlay')

/** Why the game's side cannot be run here; undefined when it can. */
function unavailable(): string | undefined {
  if (!existsSync(join(parserCheckout, 'Runtime/TjaParser.cs'))) return `no TJAParser checkout at ${parserCheckout} (TJAPARSER names another)`
  if (!existsSync(join(gameCheckout, 'Assets/OurTaiko/Runtime/Core/PlaySession.cs'))) {
    return `no OurTaikoPlay checkout at ${gameCheckout} (OURTAIKOPLAY names another)`
  }
  const dotnet = spawnSync('dotnet', ['--version'], { encoding: 'utf8' })
  if (dotnet.error || dotnet.status !== 0) return 'dotnet (the .NET 10 SDK) is not installed'
  return undefined
}

const MASK = (1n << 64n) - 1n

/** xorshift64*: the charts and presses are the same on every run. */
class Random {
  private state: bigint

  constructor(seed: number, multiplier: bigint) {
    this.state = ((BigInt(seed) * multiplier) & MASK) | 1n
  }

  next(): bigint {
    let state = this.state
    state ^= state >> 12n
    state ^= (state << 25n) & MASK
    state ^= state >> 27n
    this.state = state
    return (state * 0x2545f4914f6cdd1dn) & MASK
  }

  below(n: number): number {
    return Number(this.next() % BigInt(n))
  }

  chance(percent: number): boolean {
    return this.below(100) < percent
  }

  unit(): number {
    return Number(this.next() >> 11n) / 2 ** 53
  }

  pick<T>(items: readonly T[]): T {
    return items[this.below(items.length)]
  }
}

/** One measure of notes: mostly single notes and rests, now and then a long note with its end. */
function measure(random: Random, dense: boolean): string {
  const slots = [4, 8, 8, 16, 12][random.below(5)]
  let text = ''
  let open = false
  for (let i = 0; i < slots; i++) {
    const roll = random.below(100)
    if (open) {
      if (random.chance(35)) {
        open = false
        text += '8'
      } else {
        text += '0'
      }
    } else if (roll < (dense ? 55 : 35)) {
      text += random.pick(['1', '1', '1', '2', '2', '3', '4', 'G', 'F', 'C', 'A', 'B'])
    } else if (roll < (dense ? 62 : 42)) {
      open = true
      text += random.pick(['5', '6', '7', '9', '7'])
    } else {
      text += '0'
    }
  }
  if (open) text += '8'
  return text + ',\n'
}

/** A number written so that −0 keeps its sign. */
function written(value: number): string {
  return Object.is(value, -0) ? '-0' : String(value)
}

function generate(seed: number): string {
  const random = new Random(seed, 0x9e3779b97f4a7c15n)
  const course = random.pick(['Easy', 'Normal', 'Hard', 'Oni', 'Oni', 'Edit'])
  const level = random.below(11)
  const balloons: number[] = []
  for (let i = 0; i < 40; i++) balloons.push(random.below(12))
  const bpm = 60 + random.below(180)
  const offset = -random.below(30) / 10
  let text = `TITLE:generated ${seed}\nBPM:${bpm}\nOFFSET:${written(offset)}\nCOURSE:${course}\nLEVEL:${level}\nBALLOON:${balloons.join(',')}\n#START\n`
  const dense = random.chance(50)
  const complete = random.chance(70)
  const parts = 6 + random.below(10)
  for (let part = 0; part < parts; part++) {
    const what = random.below(100)
    if (what <= 5) {
      text += random.chance(50) ? '#GOGOSTART\n' : '#GOGOEND\n'
    } else if (what <= 9) {
      text += `#BPMCHANGE ${80 + random.below(160)}\n`
    } else if (what <= 11) {
      text += `#DELAY ${written(random.below(40) / 100)}\n`
    } else if (what <= 13) {
      const scale = 0.5 + random.unit()
      const distance = 50 + random.below(200)
      text += `#JPOSSCROLL ${written(scale)} ${distance} ${random.below(2)}\n`
    } else if (what <= 15) {
      const alpha = random.below(101)
      text += `#LANE_ALPHA ${alpha} ${random.below(900)}\n`
    } else if (what <= 18) {
      text += '#SECTION\n'
    } else if (what === 19) {
      text += '#LEVELHOLD\n'
    } else if (what <= 21) {
      text += `#MEASURE ${2 + random.below(4)}/4\n`
    } else if (what <= 40) {
      const kind = random.pick(['p', 'p', 'r', 's', 'pp', 'jp', 'jg', 'jb', 'rb', 'P', 'R'])
      let expert: number
      let master: number
      if (kind === 'p' || kind === 'pp' || kind === 'P') {
        expert = random.below(90)
        master = random.below(101)
      } else if (kind === 's') {
        expert = random.below(40) * 1000
        master = random.below(80) * 1000
      } else {
        expert = random.below(6)
        master = random.below(12)
      }
      text += `#BRANCHSTART ${kind},${expert},${master}\n`
      const lengths = 1 + random.below(3)
      for (const route of ['#N', '#E', '#M']) {
        // An incomplete branch leaves out #M, or #E and #M.
        if (!complete && route !== '#N' && random.chance(40)) break
        text += route + '\n'
        for (let i = 0; i < lengths; i++) {
          if (random.chance(8)) text += '#SECTION\n'
          if (random.chance(4)) text += '#LEVELHOLD\n'
          text += measure(random, dense)
        }
      }
      if (random.chance(70)) text += '#BRANCHEND\n'
    }
    text += measure(random, dense)
  }
  return text + '#END\n'
}

type Press = { at: number; ka: boolean; right: boolean }

/** A total order for the numbers a press can be at. */
function totalOrder(a: number, b: number): number {
  if (a < b) return -1
  if (a > b) return 1
  return Number(Object.is(b, -0)) - Number(Object.is(a, -0))
}

/** Presses for a chart: around its notes in every window and in either colour, and some into the void. */
function pressesFor(random: Random, chart: TaikoChart, rate: number): Press[] {
  const presses: Press[] = []
  for (const note of chart.notes) {
    if (isLong(note)) {
      let at = note.time - 0.05
      while (at < note.endTime + 0.05) {
        if (random.chance(60)) {
          const ka = random.chance(15)
          presses.push({ at, ka, right: random.chance(50) })
        }
        at += 0.02 + random.unit() * 0.2
      }
      continue
    }
    if (random.chance(12)) continue
    // Mostly inside 良, then 可, 不可, and past every window.
    const reach = [0.02, 0.02, 0.02, 0.06, 0.06, 0.1, 0.16][random.below(7)] * rate
    const at = note.time + (random.unit() * 2 - 1) * reach
    const ka = random.chance(12) ? !isKa(note) : isKa(note)
    presses.push({ at, ka, right: random.chance(50) })
    // The other colour right after: a Kadon's second hit, or a stray press.
    if (isKadon(note) || random.chance(6)) {
      const after = at + random.unit() * 0.07 * rate
      presses.push({ at: after, ka: !ka, right: random.chance(50) })
    }
  }
  const strays = Math.trunc(chart.notes.length / 6)
  for (let i = 0; i < strays; i++) {
    const at = random.unit() * (chart.duration + 2) - 1
    const ka = random.chance(50)
    presses.push({ at, ka, right: random.chance(50) })
  }
  // Stable.
  return presses.sort((a, b) => totalOrder(a.at, b.at))
}

/** Frames of a few to some tens of milliseconds, now and then a long one. */
function frame(random: Random): number {
  return random.chance(3) ? 0.3 + random.unit() * 2 : 0.004 + random.unit() * 0.03
}

const ADVANCE = 0
const HIT = 1

/** The side `load` reads a course on. */
function sideOf(text: string, course: string): string {
  try {
    const wanted = songInfo.difficultyOf(course)
    const blocks = songInfo.read(lines.read(text)).blocks
    const has = (side: string) => wanted !== undefined && blocks.some((block) => block.difficulty === wanted && block.side === side)
    return !has('single') && has('p1') ? 'p1' : 'single'
  } catch {
    return 'single'
  }
}

/** A refusal as reference/play numbers it (PlayWire): 1 format, 2 not supported, 3 argument, 4 anything else. */
function statusOf(error: unknown): number {
  if (!(error instanceof TjaError)) return 4
  return error.kind === 'format' ? 1 : error.kind === 'notSupported' ? 2 : 3
}

function attempt<T>(open: () => T): { value: T | undefined; status: number; error: unknown } {
  try {
    return { value: open(), status: 0, error: undefined }
  } catch (error) {
    return { value: undefined, status: statusOf(error), error }
  }
}

/** The game's answers: a run of doubles, read in order. */
class Answers {
  private readonly numbers: Float64Array
  private readonly bytes: Uint8Array
  private at = 0

  constructor(file: string) {
    const data = readFileSync(file)
    // A copy that starts on a whole double.
    const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer
    this.numbers = new Float64Array(buffer, 0, Math.floor(buffer.byteLength / 8))
    this.bytes = new Uint8Array(buffer)
  }

  get done(): boolean {
    return this.at >= this.numbers.length
  }

  num(): number {
    if (this.at >= this.numbers.length) throw new Error("the game's answers ended early")
    return this.numbers[this.at++]
  }

  /** The next `count` numbers, not copied. */
  take(count: number): Float64Array {
    if (this.at + count > this.numbers.length) throw new Error("the game's answers ended early")
    const taken = this.numbers.subarray(this.at, this.at + count)
    this.at += count
    return taken
  }

  text(): string {
    const length = this.num()
    const text = new TextDecoder().decode(this.bytes.subarray(this.at * 8, this.at * 8 + length))
    this.at += Math.ceil(length / 8)
    return text
  }
}

// The numbers of one answer of a play (reference/play/PlayWire.cs).
const HEADER = 28
const EVENT = 6
const EVENTS_AT = 17
const FIELDS = [
  'score',
  'combo',
  'maxCombo',
  'good',
  'ok',
  'bad',
  'rolls',
  'adlibGood',
  'adlibOk',
  'minesHit',
  'gauge',
  'gaugePercent',
  'isClear',
  'isGaugeFull',
  'currentBranch',
  'isLevelHeld',
  "the press's judgment",
  'events',
  'gogo',
  'gogoStarted',
  'laneAlpha',
  'judgeShift[0]',
  'judgeShift[1]',
  'clearThreshold',
  'bpmAt',
  'faceAt',
  'lastBranchValue',
  'displayBranchAt',
]

/** The game's play as its answers tell it, one step at a time. */
class Sharp {
  readonly header = new Float64Array(HEADER)
  events: Float64Array = new Float64Array(0)
  readonly notes: number
  readonly bars: number
  /** One bit a note, then one a bar: drawn, and played. */
  readonly shown: Uint32Array
  readonly active: Uint32Array
  readonly resolved: Uint32Array
  /** The notes that hold hands. */
  readonly hands: Uint32Array
  /** What the events have told of each note, as the play itself keeps it. */
  readonly gone: boolean[]
  readonly longHits: number[]
  private readonly answers: Answers

  /** The kind, the text and the ball of each note, where two play. */
  readonly pairing: Float64Array

  constructor(answers: Answers, paired = false) {
    this.answers = answers
    this.notes = answers.num()
    this.bars = answers.num()
    this.shown = new Uint32Array(Math.ceil((this.notes + this.bars) / 32))
    this.active = new Uint32Array(this.shown.length)
    this.resolved = new Uint32Array(Math.ceil(this.notes / 32))
    this.hands = new Uint32Array(this.resolved.length)
    this.gone = new Array<boolean>(this.notes).fill(false)
    this.longHits = new Array<number>(this.notes).fill(0)
    this.pairing = paired ? answers.take(this.notes * 3) : new Float64Array(0)
  }

  isResolved(note: number): boolean {
    return ((this.resolved[note >>> 5] >>> (note & 31)) & 1) === 1
  }

  /** Reads the next answer. */
  step(): void {
    const answers = this.answers
    const mask = answers.num()
    for (let i = 0; i < HEADER; i++) {
      if ((mask >>> i) & 1) this.header[i] = answers.num()
    }
    this.events = answers.take(this.header[EVENTS_AT] * EVENT)
    const changed = answers.num()
    if (changed & 1) this.shown.set(answers.take(this.shown.length))
    if (changed & 2) this.resolved.set(answers.take(this.resolved.length))
    if (changed & 4) this.active.set(answers.take(this.active.length))
    if (changed & 8) this.hands.set(answers.take(this.hands.length))
    for (let at = 0; at < this.events.length; at += EVENT) {
      if (this.events[at] !== 0) continue
      const note = this.events[at + 1]
      const flags = this.events[at + 3]
      // A long note is gone once it is done (a balloon popped); another note once it is hit.
      this.gone[note] = this.events[at + 2] === 4 ? (flags & 4) !== 0 : (flags & 1) === 0
      this.longHits[note] = this.events[at + 4]
    }
  }
}

function same(a: number, b: number): boolean {
  return Object.is(a, b)
}

const JUDGMENTS = ['none', '良', '可', '不可', 'a long note hit']

/**
 * The two plays after a step: the first thing they differ in, or undefined. `hit` is what a
 * press came to here (−1 for a step that is not one), `judged` what the step judged here.
 */
function difference(sharp: Sharp, session: PlaySession, time: number, auto: boolean, hit: number, judged: Judged[], mine: Float64Array, bits: Uint32Array): string | undefined {
  const s = session
  mine[0] = s.score
  mine[1] = s.combo
  mine[2] = s.maxCombo
  mine[3] = s.good
  mine[4] = s.ok
  mine[5] = s.bad
  mine[6] = s.rolls
  mine[7] = s.adlibGood
  mine[8] = s.adlibOk
  mine[9] = s.minesHit
  mine[10] = s.gauge
  mine[11] = s.gaugePercent
  mine[12] = s.isClear ? 1 : 0
  mine[13] = s.isGaugeFull ? 1 : 0
  mine[14] = s.currentBranch
  mine[15] = s.isLevelHeld ? 1 : 0
  mine[16] = hit
  // Its events are compared one by one below.
  mine[17] = sharp.header[EVENTS_AT]
  mine[18] = s.gogo ? 1 : 0
  mine[19] = s.gogoStarted
  mine[20] = s.laneAlpha
  mine[21] = s.judgeShift[0]
  mine[22] = s.judgeShift[1]
  mine[23] = s.clearThreshold
  mine[24] = s.bpmAt(time)
  mine[25] = s.faceAt(time)
  mine[26] = s.lastBranchValue
  mine[27] = s.displayBranchAt(time)
  for (let i = 0; i < HEADER; i++) {
    if (!same(sharp.header[i], mine[i])) return `${FIELDS[i]} is ${written(sharp.header[i])} in C#, ${written(mine[i])} here`
  }
  const [gogo, started] = s.gogoStateAt(time)
  if (gogo !== s.gogo || !same(started, s.gogoStarted)) return `gogoStateAt gives ${gogo} ${written(started)}, the play keeps ${s.gogo} ${written(s.gogoStarted)}`

  // What the step judged, in order; and a recorded play's presses.
  const events = sharp.events
  let next = 0
  let pressed = 0
  for (let at = 0; at < events.length; at += EVENT) {
    if (events[at] === 2) {
      const type = events[at + 1]
      const press = s.presses[pressed++]
      if (press === undefined) return `press ${pressed - 1} of the step (type ${type}) is missing here`
      if (press[0] !== (type === 0 || type === 3) || press[1] !== type >= 2) return `press ${pressed - 1} of the step is type ${type} in C#, ka ${press[0]} right ${press[1]} here`
      continue
    }
    if (events[at] !== 0) continue
    const k = next++
    const here = judged[k]
    const note = events[at + 1]
    const code = events[at + 2]
    const flags = events[at + 3]
    // An autoplay strike is on its note, 0 in the game; here it has no press and so no offset.
    const offset = here === undefined ? NaN : (here.offsetMs ?? (auto && here.judgment === Judgment.Good ? 0 : NaN))
    if (
      here === undefined ||
      here.note !== note ||
      here.judgment + 1 !== code ||
      here.missed !== ((flags & 1) !== 0) ||
      here.exploded !== ((flags & 2) !== 0) ||
      !same(offset, events[at + 5])
    ) {
      const told = `judged ${k} of the step: C# note ${note} ${JUDGMENTS[code]}${flags & 1 ? ' missed' : ''}${flags & 2 ? ' exploded' : ''} offset ${events[at + 5]}`
      if (here === undefined) return `${told}; nothing here`
      return `${told}; here note ${here.note} ${JUDGMENTS[here.judgment + 1]}${here.missed ? ' missed' : ''}${here.exploded ? ' exploded' : ''} offset ${here.offsetMs}`
    }
  }
  if (next !== judged.length) return `the step judged ${next} in C#, ${judged.length} here (next: note ${judged[next].note} ${JUDGMENTS[judged[next].judgment + 1]})`
  if (pressed !== s.presses.length) return `the step made ${pressed} recorded presses in C#, ${s.presses.length} here`

  const notes = s.chart.notes
  const resolved = s.resolved()
  for (let i = 0; i < notes.length; i++) {
    if (sharp.gone[i] !== s.gone[i]) return `note ${i} gone is ${sharp.gone[i]} in C#, ${s.gone[i]} here`
    if (sharp.longHits[i] !== s.longHits[i]) return `note ${i} has ${sharp.longHits[i]} hits in C#, ${s.longHits[i]} here`
    if (sharp.isResolved(i) !== resolved[i]) return `note ${i} resolved is ${!resolved[i]} in C#, ${resolved[i]} here`
    if (((sharp.hands[i >>> 5] >>> (i & 31)) & 1) !== Number(s.holdsHands(i))) return `note ${i} holds hands is ${!s.holdsHands(i)} in C#, ${s.holdsHands(i)} here`
  }
  // Which notes and bars are drawn, then which are played.
  return bitsDifference(s, 'shown', sharp.shown, bits) ?? bitsDifference(s, 'active', sharp.active, bits)
}

/** One bit a note, then one a bar, against the game's: the first that differs. */
function bitsDifference(session: PlaySession, what: 'shown' | 'active', theirs: Uint32Array, bits: Uint32Array): string | undefined {
  const notes = session.chart.notes
  const bars = session.chart.bars
  const shown = what === 'shown'
  bits.fill(0)
  for (let i = 0; i < notes.length; i++) {
    if (shown ? session.isShown(notes[i]) : session.isActive(notes[i])) bits[i >>> 5] |= 1 << (i & 31)
  }
  for (let i = 0, at = notes.length; i < bars.length; i++, at++) {
    if (shown ? session.isShown(bars[i]) : session.isActive(bars[i])) bits[at >>> 5] |= 1 << (at & 31)
  }
  for (let word = 0; word < bits.length; word++) {
    if (bits[word] === theirs[word]) continue
    const differing = (bits[word] ^ theirs[word]) >>> 0
    const bit = 31 - Math.clz32(differing & -differing)
    const at = word * 32 + bit
    const which = at < notes.length ? `note ${at}` : `bar ${at - notes.length}`
    return `${which} ${what} is ${((theirs[word] >>> bit) & 1) === 1} in C#, ${((bits[word] >>> bit) & 1) === 1} here`
  }
  return undefined
}

/** The numbers of a chart in the order reference/play writes them; `labels` gets what each is. */
function chartNumbers(loaded: Loaded, labels?: string[]): number[] {
  const chart = loaded.chart
  const numbers: number[] = []
  const put = (value: number | boolean, ...label: (string | number)[]) => {
    numbers.push(Number(value))
    labels?.push(label.join(' '))
  }
  const note = (n: ChartNote, list: string, i: number) => {
    put(n.kind, list, i, 'kind')
    put(n.time, list, i, 'time')
    put(n.endTime, list, i, 'endTime')
    put(n.beat, list, i, 'beat')
    put(n.bpm, list, i, 'bpm')
    put(n.scrollX, list, i, 'scrollX')
    put(n.scrollY, list, i, 'scrollY')
    put(n.tailBpm, list, i, 'tailBpm')
    put(n.rawMs, list, i, 'rawMs')
    put(n.scrollMode, list, i, 'scrollMode')
    put(n.scrollClock, list, i, 'scrollClock')
    put(n.endScrollClock, list, i, 'endScrollClock')
    put(n.suddenShow, list, i, 'suddenShow')
    put(n.suddenMove, list, i, 'suddenMove')
    put(n.balloonHits, list, i, 'balloonHits')
    put(n.moji, list, i, 'moji')
    put(n.branchId, list, i, 'branchId')
    put(n.route, list, i, 'route')
    put(n.display, list, i, 'display')
    put(n.isBranchStart, list, i, 'isBranchStart')
    put(n.partner, list, i, 'partner')
  }
  put(chart.level, 'level')
  put(chart.bpm, 'bpm')
  put(chart.offset, 'offset')
  put(chart.duration, 'duration')
  put(chart.notes.length, 'notes')
  chart.notes.forEach((n, i) => note(n, 'note', i))
  put(chart.bars.length, 'bars')
  chart.bars.forEach((n, i) => note(n, 'bar', i))

  put(chart.branches.length, 'branches')
  chart.branches.forEach((b, i) => {
    put(b.id, 'branch', i, 'id')
    put(b.time, 'branch', i, 'time')
    put(b.endTime, 'branch', i, 'endTime')
    put(b.decisionTime, 'branch', i, 'decisionTime')
    put(b.condition, 'branch', i, 'condition')
    for (let r = 0; r < 3; r++) {
      put(b.thresholds[r][0], 'branch', i, 'thresholds', r, 0)
      put(b.thresholds[r][1], 'branch', i, 'thresholds', r, 1)
    }
    put(b.bigOnly, 'branch', i, 'bigOnly')
    put(b.less, 'branch', i, 'less')
    for (let r = 0; r < 3; r++) put(b.holdRoutes[r], 'branch', i, 'holdRoutes', r)
    for (let r = 0; r < 3; r++) {
      // 0 none, 1 a note, 2 a bar; then its index.
      const first: NoteRef | undefined = b.firstEntries[r]
      put(first === undefined ? 0 : first.bar ? 2 : 1, 'branch', i, 'firstEntries', r, 'kind')
      put(first === undefined ? 0 : first.index, 'branch', i, 'firstEntries', r, 'index')
    }
    for (let r = 0; r < 3; r++) put(b.routes[r], 'branch', i, 'routes', r)
  })

  put(chart.sections.length, 'sections')
  chart.sections.forEach((s, i) => {
    put(s.time, 'section', i, 'time')
    put(s.branchId, 'section', i, 'branchId')
    put(s.route, 'section', i, 'route')
  })
  put(chart.scrollClocks.length, 'scrollClocks')
  chart.scrollClocks.forEach((c, i) => {
    put(c.time, 'scrollClock', i, 'time')
    put(c.rawMs, 'scrollClock', i, 'rawMs')
    put(c.clock, 'scrollClock', i, 'clock')
    put(c.bpm, 'scrollClock', i, 'bpm')
    put(c.branchId, 'scrollClock', i, 'branchId')
    put(c.route, 'scrollClock', i, 'route')
  })
  put(chart.judgeMoves.length, 'judgeMoves')
  chart.judgeMoves.forEach((j, i) => {
    put(j.time, 'judgeMove', i, 'time')
    put(j.duration, 'judgeMove', i, 'duration')
    put(j.moveX, 'judgeMove', i, 'moveX')
    put(j.moveY, 'judgeMove', i, 'moveY')
    put(j.fromX, 'judgeMove', i, 'fromX')
    put(j.fromY, 'judgeMove', i, 'fromY')
  })
  put(chart.levelHolds.length, 'levelHolds')
  chart.levelHolds.forEach((t, i) => put(t, 'levelHold', i))
  put(chart.gogos.length, 'gogos')
  chart.gogos.forEach((g, i) => {
    put(g.time, 'gogo', i, 'time')
    put(g.on, 'gogo', i, 'on')
    put(g.branchId, 'gogo', i, 'branchId')
    put(g.route, 'gogo', i, 'route')
  })
  put(chart.tempos.length, 'tempos')
  chart.tempos.forEach((t, i) => {
    put(t.time, 'tempo', i, 'time')
    put(t.bpm, 'tempo', i, 'bpm')
    put(t.beat, 'tempo', i, 'beat')
    put(t.resumeTime, 'tempo', i, 'resumeTime')
    put(t.branchId, 'tempo', i, 'branchId')
    put(t.route, 'tempo', i, 'route')
  })
  put(chart.laneAlphas.length, 'laneAlphas')
  chart.laneAlphas.forEach((a, i) => {
    put(a.time, 'laneAlpha', i, 'time')
    put(a.startTime, 'laneAlpha', i, 'startTime')
    put(a.endTime, 'laneAlpha', i, 'endTime')
    put(a.alpha, 'laneAlpha', i, 'alpha')
    put(a.branchId, 'laneAlpha', i, 'branchId')
    put(a.route, 'laneAlpha', i, 'route')
  })

  put(chart.noteLists.length, 'noteLists')
  chart.noteLists.forEach((list, l) => {
    put(list.length, 'noteList', l, 'entries')
    list.forEach((entry, i) => {
      // 0 a note's head, 1 its tail, 2 a bar; then its index.
      put(entry.target.bar ? 2 : entry.isTail ? 1 : 0, 'noteList', l, 'entry', i, 'kind')
      put(entry.target.index, 'noteList', l, 'entry', i, 'index')
    })
  })

  const scoring = loaded.scoring
  put(scoring.goodPoints, 'scoring goodPoints')
  put(scoring.okPoints, 'scoring okPoints')
  put(scoring.kiwamiThreshold, 'scoring kiwamiThreshold')
  put(scoring.judgeableNotes, 'scoring judgeableNotes')
  for (let r = 0; r < 3; r++) put(scoring.routeNotes[r], 'scoring routeNotes', r)
  put(Number(scoring.balloonHits), 'scoring balloonHits')
  return numbers
}

/** A chart as the game read it against the one read here: the first thing they differ in. */
function chartDifference(answers: Answers, loaded: Loaded): string | undefined {
  const theirs = answers.take(answers.num())
  const texts = [answers.text(), answers.text(), answers.text(), answers.text()]
  const mine = chartNumbers(loaded)
  for (let i = 0; i < Math.min(theirs.length, mine.length); i++) {
    if (same(theirs[i], mine[i])) continue
    const labels: string[] = []
    chartNumbers(loaded, labels)
    return `the chart's ${labels[i]} is ${written(theirs[i])} in C#, ${written(mine[i])} here`
  }
  if (theirs.length !== mine.length) return `the chart is ${theirs.length} numbers in C#, ${mine.length} here`
  // The hash of the chart as it stands; `loaded.hash` is the block's as written, which a recorded play's options leave alone.
  const here = [loaded.chart.title, loaded.chart.subtitle, loaded.chart.course, canonical.hash(loaded.chart)]
  for (const [i, what] of ['title', 'subtitle', 'course', 'hash'].entries()) {
    if (texts[i] !== here[i]) return `the chart's ${what} is ${JSON.stringify(texts[i])} in C#, ${JSON.stringify(here[i])} here`
  }
  return undefined
}

/** Recorded plays the game reads and refuses, beyond the ones the test below spells out. */
function records(): string[] {
  const head = '"audio_offset_ms":0,"visual_offset_ms":0'
  const options = (fields: string) => `{"version":2,${head},"inputs":[[1,0]],"options":{${fields}}}`
  const whole = '"speed":10,"inverse":false,"display":true,"random":0,"flipped":[]'
  const deep = (depth: number) => `{"version":1,${head},"inputs":[],"extra":${'['.repeat(depth)}${']'.repeat(depth)}}`
  return [
    `{"version":1,${head},"inputs":[[5,1],[470.5,3]]}`,
    `{"version":1,"inputs":[]}`,
    `{"version":1,${head},"inputs":[[5,4]]}`,
    `{"version":1.0,${head},"inputs":[]}`,
    `{"version":2,${head},"inputs":[]}`,
    options('"speed":10,"inverse":false,"display":false,"random":0,"flipped":[3,3]'),
    options('"speed":10,"inverse":false,"display":false,"random":0,"flipped":[3,7]'),
    // Whole numbers written otherwise.
    `{"version":1e0,${head},"inputs":[]}`,
    `{"version":1,"audio_offset_ms":-0,"visual_offset_ms":0,"inputs":[[-0,0],[0.5,-0]]}`,
    `{"version":1,"audio_offset_ms":0.0,"visual_offset_ms":0,"inputs":[]}`,
    `{"version":1,"audio_offset_ms":2147483647,"visual_offset_ms":-2147483648,"inputs":[]}`,
    `{"version":1,"audio_offset_ms":2147483648,"visual_offset_ms":0,"inputs":[]}`,
    `{"version":1,"audio_offset_ms":0,"visual_offset_ms":-2147483649,"inputs":[]}`,
    `{"version":1,"audio_offset_ms":123456789012345678901234567890,"visual_offset_ms":0,"inputs":[]}`,
    `{"version":"1",${head},"inputs":[]}`,
    `{"version":0,${head},"inputs":[]}`,
    `{"version":3,${head},"inputs":[]}`,
    `{"version":01,${head},"inputs":[]}`,
    `{"version":+1,${head},"inputs":[]}`,
    // The presses.
    `{"version":1,${head},"inputs":[[86400000,0],[-86400000,3],[1e3,1],[1.5E+2,2],[0.000001,1]]}`,
    `{"version":1,${head},"inputs":[[86400000.001,0]]}`,
    `{"version":1,${head},"inputs":[[1e400,0]]}`,
    `{"version":1,${head},"inputs":[[1,0,0]]}`,
    `{"version":1,${head},"inputs":[[1]]}`,
    `{"version":1,${head},"inputs":[["1",0]]}`,
    `{"version":1,${head},"inputs":[[1,1.0]]}`,
    `{"version":1,${head},"inputs":[[1,-1]]}`,
    `{"version":1,${head},"inputs":[[1,null]]}`,
    `{"version":1,${head},"inputs":[{"0":1,"1":0}]}`,
    `{"version":1,${head},"inputs":{}}`,
    `{"version":1,${head},"inputs":null}`,
    `{"version":1,${head},"inputs":[[12345678901234567890,0]]}`,
    `{"version":1,${head},"inputs":[[1.,0]]}`,
    `{"version":1,${head},"inputs":[[.5,0]]}`,
    `{"version":1,${head},"inputs":[[1,0],]}`,
    `{"version":1,${head},"inputs":[[NaN,0]]}`,
    // Version 1 does not read its options; version 2 needs every one.
    `{"version":1,${head},"inputs":[],"options":7}`,
    options(whole),
    options('"speed":1,"inverse":true,"display":true,"random":2,"flipped":[0,1,2,2147483647]'),
    options('"speed":40,"inverse":true,"display":false,"random":1,"flipped":[]'),
    options('"speed":0,"inverse":false,"display":false,"random":0,"flipped":[]'),
    options('"speed":41,"inverse":false,"display":false,"random":0,"flipped":[]'),
    options('"speed":10.0,"inverse":false,"display":false,"random":0,"flipped":[]'),
    options('"speed":10,"inverse":false,"display":false,"random":3,"flipped":[]'),
    options('"speed":10,"inverse":false,"display":false,"flipped":[]'),
    options('"speed":10,"inverse":0,"display":false,"random":0,"flipped":[]'),
    options('"speed":10,"inverse":false,"display":"false","random":0,"flipped":[]'),
    options('"speed":10,"inverse":false,"display":null,"random":0,"flipped":[]'),
    options('"speed":10,"inverse":false,"random":0,"flipped":[]'),
    options('"speed":10,"inverse":false,"display":false,"random":0'),
    options('"speed":10,"inverse":false,"display":false,"random":0,"flipped":[-1]'),
    options('"speed":10,"inverse":false,"display":false,"random":0,"flipped":[-0,1]'),
    options('"speed":10,"inverse":false,"display":false,"random":0,"flipped":[2,1]'),
    options('"speed":10,"inverse":false,"display":false,"random":0,"flipped":[1,2.0]'),
    options('"speed":10,"inverse":false,"display":false,"random":0,"flipped":[2147483648]'),
    options('"speed":10,"inverse":false,"display":false,"random":0,"flipped":{}'),
    `{"version":2,${head},"inputs":[],"options":[]}`,
    `{"version":2,${head},"inputs":[],"options":null}`,
    // JSON itself.
    ` \t\r\n{ "version" : 1 , ${head} , "inputs" : [ [ 5 , 1 ] ] } \n`,
    `{"version":1,${head},"inputs":[]} x`,
    `{"version":1,${head},"inputs":[]}{}`,
    `{"version":1,${head},"inputs":[],}`,
    `{"version":1,${head},"inputs":[] // done\n}`,
    `{'version':1,${head},"inputs":[]}`,
    `{"version":2,"version":1,${head},"inputs":[]}`,
    `{"version":1,"version":2,${head},"inputs":[]}`,
    `{"\\u0076ersion":1,${head},"inp\\u0075ts":[[1,2]]}`,
    `{"version":1,${head},"inputs":[],"note":"a \\"quoted\\" \\\\ \\/ \\b\\f\\n\\r\\t \\u00e9 text"}`,
    `{"version":1,${head},"inputs":[],"note":"a bad \\x escape"}`,
    `{"version":1,${head},"inputs":[],"note":"a bad \\u12 escape"}`,
    `{"version":1,${head},"inputs":[],"note":"a tab\tin it"}`,
    `{"version":1,${head},"inputs":[],"note":"unfinished}`,
    `{"version":1,${head},"inputs":[],"extra":[true,false,null,-1.5e-3,{"a":{}}]}`,
    `{"version":1,${head},"inputs":[],"extra":tru}`,
    `{"version":1,${head},"inputs":[],"extra":-}`,
    deep(62),
    deep(63),
    deep(64),
    deep(200),
    `[{"version":1,${head},"inputs":[]}]`,
    `"{}"`,
    `null`,
    `1`,
    `{`,
    `{}`,
    `\ufeff{"version":1,${head},"inputs":[]}`,
  ]
}

type PlayJob = {
  kind: 'play'
  what: string
  seed: number
  text: string
  /** The line reference/play was given. */
  line: string
  /** What to open the play from; undefined when the chart or the record was not read here. */
  loaded: Loaded | undefined
  forced: BranchRoute | undefined
  rate: number
  start: number | undefined
  /** As reference/play numbers a refusal; 0 when it opened here. */
  status: number
  error: unknown
  /** kind, time, flag: ADVANCE, time, auto or HIT, time, ka. */
  steps: number[]
  auto: boolean
  /** One of the four rounds, whose end is counted; not the recorded play. */
  round: boolean
}
type ChartJob = {
  kind: 'chart'
  what: string
  seed: number
  text: string
  line: string
  /** As its recorded play had it, not as it is written. */
  replayed: boolean
  /** The hash of the block as written, which `loaded.hash` is to be. */
  hash: string | undefined
  loaded: Loaded | undefined
  status: number
  error: unknown
}
type PairJob = {
  kind: 'pair'
  what: string
  seed: number
  text: string
  line: string
  pair: Pair
  /** How many of its kusudama are balloons, the other seat having none at their time. */
  balloons: number
  /** Of a remote match. */
  remote: boolean
  /** Whether a seat plays itself. */
  auto: boolean
  forced: BranchRoute | undefined
  rate: number
  /** seat, kind, time, flag: a step of seat 0 (1P) or 1 as a play's, or BOTH, ADVANCE, time, 0. */
  steps: number[]
}
type RecordJob = { kind: 'record'; what: string; json: string; line: string }
type GaugeJob = { kind: 'gauge'; what: string; course: string; level: number; notes: [number, number, number][]; line: string }
type Job = PlayJob | PairJob | ChartJob | RecordJob | GaugeJob

/** A chart to compare, as it is written or (`record`) as a recorded play had it. */
function chartJob(what: string, seed: number, text: string, course: string, side: string, record: string, hash: string | undefined, read: () => Loaded): ChartJob {
  const loaded = attempt(read)
  return {
    kind: 'chart',
    what,
    seed,
    text,
    line: JSON.stringify({ kind: 'chart', text, course, side, replay: record }),
    replayed: record !== '',
    hash: hash ?? (loaded.value === undefined ? undefined : canonical.hash(loaded.value.chart)),
    loaded: loaded.value,
    status: loaded.status,
    error: loaded.error,
  }
}

type Play = {
  what: string
  seed: number
  text: string
  course: string
  side: string
  /** The chart it is a play of, as it was read here; a chart that was not is not played, for the same reason. */
  chart: ChartJob
  forced: BranchRoute | undefined
  rate: number
  start: number | undefined
  /** The recorded play's JSON, or empty. */
  record: string
  auto: boolean
  round: boolean
}

/** A play to compare. It is opened here first: only one that opens has steps, which `plan` then makes. */
function playJob(of: Play, plan: () => number[]): PlayJob {
  const { forced, rate, start } = of
  const loaded = of.chart.loaded
  const opened = loaded === undefined ? of.chart : attempt(() => (start === undefined ? play(loaded, forced, rate) : practice(loaded, start, forced, rate)))
  const steps = opened.status === 0 ? plan() : []
  const line = JSON.stringify({ kind: 'play', text: of.text, course: of.course, side: of.side, route: forced ?? -1, rate, start: start ?? null, replay: of.record, steps })
  return { kind: 'play', what: of.what, seed: of.seed, text: of.text, line, loaded, forced, rate, start, status: opened.status, error: opened.error, steps, auto: of.auto, round: of.round }
}

const ROUTES = [undefined, BranchRoute.Normal, BranchRoute.Expert, BranchRoute.Master] as const

function routeName(route: BranchRoute | undefined): string {
  return route === undefined ? 'none' : ['Normal', 'Expert', 'Master'][route]
}

/** The chart's own times: where its notes, tempos, GOGO, fades, judge moves and checkpoints are. */
function ownTimes(chart: TaikoChart): number[] {
  const times: number[] = []
  for (const note of chart.notes) times.push(note.time, isLong(note) ? note.endTime : note.time)
  for (const tempo of chart.tempos) times.push(tempo.time, tempo.resumeTime)
  for (const gogo of chart.gogos) times.push(gogo.time)
  for (const fade of chart.laneAlphas) times.push(fade.time, fade.startTime, fade.endTime)
  for (const move of chart.judgeMoves) times.push(move.time, move.time + move.duration / 1000)
  for (const branch of chart.branches) times.push(branch.decisionTime, branch.time, branch.endTime)
  for (const section of chart.sections) times.push(section.time)
  times.push(...chart.levelHolds)
  return [...new Set(times.filter((time) => Number.isFinite(time)))].sort((a, b) => a - b)
}

const asBits = new BigInt64Array(1)
const asDouble = new Float64Array(asBits.buffer)

/**
 * The time `by` after `from` (before it when negative) that is so exactly: the nearest double to
 * the sum is often one whose distance from `from` rounds to a hair more or less than `by`, and a
 * window's edge is only tried by a press that is on it.
 */
function away(from: number, by: number): number {
  const sum = from + by
  for (const ulps of [0n, 1n, -1n, 2n, -2n]) {
    asDouble[0] = sum
    asBits[0] += ulps
    if (asDouble[0] - from === by) return asDouble[0]
  }
  return sum
}

/** The jobs of one generated chart: the chart, four rounds of play, its recorded play, and two plays on its own times. */
function jobsOf(seed: number, add: (job: Job) => void): void {
  const text = generate(seed)
  const course = text
    .split('\n')
    .find((line) => line.startsWith('COURSE:'))!
    .slice('COURSE:'.length)
  const side = sideOf(text, course)
  const read = chartJob(`seed ${seed}: the chart`, seed, text, course, side, '', undefined, () => load(text, course))
  add(read)
  const loaded = read.loaded
  if (loaded === undefined) return
  const chart = loaded.chart
  const random = new Random(seed, 0xd1b54a32d192ed03n)
  const end = chart.duration + 3
  const common = { seed, text, course, side, chart: read }
  for (const [round, rate] of [1, 1, 0.5, 1.7].entries()) {
    const forced = ROUTES[random.below(4)]
    const auto = round === 0
    const start = random.chance(30) ? random.unit() * chart.duration : undefined
    const what = `seed ${seed} round ${round} rate ${rate} forced ${routeName(forced)} auto ${auto} practice ${start ?? 'none'}`
    add(
      playJob({ ...common, what, forced, rate, start, record: '', auto, round: true }, () => {
        const steps: number[] = []
        const hits = auto ? [] : pressesFor(random, chart, rate)
        let next = 0
        let time = start === undefined ? -1 : start - 1
        while (time < end) {
          time += frame(random)
          for (; next < hits.length && hits[next].at <= time; next++) steps.push(HIT, hits[next].at, Number(hits[next].ka))
          steps.push(ADVANCE, time, Number(auto))
        }
        return steps
      }),
    )
  }

  // The same presses as a recorded play, judged again by both.
  const hits = pressesFor(random, chart, 1)
  const inputs = hits.map((hit) => `[${hit.at * 1000},${hit.ka ? (hit.right ? 3 : 0) : hit.right ? 2 : 1}]`)
  const version2 = random.chance(50)
  const speed = 1 + random.below(40)
  const inverse = random.chance(30)
  const display = random.chance(30)
  const flipped: number[] = []
  for (let i = 0; i < chart.notes.length; i++) if (random.chance(10)) flipped.push(i)
  const options = `,"options":{"speed":${speed},"inverse":${inverse},"display":${display},"random":0,"flipped":[${flipped.join(',')}]}`
  const record = `{"version":${version2 ? 2 : 1},"audio_offset_ms":0,"visual_offset_ms":0,"inputs":[${inputs.join(',')}]${version2 ? options : ''}}`
  const replayed = chartJob(`seed ${seed}: the chart as its recorded play had it`, seed, text, course, side, record, loaded.hash, () => loadReplay(text, course, record))
  add(replayed)
  add(
    // A recorded play is opened from its beginning and by the chart's conditions, whatever route and start are asked for.
    playJob({ ...common, what: `seed ${seed} replay`, chart: replayed, forced: ROUTES[seed % 4], rate: 1, start: seed % 3 === 0 ? chart.duration / 2 : undefined, record, auto: false, round: false }, () => {
      const steps: number[] = []
      let time = -1
      while (time < end) {
        time += frame(random)
        // Asking for autoplay changes nothing: a recorded play is played by its presses alone.
        steps.push(ADVANCE, time, (steps.length / 3) % 2)
      }
      return steps
    }),
  )

  // Beyond what frames and presses at random times reach: steps that land exactly on the chart's
  // own times, and presses exactly on the edges of the windows, where a < for a <= would show.
  const exact = new Random(seed, 0xa24baed4963ee407n)
  const times = ownTimes(chart)
  if (times.length === 0) return
  {
    const forced = ROUTES[exact.below(4)]
    const rate = exact.pick([1, 0.5, 1.7])
    // A practice start on a note, or within a hair of it: a note is behind the start only from a tenth of a microsecond.
    const start = exact.chance(50) ? exact.pick(times) + exact.pick([0, 0, 5e-8, -5e-8, 2e-7]) : undefined
    const what = `seed ${seed} on its own times, rate ${rate} forced ${routeName(forced)} auto true practice ${start ?? 'none'}`
    add(
      playJob({ ...common, what, forced, rate, start, record: '', auto: true, round: false }, () => {
        const steps: number[] = []
        for (const time of times) if (start === undefined || time >= start - 1) steps.push(ADVANCE, time, 1)
        steps.push(ADVANCE, end, 1)
        return steps
      }),
    )
  }
  {
    const forced = ROUTES[exact.below(4)]
    const rate = exact.pick([1, 0.5, 1.7])
    const start = exact.chance(30) ? exact.pick(times) : undefined
    const what = `seed ${seed} on the windows' edges, rate ${rate} forced ${routeName(forced)} auto false practice ${start ?? 'none'}`
    add(
      playJob({ ...common, what, forced, rate, start, record: '', auto: false, round: false }, () => {
        const wide = chart.course === 'Easy' || chart.course === 'Normal'
        const [good, ok, bad] = (wide ? [0.0417083358764648, 0.108441665649414, 0.125125] : [GOOD_WINDOW, OK_WINDOW, BAD_WINDOW]).map((window) => window * rate)
        const wait = KADON_WAIT * rate
        // kind, time, flag, in the order made; sorted by time below.
        const steps: [number, number, number][] = times.map((time) => [ADVANCE, time, 0])
        chart.notes.forEach((note, i) => {
          if (isLong(note)) {
            // On its head, on its tail, and in between.
            for (const at of [note.time, note.endTime, (note.time + note.endTime) / 2]) if (exact.chance(70)) steps.push([HIT, at, Number(exact.chance(15))])
            return
          }
          const edge = exact.pick([0, -good, good, -ok, ok, -bad, bad, undefined])
          if (edge !== undefined) {
            const ka = exact.chance(12) ? !isKa(note) : isKa(note)
            const first = away(note.time, edge)
            steps.push([HIT, first, Number(ka)])
            // A Kadon's other colour, as its wait runs out or within it.
            if (isKadon(note)) steps.push([HIT, away(first, exact.pick([wait, wait / 2, 0])), Number(!ka)])
          }
          // Where a note nobody hit is given up: past 可 for an Ad-Lib or mine, past 不可 for the others.
          if (exact.chance(50)) steps.push([ADVANCE, away(note.time, exact.pick([ok, bad])), 0])
          // Half way to the next note: as near to the one as to the other.
          const next = chart.notes[i + 1]
          if (next !== undefined && next.time > note.time && exact.chance(25)) steps.push([HIT, (note.time + next.time) / 2, Number(exact.chance(50))])
        })
        steps.push([ADVANCE, end, 0])
        // Stable: at one time, in the order made.
        return steps.filter((step) => start === undefined || step[1] >= start - 1).sort((a, b) => a[1] - b[1]).flat()
      }),
    )
  }
}

/** Charts written by hand for what the generated ones never are: other courses and levels, two seats, no notes, a rate that is none. */
function oddJobs(add: (job: Job) => void): void {
  const body = '#START\n1121,\n3F0C,\n5008,\n7008,\n9008,\nG0A0,\n#END\n'
  const head = (course: string, level: string) => `TITLE:odd\nWAVE:song.ogg\nBPM:150\nOFFSET:-0.5\n${course}${level}BALLOON:3,4\n`
  const charts: [string, string, string][] = [
    ['course easy', 'easy', head('COURSE:easy\n', 'LEVEL:3\n') + body],
    ['course NORMAL', 'NORMAL', head('COURSE:NORMAL\n', 'LEVEL:5\n') + body],
    ['course Ura', 'Ura', head('COURSE:Ura\n', 'LEVEL:9\n') + body],
    ['course 4', '4', head('COURSE:4\n', 'LEVEL:10\n') + body],
    ['course 0', '0', head('COURSE:0\n', 'LEVEL:1\n') + body],
    ['course Tower', 'Tower', head('COURSE:Tower\n', 'LEVEL:5\n') + body],
    ['course Dan', 'Dan', head('COURSE:Dan\n', 'LEVEL:5\n') + body],
    ['no course', 'Oni', head('', 'LEVEL:7\n') + body],
    ['a course the file has not', 'Hard', head('COURSE:Oni\n', 'LEVEL:7\n') + body],
    ['no level', 'Hard', head('COURSE:Hard\n', '') + body],
    ['level 11', 'Oni', head('COURSE:Oni\n', 'LEVEL:11\n') + body],
    ['level -1', 'Normal', head('COURSE:Normal\n', 'LEVEL:-1\n') + body],
    ['level 8 easy', 'Easy', head('COURSE:Easy\n', 'LEVEL:8\n') + body],
    ['no notes', 'Oni', head('COURSE:Oni\n', 'LEVEL:8\n') + '#START\n0,\n0,\n#END\n'],
    ['only long notes', 'Oni', head('COURSE:Oni\n', 'LEVEL:8\n') + '#START\n5008,\n7008,\n9008,\n#END\n'],
    ['a route without notes', 'Oni', head('COURSE:Oni\n', 'LEVEL:8\n') + '#START\n#BRANCHSTART p,0,0\n#N\n0,\n#E\n0,\n#M\n1111,\n1111,\n#BRANCHEND\n1111,\n#END\n'],
    ['two seats', 'Oni', head('COURSE:Oni\n', 'LEVEL:8\n') + '#START P1\n1121,\n7008,\n9008,\n#END\n#START P2\n2212,\n9008,\n7008,\n#END\n'],
    ['nothing to play', 'Oni', 'TITLE:odd\n'],
  ]
  charts.forEach(([name, course, text], i) => {
    const seed = -1 - i
    const side = sideOf(text, course)
    const read = chartJob(`odd chart (${name})`, seed, text, course, side, '', undefined, () => load(text, course))
    add(read)
    const common = { seed, text, course, side, chart: read, record: '', round: false }
    const end = (read.loaded?.chart.duration ?? 0) + 3
    for (const auto of [true, false]) {
      add(
        playJob({ ...common, what: `odd chart (${name}) auto ${auto}`, forced: undefined, rate: 1, start: undefined, auto }, () => {
          const steps: number[] = []
          for (let frame = 0; -1 + frame * 0.016 < end; frame++) {
            const time = -1 + frame * 0.016
            // A press every eighth frame, a don and a ka in turn.
            if (!auto && frame % 8 === 0) steps.push(HIT, time - 0.008, (frame / 8) % 2)
            steps.push(ADVANCE, time, Number(auto))
          }
          return steps
        }),
      )
    }
    // A rate that is none is refused.
    for (const rate of [0, -1]) add(playJob({ ...common, what: `odd chart (${name}) rate ${rate}`, forced: undefined, rate, start: undefined, auto: true }, () => []))
  })

  // A press is on a window's edge only where its distance from the note is that window to the
  // last bit, which the windows (decimal numbers) allow near time 0 and hardly anywhere later.
  // So: a chart whose first note is at 0, and presses at exactly each window before and after it.
  const start = 'TITLE:odd\nWAVE:song.ogg\nBPM:240\nOFFSET:0\nCOURSE:Oni\nLEVEL:8\n#START\n'
  const edges: [string, string, number[]][] = []
  for (const [window, size] of [['良', GOOD_WINDOW], ['可', OK_WINDOW], ['不可', BAD_WINDOW]] as const) {
    for (const sign of [-1, 1]) edges.push([`a don pressed at ${sign * size}, the end of ${window}`, '1000000010000000,', [HIT, sign * size, 0, ADVANCE, 3, 0]])
    edges.push([`a don nobody hits, looked at ${size} after it`, '1000000010000000,', [ADVANCE, size, 0, ADVANCE, 3, 0]])
    edges.push([`an Ad-Lib nobody hits, looked at ${size} after it`, 'F000000010000000,', [ADVANCE, size, 0, ADVANCE, 3, 0]])
    edges.push([`an Ad-Lib pressed at ${size}`, 'F000000010000000,', [HIT, size, 0, ADVANCE, 3, 0]])
    edges.push([`a mine pressed at ${-size}`, 'C000000010000000,', [HIT, -size, 1, ADVANCE, 3, 0]])
  }
  // The don is 可 away to the last bit and an Ad-Lib or a mine is nearer: the don is not yet 不可, and takes the press.
  edges.push(['a don at the end of 可 with an Ad-Lib ahead', '10F0000010000000,', [HIT, OK_WINDOW, 0, ADVANCE, 3, 0]])
  edges.push(['a don at the end of 可 with a mine ahead', '10C0000010000000,', [HIT, OK_WINDOW, 0, ADVANCE, 3, 0]])
  // A Kadon's other colour exactly as its wait runs out comes too late, and is a first press again.
  edges.push(["a Kadon's second press at the end of its wait", 'G000000010000000,', [HIT, 0, 0, HIT, KADON_WAIT, 1, ADVANCE, KADON_WAIT, 0, HIT, 0.0625, 0, ADVANCE, 3, 0]])
  edges.push(["a Kadon's second press within its wait", 'G000000010000000,', [HIT, 0, 1, HIT, KADON_WAIT / 2, 0, ADVANCE, 3, 0]])
  // A drumroll from 0 to 0.5, pressed on its first and its last moment and a hair outside them.
  edges.push(['a drumroll pressed at its ends', '5000000800000000,', [HIT, -1e-9, 0, HIT, 0, 0, HIT, 0.4375, 1, HIT, 0.4375 + 1e-9, 0, ADVANCE, 3, 0]])
  edges.forEach(([name, measure, steps], i) => {
    const seed = -100 - i
    const text = start + measure + '\n#END\n'
    const read = chartJob(`odd chart (${name})`, seed, text, 'Oni', 'single', '', undefined, () => load(text, 'Oni'))
    add(read)
    add(playJob({ seed, text, course: 'Oni', side: 'single', chart: read, record: '', round: false, what: `odd chart (${name}) played`, forced: undefined, rate: 1, start: undefined, auto: false }, () => steps))
  })
}

/**
 * The soul gauge by itself, for what no play shows: every count of notes a chart may have at each
 * of the three rates, routes without notes, and every course at every level.
 */
function gaugeJobs(add: (job: Job) => void): void {
  const job = (course: string, level: number, notes: [number, number, number][]) =>
    add({ kind: 'gauge', what: `the gauge of ${course === '' ? 'no course' : course} ★${level}`, course, level, notes, line: JSON.stringify({ kind: 'gauge', course, level, notes }) })
  const every: [number, number, number][] = []
  for (let n = 0; n <= 3000; n++) every.push([n, n, n])
  for (const level of [7, 8, 9]) job('Oni', level, every)
  const some: [number, number, number][] = []
  for (const n of [1, 7, 100, 765, 1414]) some.push([0, n, n], [n, 0, n], [n, n, 0], [0, 0, n], [0, n, 0], [n, 0, 0], [n, n + 13, n + 200], [n, n, n])
  some.push([0, 0, 0], [-5, 3, 100000])
  for (const course of ['Easy', 'Normal', 'Hard', 'Oni', 'Edit', 'Ura', 'Tower', 'Dan', 'oni', '']) {
    for (let level = -2; level <= 12; level++) job(course, level, some)
  }
}

const BOTH = 2

/** Two courses of one song, or its P1 and P2 blocks, on the same measures: kusudama and partner notes that meet, nearly meet or do not. */
function generatePair(seed: number): { text: string; courses: [string, string]; sides: [Side, Side] } {
  const random = new Random(seed, 0x8cb92ba72f3d8dd7n)
  const sided = random.chance(30)
  const courses = random.pick<[string, string]>([['Oni', 'Hard'], ['Hard', 'Oni'], ['Oni', 'Edit'], ['Normal', 'Oni'], ['Easy', 'Easy'], ['Oni', 'Oni']])
  if (sided || courses[0] === courses[1]) courses[1] = courses[0]
  const parts = 5 + random.below(6)
  const bpm = 90 + random.below(150)
  const blocks = ['', '']
  const both = (text: string) => blocks.forEach((_, seat) => (blocks[seat] += text))
  /** A measure each: a kusudama in both, one in only one, partner notes, or anything. */
  const measures = (): [string, string] => {
    const what = random.below(100)
    if (what < 45) {
      // Sixteenths: at these tempos one apart is just inside 100 ms or outside it, on the head or on the tail.
      const ball = () => {
        const [head, tail] = [random.pick([0, 0, 0, 1]), random.pick([10, 11, 12, 12, 12])]
        return `${'0'.repeat(head)}9${'0'.repeat(tail - head - 1)}8${'0'.repeat(15 - tail)},\n`
      }
      return [ball(), ball()]
    }
    if (what < 55) return random.chance(50) ? ['9000000000008000,\n', measure(random, true)] : [measure(random, true), '9000000000008000,\n']
    if (what < 80) {
      const hands = () => `${random.pick(['A', 'B', 'A', '3', '1', '0'])}000${random.pick(['A', 'B', '4', '0'])}000${random.pick(['A', 'B'])}0000000,\n`
      return [hands(), hands()]
    }
    return [measure(random, true), measure(random, true)]
  }
  for (let part = 0; part < parts; part++) {
    const what = random.below(100)
    if (what < 8) both(`#BPMCHANGE ${90 + random.below(150)}\n`)
    else if (what < 12) both('#GOGOSTART\n')
    else if (what < 15) both(`#DELAY ${random.below(40) / 100}\n`)
    else if (what < 50) {
      // Each seat's own branch, over as many measures.
      const lengths = 1 + random.below(2)
      const routes = [0, 1, 2].map(() => Array.from({ length: lengths }, measures))
      blocks.forEach((_, seat) => {
        if (random.chance(20)) {
          blocks[seat] += routes[0].map((pairOf) => pairOf[seat]).join('')
          return
        }
        blocks[seat] += random.pick([`#BRANCHSTART p,${random.below(90)},${random.below(101)}\n`, `#BRANCHSTART r,${random.below(8)},${random.below(16)}\n`])
        ;['#N', '#E', '#M'].forEach((name, route) => (blocks[seat] += `${name}\n${routes[route].map((pairOf) => pairOf[seat]).join('')}`))
        blocks[seat] += '#BRANCHEND\n'
      })
    }
    const [first, second] = measures()
    blocks[0] += first
    blocks[1] += second
  }
  const header = (course: string) => `COURSE:${course}\nLEVEL:${1 + random.below(10)}\nBALLOON:${Array.from({ length: 30 }, () => random.below(11)).join(',')}\n`
  const title = `TITLE:pair ${seed}\nBPM:${bpm}\nOFFSET:-1\n`
  if (sided) return { text: `${title}${header(courses[0])}#START P1\n${blocks[0]}#END\n#START P2\n${blocks[1]}#END\n`, courses, sides: ['p1', 'p2'] }
  // Both on the one block of a course.
  if (courses[0] === courses[1]) return { text: `${title}${header(courses[0])}#START\n${blocks[0]}#END\n`, courses, sides: ['single', 'single'] }
  return { text: `${title}${header(courses[0])}#START\n${blocks[0]}#END\n${header(courses[1])}#START\n${blocks[1]}#END\n`, courses, sides: ['single', 'single'] }
}

/**
 * The jobs of two seats: brought on a frame at a time as the game does, 1P then 2P; and both at once, recorded or by themselves.
 * `remote`: the same charts, their drumroll branches counting the big ones alone, in a remote match.
 */
function pairJobs(seed: number, remote: boolean, add: (job: Job) => void): void {
  const { text: made, courses, sides } = generatePair(seed)
  // There, whose hits a kusudama takes may not matter to a branch that counts those on the big ones alone.
  const text = remote ? made.replaceAll('#BRANCHSTART r,', `#BRANCHSTART ${seed % 2 === 0 ? 'R' : 'RB'},`) : made
  const random = new Random(seed, 0xb5297a4d3f84d5b5n)
  const written = courses.map((course, seat) => load(text, course, sides[seat]))
  const end = Math.max(...written.map(({ chart }) => chart.duration)) + 3
  const job = (what: string, loaded: Loaded[], records: string[], auto: boolean, forced: BranchRoute | undefined, rate: number, steps: number[]) => {
    const seats = courses.map((course, seat) => ({ course, side: sides[seat], replay: records[seat] }))
    const line = JSON.stringify({ kind: 'pair', text, seats, route: forced ?? -1, rate, remote, steps })
    const paired = pair(loaded[0], loaded[1], remote)
    const balloons = loaded.flatMap(({ chart }, seat) => chart.notes.filter((note, i) => note.kind !== paired.seats[seat].chart.notes[i].kind)).length
    add({ kind: 'pair', what: `${remote ? 'remote ' : ''}pair ${seed} ${what}`, seed: (remote ? 200000 : 100000) + seed, text, line, pair: paired, remote, balloons, auto, forced, rate, steps })
  }
  for (const autos of [[true, true], [false, false], [false, true]]) {
    const rate = random.pick([1, 1, 0.5, 1.7])
    const forced = random.chance(20) ? random.pick(ROUTES) : undefined
    const hits = written.map(({ chart }, seat) => (autos[seat] ? [] : pressesFor(random, chart, rate)))
    const next = [0, 0]
    const steps: number[] = []
    for (let time = -1; time < end; ) {
      time += frame(random)
      for (const seat of [0, 1]) {
        for (; next[seat] < hits[seat].length && hits[seat][next[seat]].at <= time; next[seat]++) {
          const { at, ka } = hits[seat][next[seat]]
          steps.push(seat, HIT, at, Number(ka))
        }
        steps.push(seat, ADVANCE, time, Number(autos[seat]))
      }
    }
    job(`a frame at a time, rate ${rate} forced ${routeName(forced)} auto ${autos}`, written, ['', ''], autos.includes(true), forced, rate, steps)
  }
  for (const recorded of [[true, true], [true, false], [false, true], [false, false]]) {
    const records = written.map(({ chart }, seat) => {
      if (!recorded[seat]) return ''
      const inputs = pressesFor(random, chart, 1).map((hit): [number, number] => [Math.round(hit.at * 1000), hit.ka ? 0 : 1])
      // Whole milliseconds, so that the two seats often press at one; now and then an earlier time after a later one, as a resync leaves.
      for (let i = 1; i < inputs.length; i++) if (random.chance(2)) [inputs[i - 1], inputs[i]] = [inputs[i], inputs[i - 1]]
      const options = `{"speed":${1 + random.below(40)},"inverse":${random.chance(30)},"display":false,"random":0,"flipped":[]}`
      return `{"version":2,"audio_offset_ms":0,"visual_offset_ms":0,"inputs":${JSON.stringify(inputs)},"options":${options}}`
    })
    const loaded = courses.map((course, seat) => (recorded[seat] ? loadReplay(text, course, records[seat], sides[seat]) : written[seat]))
    const steps: number[] = []
    // Some brought on in long steps, where nothing but the order of the presses and strikes keeps the two together.
    const long = random.chance(50)
    for (let time = -1; time < end; ) {
      time += long ? random.unit() * 4 : frame(random)
      steps.push(BOTH, ADVANCE, time, 0)
    }
    job(`together${long ? ' in long steps' : ''}, recorded ${recorded}`, loaded, records, recorded.includes(false), undefined, 1, steps)
  }
}

/** What the pairs ran into: balls broken by 1P and by 2P, hit but not broken, kusudama made balloons, notes seen holding hands and not. */
type PairsSeen = { brokenBy: [number, number]; left: number; balloons: number; hands: number; steps: number }

/** Plays one pair against the game's answers, to the first thing they differ in. */
function pairDifference(answers: Answers, job: PairJob, mine: Float64Array, seen: PairsSeen): string | undefined {
  const sharps = [new Sharp(answers, true), new Sharp(answers, true)]
  const balls = Array.from({ length: answers.num() }, () => new Float64Array(8))
  const together = playTogether(job.pair, job.forced, job.rate)
  const { sessions } = together
  const auto = sessions.map((session) => !session.recorded)
  // The balls as PairWire numbers them: 1P's notes', then 2P's.
  const mineBalls: Kusudama[] = []
  for (const session of sessions) {
    session.chart.notes.forEach((_, i) => {
      const ball = session.kusudamaOf(i)
      if (ball && !mineBalls.includes(ball)) mineBalls.push(ball)
    })
  }
  let differs: string | undefined
  const say = (text: string | undefined) => (differs ??= text)
  if (mineBalls.length !== (job.remote ? 0 : balls.length)) say(`${balls.length} balls in C#, ${mineBalls.length} here`)
  /** In a remote match there are none here, and each of the game's is of one note alone: which, by ball. */
  const alone: [seat: number, note: number][] = []
  sharps.forEach(({ notes, pairing }, seat) => {
    const { chart } = sessions[seat]
    if (notes !== chart.notes.length) return say(`${notes} notes of seat ${seat} in C#, ${chart.notes.length} here`)
    chart.notes.forEach((note, i) => {
      const ball = sessions[seat].kusudamaOf(i)
      if (job.remote && note.kind === NoteKind.Kusudama) alone.push([seat, i])
      const here = [note.kind, note.moji, job.remote && note.kind === NoteKind.Kusudama ? alone.length - 1 : ball ? mineBalls.indexOf(ball) : -1]
      if (here.some((value, k) => value !== pairing[i * 3 + k])) say(`note ${i} of seat ${seat} is kind, text, ball ${pairing.slice(i * 3, i * 3 + 3)} in C#, ${here} here`)
    })
  })
  const at = [-Infinity, -Infinity]
  const count = job.steps.length / 4
  for (let step = -1; step < count; step++) {
    const [seat, kind, time, flag] = step < 0 ? [BOTH, ADVANCE, -Infinity, 0] : job.steps.slice(step * 4, step * 4 + 4)
    const judged: Judged[][] = [[], []]
    let hit = -1
    if (differs === undefined && step >= 0) {
      if (seat === BOTH) for (const event of together.advance(time)) judged[event.seat].push(event)
      else if (kind === HIT) {
        const [result, events] = sessions[seat].hit(flag !== 0, time)
        hit = result === undefined ? 0 : result + 1
        judged[seat] = events
      } else judged[seat] = sessions[seat].advance(time, flag !== 0)
    }
    const before = sharps.map((sharp) => Array.from({ length: sharp.notes }, (_, i) => sharp.isResolved(i)))
    const wereBroken = balls.map((ball) => !Number.isNaN(ball[4]))
    for (const sharp of sharps) sharp.step()
    balls.forEach((ball) => {
      if (answers.num() === 1) ball.set(answers.take(8))
    })
    for (const own of [0, 1]) if (seat === BOTH || seat === own) at[own] = time
    // The one that did not break the ball is told nothing: its note is gone if it was still in play then. (When
    // that was is what is said here, for autoplay's strike is due before the frame it is made in; compared below.)
    sharps.forEach((sharp, own) => {
      for (let i = 0; i < sharp.notes; i++) {
        const ball = sharp.pairing[i * 3 + 2]
        if (ball < 0 || before[own][i] || !sharp.isResolved(i) || wereBroken[ball] || balls[ball][5] !== 1 - own) continue
        sharp.gone[i] = (mineBalls[ball]?.brokenAt ?? NaN) <= sessions[own].chart.notes[i].endTime
      }
    })
    if (differs !== undefined) continue
    const where = step < 0 ? 'as opened' : `step ${step}, seat ${seat} ${kind === HIT ? 'pressed' : 'advanced'} at ${time}`
    sharps.forEach((sharp, own) => {
      const session = sessions[own]
      const found = difference(sharp, session, at[own], seat === BOTH ? auto[own] : flag !== 0, own === seat ? hit : -1, judged[own], mine, new Uint32Array(sharp.shown.length))
      if (found !== undefined) say(`${where}: seat ${own}: ${found}`)
      session.presses.length = 0
    })
    balls.forEach((ball, i) => {
      if (job.remote) {
        // Counted to the same hits, and broken where here the balloon popped.
        const [own, note] = alone[i]
        const state = [sessions[own].longHits[note], Number(sessions[own].gone[note])]
        const theirs = [ball[0], Number(!Number.isNaN(ball[4]))]
        if (state.some((value, k) => value !== theirs[k])) say(`${where}: ball ${i} has its hits and whether it broke as ${theirs} in C#, ${state} here`)
        return
      }
      const here = mineBalls[i]
      const rolls = (own: number) => Number(here.members.some(({ session, note }) => session === sessions[own] && session.isPending(note) && at[own] >= session.chart.notes[note].time))
      const breaker = here.brokenBy === undefined ? -1 : sessions.indexOf(here.brokenBy)
      const state = [here.hits, here.required, here.firstAt ?? NaN, here.lastAt ?? NaN, here.brokenAt ?? NaN, breaker, rolls(0), rolls(1)]
      state.forEach((value, k) => {
        // Autoplay's strike is told here at the time it was due, in the game at the time it was brought on to: the
        // same but for rounding, where the way there is cut at each strike.
        const due = k >= 2 && k <= 4 && job.auto && (seat === BOTH ? Math.abs(value - ball[k]) < 1e-9 : value < ball[k])
        if (!due && !same(value, ball[k])) say(`${where}: ball ${i}'s ${['hits', 'required', 'first hit', 'last hit', 'break', 'breaker', 'rolling of 1P', 'rolling of 2P'][k]} is ${ball[k]} in C#, ${value} here`)
      })
    })
    if (seat === BOTH && step >= 0) {
      mineBalls.forEach((ball, i) => {
        if (ball.rolling(time) !== balls[i][6] + balls[i][7] > 0) say(`${where}: ball ${i} rolls is ${!ball.rolling(time)} in C#, ${ball.rolling(time)} here`)
      })
    }
    seen.steps++
    if (step % 10 === 0) sessions.forEach((session) => session.chart.notes.forEach(({ partner }, i) => partner && session.holdsHands(i) && seen.hands++))
  }
  for (const ball of balls) {
    if (ball[5] >= 0) seen.brokenBy[ball[5]]++
    else if (ball[0] > 0) seen.left++
  }
  seen.balloons += job.balloons
  return differs
}

const reason = unavailable()
if (reason !== undefined) console.warn(`tests/play.test.ts: the comparison with the game's PlaySession is skipped: ${reason}`)

test.skipIf(reason !== undefined)(
  "every step matches the game's play session",
  () => {
    const began = Date.now()
    mkdirSync(out, { recursive: true })
    for (const file of readdirSync(out)) if (file.startsWith('failed-')) rmSync(join(out, file))
    const jobsFile = join(out, 'jobs.jsonl')
    const answersFile = join(out, 'answers.bin')
    rmSync(answersFile, { force: true })

    // The jobs: every chart as it is read, its plays, and its recorded play.
    const jobs: Job[] = []
    const file = openSync(jobsFile, 'w')
    const add = (job: Job) => {
      jobs.push(job)
      writeSync(file, job.line + '\n')
    }
    for (let seed = 0; seed < 400; seed++) jobsOf(seed, add)
    for (const remote of [false, true]) for (let seed = 0; seed < 150; seed++) pairJobs(seed, remote, add)
    oddJobs(add)
    gaugeJobs(add)
    for (const [i, json] of records().entries()) add({ kind: 'record', what: `record ${i}`, json, line: JSON.stringify({ kind: 'record', json }) })
    closeSync(file)
    const generated = Date.now()

    // The game's answers, all at once.
    const run = () =>
      execFileSync(
        'dotnet',
        ['run', '--project', project, '-c', 'Release', '--verbosity', 'quiet', `--property:TjaParser=${parserCheckout}`, `--property:OurTaikoPlay=${gameCheckout}`, '--', jobsFile, answersFile],
        { cwd: here, stdio: ['ignore', 'pipe', 'pipe'], timeout: 270_000, env: { ...process.env, DOTNET_NOLOGO: '1', DOTNET_CLI_TELEMETRY_OPTOUT: '1' } },
      )
    try {
      run()
    } catch {
      // The first build after this folder was moved or renamed leaves its output half refreshed,
      // and the program does not start; the next one is whole.
      run()
    }
    const answered = Date.now()

    const answers = new Answers(answersFile)
    const mismatches: string[] = []
    const kept = new Set<number>()
    const fail = (job: Job, message: string) => {
      const text = `${job.what}: ${message}`
      mismatches.push(text)
      // The first few are kept to look at: the job as reference/play takes it, and its chart.
      if (mismatches.length > 20) return
      writeFileSync(join(out, `failed-${mismatches.length}.json`), job.line + '\n')
      writeFileSync(join(out, `failed-${mismatches.length}.txt`), text + '\n')
      if ((job.kind === 'play' || job.kind === 'chart' || job.kind === 'pair') && !kept.has(job.seed)) {
        kept.add(job.seed)
        writeFileSync(join(out, `failed-seed-${job.seed}.tja`), job.text)
      }
    }
    const refusal = (error: unknown) => (error instanceof TjaError ? `${error.kind}: ${error.message}` : error instanceof Error ? (error.stack ?? error.message) : String(error))

    let charts = 0
    let refused = 0
    let plays = 0
    let closed = 0
    let steps = 0
    let checkedRecords = 0
    let gauges = 0
    let pairs = 0
    const pairsSeen: PairsSeen = { brokenBy: [0, 0], left: 0, balloons: 0, hands: 0, steps: 0 }
    const remoteSeen: PairsSeen = { brokenBy: [0, 0], left: 0, balloons: 0, hands: 0, steps: 0 }
    // What the plays ran into, so that an agreement over nothing does not pass: mines hit, Ad-Libs hit,
    // Kadons completed, balloons popped, plays ending on Expert and on Master, level holds, 可s, misses.
    const seen = [0, 0, 0, 0, 0, 0, 0, 0, 0]
    const faces = [0, 0, 0, 0]
    const mine = new Float64Array(HEADER)

    for (const job of jobs) {
      if (job.kind === 'record') {
        const accepted = answers.num() === 1
        const theirs: number[] = []
        if (accepted) {
          const inputs = answers.num()
          theirs.push(inputs, ...answers.take(inputs * 2), answers.num(), answers.num(), answers.num())
          const flipped = answers.num()
          theirs.push(flipped, ...answers.take(flipped))
        }
        const record = readRecord(job.json)
        const here = record === undefined ? [] : [record.inputs.length, ...record.inputs.flat(), record.speed, Number(record.inverse), Number(record.display), record.flipped.length, ...record.flipped]
        if (accepted !== (record !== undefined)) fail(job, `the game ${accepted ? 'reads' : 'refuses'} it, it is ${record === undefined ? 'refused' : 'read'} here: ${job.json.slice(0, 300)}`)
        else if (theirs.length !== here.length || theirs.some((value, i) => !same(value, here[i]))) fail(job, `read as [${theirs.map(written)}] by the game, [${here.map(written)}] here: ${job.json.slice(0, 300)}`)
        checkedRecords++
        continue
      }
      if (job.kind === 'gauge') {
        for (const notes of job.notes) {
          const status = answers.num()
          const theirs = status === 0 ? answers.take(10) : undefined
          const made = attempt(() => new SoulGauge(notes, job.course, job.level))
          const gauge = made.value
          gauges++
          if (theirs === undefined || gauge === undefined) {
            if (made.status !== status) fail(job, `notes ${notes}: the game ${status === 0 ? 'makes it' : `refuses it as ${status}`}, here it is ${made.status === 0 ? 'made' : `refused as ${made.status} (${refusal(made.error)})`}`)
            continue
          }
          const here = [gauge.clearThreshold() * MAXIMUM_POINTS]
          for (const route of [BranchRoute.Normal, BranchRoute.Expert, BranchRoute.Master]) for (let result = 0; result < 3; result++) here.push(gauge.increment(result, route))
          const at = here.findIndex((value, i) => !same(value, theirs[i]))
          if (at >= 0) fail(job, `notes ${notes}: ${at === 0 ? 'the clear points are' : `the increment of ${['良', '可', '不可'][(at - 1) % 3]} on route ${Math.floor((at - 1) / 3)} is`} ${written(theirs[at])} in C#, ${written(here[at])} here`)
        }
        continue
      }

      const status = answers.num()
      if (job.kind === 'pair') {
        if (status !== 0) {
          fail(job, `the game does not open it (${status}: ${answers.text()}), it opens here`)
          continue
        }
        const differs = pairDifference(answers, job, mine, job.remote ? remoteSeen : pairsSeen)
        if (differs !== undefined) fail(job, differs)
        pairs++
        continue
      }
      if (job.kind === 'chart') {
        if (status !== 0) {
          const message = answers.text()
          if (job.status === 0) fail(job, `the game refuses it (${status}: ${message}), it is read here`)
          else if (job.status !== status) fail(job, `the game refuses it as ${status} (${message}), here as ${job.status} (${refusal(job.error)})`)
          if (!job.replayed) refused++
          continue
        }
        const loaded = job.loaded
        if (loaded === undefined) {
          answers.take(answers.num())
          for (let i = 0; i < 4; i++) answers.text()
          fail(job, `the game reads it, here it is refused: ${refusal(job.error)}`)
          continue
        }
        const differs = chartDifference(answers, loaded)
        if (differs !== undefined) fail(job, differs)
        else if (loaded.hash !== job.hash) fail(job, `its hash is kept as ${loaded.hash}, and the block as written has ${job.hash}`)
        if (!job.replayed) charts++
        continue
      }

      if (status !== 0) {
        const message = answers.text()
        if (job.status === 0) fail(job, `the game does not open it (${status}: ${message}), it opens here`)
        // A record the game cannot read is an argument error here.
        else if (job.status !== (status === 5 ? 3 : status)) fail(job, `the game refuses it as ${status} (${message}), here as ${job.status} (${refusal(job.error)})`)
        closed++
        continue
      }
      const sharp = new Sharp(answers)
      const count = job.steps.length / 3
      let session: PlaySession | undefined
      if (job.status !== 0 || job.loaded === undefined) {
        fail(job, `the game opens it, here it is refused: ${refusal(job.error)}`)
      } else {
        const loaded = job.loaded
        session = job.start === undefined ? play(loaded, job.forced, job.rate) : practice(loaded, job.start, job.forced, job.rate)
        if (sharp.notes !== loaded.chart.notes.length || sharp.bars !== loaded.chart.bars.length) {
          fail(job, `${sharp.notes} notes and ${sharp.bars} bars in C#, ${loaded.chart.notes.length} and ${loaded.chart.bars.length} here`)
          session = undefined
        }
      }
      const bits = new Uint32Array(sharp.shown.length)
      // As it opened, then after each step.
      for (let step = -1; step < count; step++) {
        sharp.step()
        if (session === undefined) continue
        let differs: string | undefined
        let at: string
        try {
          if (step < 0) {
            at = 'as opened'
            differs = difference(sharp, session, -Infinity, false, -1, [], mine, bits)
          } else {
            const time = job.steps[step * 3 + 1]
            const flag = job.steps[step * 3 + 2] !== 0
            if (job.steps[step * 3] === HIT) {
              at = `step ${step}, the press at ${time} ka ${flag}`
              const [result, judged] = session.hit(flag, time)
              differs = difference(sharp, session, time, false, result === undefined ? 0 : result + 1, judged, mine, bits)
            } else {
              at = `step ${step}, advanced to ${time}`
              const judged = session.advance(time, flag)
              differs = difference(sharp, session, time, flag, -1, judged, mine, bits)
              session.presses.length = 0
              if (job.round) faces[session.faceAt(time)]++
            }
            steps++
          }
        } catch (error) {
          at = `step ${step}`
          differs = `it threw here: ${refusal(error)}`
        }
        if (differs !== undefined) {
          fail(job, `${at}: ${differs}`)
          // The rest of the play is only read past.
          session = undefined
        }
      }
      const theirs = answers.take(5)
      if (session === undefined) continue
      plays++
      const summary = session.summary()
      const here = [summary.hits, summary.early, summary.late, summary.meanMs ?? NaN, summary.deviationMs ?? NaN]
      if (here.some((value, i) => !same(value, theirs[i]))) fail(job, `the summary is [${Array.from(theirs, written)}] in C#, [${here.map(written)}] here`)
      if (!job.round) continue
      const notes = session.chart.notes
      const gone = session.gone
      const done = (kind: (note: ChartNote) => boolean) => notes.filter((note, i) => kind(note) && gone[i]).length
      const ends = [
        session.minesHit,
        session.adlibGood + session.adlibOk,
        done(isKadon),
        done(isBalloon),
        Number(session.currentBranch === BranchRoute.Expert),
        Number(session.currentBranch === BranchRoute.Master),
        Number(session.isLevelHeld),
        session.ok,
        session.bad,
      ]
      ends.forEach((value, i) => (seen[i] += value))
    }
    if (!answers.done) mismatches.push('the game answered more than was asked')

    const finished = Date.now()
    console.log(
      `${charts} charts (${refused} refused by both), ${plays} plays (${closed} more opened by neither), ${steps} steps, ${checkedRecords} records, ${gauges} gauges: ${mismatches.length} mismatches\n` +
        `mines hit ${seen[0]}, Ad-Libs hit ${seen[1]}, Kadons ${seen[2]}, balloons popped ${seen[3]}, ended on Expert ${seen[4]} and Master ${seen[5]}, level held ${seen[6]}, 可 ${seen[7]}, 不可 ${seen[8]}; faces ${faces}\n` +
        `${pairs} plays for two, ${pairsSeen.steps} steps: balls broken by 1P ${pairsSeen.brokenBy[0]} and 2P ${pairsSeen.brokenBy[1]}, hit and left whole ${pairsSeen.left}, balloons ${pairsSeen.balloons}, hands held ${pairsSeen.hands}\n` +
        `in a remote match ${remoteSeen.steps} steps: kusudama broken by 1P ${remoteSeen.brokenBy[0]} and 2P ${remoteSeen.brokenBy[1]}, hit and left whole ${remoteSeen.left}\n` +
        `${((generated - began) / 1000).toFixed(1)} s to make the jobs, ${((answered - generated) / 1000).toFixed(1)} s for the game's answers, ${((finished - answered) / 1000).toFixed(1)} s to play and compare`,
    )
    expect(mismatches.slice(0, 20), `${mismatches.length} mismatches; the first are kept in ${out}`).toEqual([])
    expect(faces.every((count) => count > 100), `a face was hardly shown: ${faces}`).toBe(true)
    expect(seen.every((count) => count > 20), `something was hardly played: ${seen}`).toBe(true)
    const { brokenBy, left, balloons, hands } = pairsSeen
    expect([...brokenBy, left, balloons, hands].every((value) => value > 50), `something of two seats was hardly played: ${JSON.stringify(pairsSeen)}`).toBe(true)
    expect([...remoteSeen.brokenBy, remoteSeen.left].every((value) => value > 50), `a remote match was hardly played: ${JSON.stringify(remoteSeen)}`).toBe(true)
    expect([remoteSeen.balloons, remoteSeen.hands]).toEqual([0, 0])
    expect(charts > 200 && plays > 800, `too few charts were read: ${charts} charts, ${plays} plays`).toBe(true)
  },
  600_000,
)

/** Everything a play keeps. */
function everything(session: PlaySession) {
  const { score, combo, maxCombo, good, ok, bad, rolls, gauge, isClear, currentBranch, longHits, gone, gogo, laneAlpha, presses, chart } = session
  const notes = chart.notes.map((note, i) => [note.kind, session.isShown(note), session.isActive(note), session.holdsHands(i)])
  return structuredClone({ score, combo, maxCombo, good, ok, bad, rolls, gauge, isClear, currentBranch, longHits, gone, gogo, laneAlpha, presses, resolved: session.resolved(), summary: session.summary(), notes })
}

test('in a remote match each of the two plays as alone with its kusudama', () => {
  const seen = { broken: 0, left: 0, uncounted: 0, partners: 0, bigOnly: 0, parted: 0 }
  for (let seed = 0; seed < 150; seed++) {
    pairJobs(seed, true, (job) => {
      if (job.kind !== 'pair' || job.steps[0] !== BOTH) return
      const { seats } = job.pair
      const together = playTogether(job.pair, job.forced, job.rate)
      const alone = seats.map((loaded) => play(loaded, job.forced, job.rate))
      // Shown alone, but as the balloons of a remote match.
      const shown = seats.map((loaded) => play(loaded, job.forced, job.rate))
      for (const session of shown) session.dropBalls()
      const judged: Judged[][] = [[], []]
      for (let i = 0; i < job.steps.length; i += 4) {
        const time = job.steps[i + 2]
        for (const { seat, ...event } of together.advance(time)) judged[seat].push(event)
        for (const [seat, session] of alone.entries()) {
          const where = `${job.what}, seat ${seat} at ${time}`
          const own = session.advance(time, !session.recorded)
          expect(judged[seat].splice(0), where).toEqual(own)
          expect(shown[seat].advance(time, !session.recorded), where).toEqual(own)
          // The whole of it now and then, and at the end.
          if (i % 80 !== 0 && i + 4 !== job.steps.length) continue
          const whole = everything(session)
          expect(everything(together.sessions[seat]), where).toEqual(whole)
          expect(everything(shown[seat]), where).toEqual(whole)
        }
      }
      alone.forEach((session, seat) => {
        const { chart } = session
        expect(chart.notes.every((_, i) => together.sessions[seat].kusudamaOf(i) === undefined && shown[seat].kusudamaOf(i) === undefined)).toBe(true)
        for (const note of session.kusudamaNotes) {
          const ball = session.kusudamaOf(note)!
          if (ball.broken) seen.broken++
          else if (ball.hits > 0) seen[chart.notes[note].balloonHits > 0 ? 'left' : 'uncounted']++
        }
        seen.partners += chart.notes.filter(({ partner }) => partner).length
        seen.bigOnly += chart.branches.filter((branch) => branch.bigOnly).length
        seen.parted += Number(session.currentBranch !== BranchRoute.Normal)
      })
    })
  }
  expect(Object.values(seen).every((count) => count > 20), JSON.stringify(seen)).toBe(true)
})

test('records the game refuses are refused', () => {
  const read = (json: string) => readRecord(json) !== undefined
  expect(read('{"version":1,"audio_offset_ms":0,"visual_offset_ms":0,"inputs":[[5,1],[470.5,3]]}')).toBe(true)
  expect(read('{"version":1,"inputs":[]}')).toBe(false)
  expect(read('{"version":1,"audio_offset_ms":0,"visual_offset_ms":0,"inputs":[[5,4]]}')).toBe(false)
  expect(read('{"version":1.0,"audio_offset_ms":0,"visual_offset_ms":0,"inputs":[]}')).toBe(false)
  expect(read('{"version":2,"audio_offset_ms":0,"visual_offset_ms":0,"inputs":[]}')).toBe(false)
  expect(
    read('{"version":2,"audio_offset_ms":0,"visual_offset_ms":0,"inputs":[],"options":{"speed":10,"inverse":false,"display":false,"random":0,"flipped":[3,3]}}'),
  ).toBe(false)
  expect(
    read('{"version":2,"audio_offset_ms":0,"visual_offset_ms":0,"inputs":[],"options":{"speed":10,"inverse":false,"display":false,"random":0,"flipped":[3,7]}}'),
  ).toBe(true)
  // Read, with what it holds.
  expect(readRecord('{"version":2,"audio_offset_ms":0,"visual_offset_ms":0,"inputs":[[5,1],[470.5,3]],"options":{"speed":12,"inverse":true,"display":false,"random":1,"flipped":[3,7]}}')).toEqual({
    inputs: [
      [5, 1],
      [470.5, 3],
    ],
    speed: 12,
    inverse: true,
    display: false,
    flipped: [3, 7],
  })
  expect(read('')).toBe(false)
  expect(read('   ')).toBe(false)
})

test('a file says its title and its song', () => {
  expect(header('TITLE:generated\nSUBTITLE:--sub\nWAVE:song.ogg\nBPM:120\nCOURSE:Oni\n#START\n1,\n#END\n')).toEqual({ title: 'generated', wave: 'song.ogg' })
})
