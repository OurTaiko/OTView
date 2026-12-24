// One play of a taiko chart, judged as OurTaikoPlay judges it: a rewrite of the game's
// `PlaySession` and what it leans on (the soul gauge, the branch conditions, the 真打 score, the
// kusudama, the play record), alone or as one of two seats that play together. The game's C# (OurTaikoPlay `Runtime/Core`) is the
// reference; `tests/play.test.ts` plays the same charts with the same presses through both and
// compares every step.

import type { BranchRoute, TaikoChart } from 'tjaparser/chart'
import * as canonical from 'tjaparser/canonical'
import * as lines from 'tjaparser/lines'
import * as parser from 'tjaparser/parser'
import { ShinuchiScoring } from 'tjaparser/scoring'
import * as songInfo from 'tjaparser/songInfo'
import { Kusudama, shareKusudamas, type SeatNote } from './kusudama'
import { handPartners } from './partners'
import { applyRecord, readRecord, type PlayRecord } from './record'
import { PlaySession } from './session'
import { Together } from './together'

export { BALL_MATCH_WINDOW, Kusudama, type BallMember, type SeatNote } from './kusudama'
export { HAND_MATCH_WINDOW } from './partners'
export { applyRecord, readRecord, type PlayRecord } from './record'
export {
  AUTO_BALLOON_MAX_RATE,
  AUTO_ROLL_RATE,
  BAD_WINDOW,
  Face,
  GOOD_WINDOW,
  Judgment,
  KADON_WAIT,
  OK_WINDOW,
  PlaySession,
  autoLongHits,
  autoLongRate,
  type Judged,
  type Summary,
} from './session'
export { Together, type SeatJudged } from './together'

/** A block of a file, read and ready to be played. */
export type Loaded = {
  chart: TaikoChart
  scoring: ShinuchiScoring
  /**
   * The content hash (`v2:` + SHA-256 of the canonical text) of the block as written: a recorded
   * play's options do not change it.
   */
  hash: string
  /** The recorded play the chart was read for and a play of it shows. */
  record: PlayRecord | undefined
}

/** The file's header fields a player needs beside the chart. */
export type Header = { title: string; wave: string }

export function header(text: string): Header {
  const info = songInfo.read(lines.read(text))
  return { title: info.title, wave: info.wave }
}

function scoringOf(chart: TaikoChart): ShinuchiScoring {
  const scoring = ShinuchiScoring.of(chart)
  if (scoring === undefined) throw new parser.TjaError('argument', `Unsupported course '${chart.course}'.`)
  return scoring
}

/** Which of a course's blocks: the one everybody plays, or one seat's of a chart for two. */
export type Side = 'single' | 'p1' | 'p2'

/**
 * Reads a block of a course (`Oni`, `3`, `Ura`…): the one the 1P seat plays (the single one where
 * the course has it, else the P1 one: the game's SeatBlocks), or the `side` asked for where the
 * course has that one.
 */
export function load(text: string, course: string, asked?: Side): Loaded {
  const read = lines.read(text)
  const wanted = songInfo.difficultyOf(course)
  const blocks = songInfo.read(read).blocks
  const has = (side: string) => wanted !== undefined && blocks.some((block) => block.difficulty === wanted && block.side === side)
  const side = asked !== undefined && has(asked) ? asked : !has('single') && has('p1') ? 'p1' : 'single'
  return loadRead(parser.parseLines(text, read, course, side))
}

/** A chart that is read already (`tjaparser`), as `load` has it. */
export function loadRead(chart: TaikoChart): Loaded {
  return { chart, scoring: scoringOf(chart), hash: canonical.hash(chart), record: undefined }
}

/**
 * The block `load` reads, as a recorded play had it (the game's `Online.PlayRecord` as JSON,
 * version 1 or 2): its options applied to the chart. A play opened from it shows the record.
 * A record that cannot be read is an `argument` error.
 */
export function loadReplay(text: string, course: string, replay: string, side?: Side): Loaded {
  const record = readRecord(replay)
  if (record === undefined) throw new parser.TjaError('argument', 'The recorded play cannot be read.')
  const loaded = load(text, course, side)
  applyRecord(record, loaded.chart)
  loaded.scoring = scoringOf(loaded.chart)
  loaded.record = record
  return loaded
}

/**
 * Opens a play: on a fixed route as practice does, or by the chart's own branch conditions
 * without one; a recorded play always by the conditions. `rate` is the playback rate.
 *
 * A play only reads its chart and its record, so every play opened from one `Loaded` shares them.
 */
export function play(loaded: Loaded, forced: BranchRoute | undefined, rate: number): PlaySession {
  if (loaded.record !== undefined) return PlaySession.replay(loaded.chart, loaded.record, rate)
  return PlaySession.create(loaded.chart, forced, rate)
}

/**
 * A practice attempt from a chart time: nothing before it is judged or counted, and a drumroll
 * it falls in counts from there. A recorded play is opened from its beginning instead, and
 * judged up to wherever it is advanced to.
 */
export function practice(loaded: Loaded, start: number, forced: BranchRoute | undefined, rate: number): PlaySession {
  if (loaded.record !== undefined) return play(loaded, forced, rate)
  return PlaySession.practiceAt(loaded.chart, start, forced, rate)
}

/** The charts of two seats that play together, 1P's then 2P's, and what of them is shared. */
export type Pair = {
  /** As they are played together: a kusudama the other seat has none for is a balloon. Its own `Loaded`; those paired are left as they were. */
  seats: readonly [Loaded, Loaded]
  /** The notes that share each kusudama ball, in time order. A kusudama on none is played as a balloon is. */
  balls: readonly (readonly SeatNote[])[]
  /** For each seat's partner notes, the other seat's at the same time. */
  hands: readonly [ReadonlyMap<number, readonly number[]>, ReadonlyMap<number, readonly number[]>]
}

/**
 * Two seats' charts of one song (each its own course, side and record) as they are played together:
 * at one machine, or in a `remote` match, each on a machine of its own. There nothing is shared:
 * each seat's play is what it is alone, its kusudama played as balloons, and nobody holds hands.
 */
export function pair(first: Loaded, second: Loaded, remote = false): Pair {
  if (remote) return { seats: [{ ...first }, { ...second }], balls: [], hands: [new Map(), new Map()] }
  const { charts, balls } = shareKusudamas([first.chart, second.chart])
  return {
    seats: [
      { ...first, chart: charts[0] },
      { ...second, chart: charts[1] },
    ],
    balls,
    hands: [handPartners(charts[0], charts[1]), handPartners(charts[1], charts[0])],
  }
}

/** Opens a play of two seats, each as `play` opens one, with the kusudama they share and the hands they hold. */
export function playTogether({ seats, balls, hands }: Pair, forced: BranchRoute | undefined, rate: number): Together {
  const sessions = [play(seats[0], forced, rate), play(seats[1], forced, rate)] as const
  for (const session of sessions) session.dropBalls()
  const shared = balls.map((notes) => {
    const ball = new Kusudama(notes.map(({ seat, note }) => ({ session: sessions[seat], note })))
    for (const { session, note } of ball.members) session.shareKusudama(note, ball)
    return ball
  })
  sessions[0].linkHands(sessions[1], hands[0])
  sessions[1].linkHands(sessions[0], hands[1])
  return new Together(sessions, shared)
}
