// One kusudama ball, a rewrite of the game's `Kusudama.cs` (OurTaikoPlay `Runtime/Core`). Alone it
// is one 9 note; in two-player play each seat's kusudama at the same time is the same ball.
// Every seat's don counts toward the sum of the members' BALLOON counts, and the hit that reaches
// it breaks the ball for every seat at once. Each seat keeps its own roll count and score for its
// own hits. Unbroken, every member just ends at its tail.

import { NoteKind, type TaikoChart } from 'tjaparser/chart'
import * as moji from 'tjaparser/moji'
import type { PlaySession } from './session'

/** OpenTaiko's msMatchErrorLimit: how far apart the heads, and the tails, of one ball's notes may be. */
export const BALL_MATCH_WINDOW = 0.1

/** A seat's note on a ball. */
export type BallMember = { readonly session: PlaySession; readonly note: number }

export class Kusudama {
  readonly members: readonly BallMember[]
  /** Shared don hits so far, from every seat. */
  hits = 0
  /** Chart times of the first and the latest hit and of the breaking one; undefined until then. */
  firstAt: number | undefined
  lastAt: number | undefined
  brokenAt: number | undefined
  /** The seat's play that broke it. */
  brokenBy: PlaySession | undefined

  constructor(members: readonly BallMember[]) {
    this.members = members
  }

  get broken(): boolean {
    return this.brokenAt !== undefined
  }

  /**
   * The hits that break the ball: the BALLOON counts of the members on the routes being played;
   * a route not chosen yet counts nothing.
   */
  get required(): number {
    let sum = 0
    for (const { session, note } of this.members) {
      const { notes } = session.chart
      if (session.isActive(notes[note])) sum += notes[note].balloonHits
    }
    return sum
  }

  /** Whether any seat still takes hits on it at a time: a member active, reached and neither broken nor past its tail. */
  rolling(time: number): boolean {
    return this.members.some(({ session, note }) => session.isPending(note) && time >= session.chart.notes[note].time)
  }

  /**
   * A don from a seat's play at a chart time: whether it broke the ball. One with nothing to count
   * (BALLOON 0) never breaks.
   */
  hit(by: PlaySession, time: number): boolean {
    this.hits++
    this.firstAt ??= time
    this.lastAt = time
    const { required } = this
    if (this.broken || required <= 0 || this.hits < required) return false
    this.brokenAt = time
    this.brokenBy = by
    for (const { session, note } of this.members) session.endKusudama(note, time)
    return true
  }
}

/** A note of a seat: 0 is 1P and 1 is 2P, as the two charts of a pair are. */
export type SeatNote = { readonly seat: 0 | 1; readonly note: number }

/**
 * Two-player play: each kusudama of one seat with the other seat's kusudama at the same time (any
 * route), as the notes that share a ball; and the two charts as they are then played. A kusudama
 * with no partner plays as an ordinary balloon, as OpenTaiko downgrades it: in a copy, so that the
 * charts given are left as they are, for a seat that plays one alone.
 */
export function shareKusudamas(charts: readonly [TaikoChart, TaikoChart]): { charts: [TaikoChart, TaikoChart]; balls: SeatNote[][] } {
  const noteOf = ({ seat, note }: SeatNote) => charts[seat].notes[note]
  const all: SeatNote[] = []
  for (const seat of [0, 1] as const) {
    charts[seat].notes.forEach((note, i) => {
      if (note.kind === NoteKind.Kusudama) all.push({ seat, note: i })
    })
  }
  // Stable: 1P's notes come first at a time, then 2P's.
  all.sort((a, b) => noteOf(a).time - noteOf(b).time)
  const groups: SeatNote[][] = []
  for (const member of all) {
    const note = noteOf(member)
    const ball = groups.find(([first]) => {
      const lead = noteOf(first)
      return Math.abs(lead.time - note.time) < BALL_MATCH_WINDOW && Math.abs(lead.endTime - note.endTime) < BALL_MATCH_WINDOW
    })
    if (ball) ball.push(member)
    else groups.push([member])
  }
  const shared = (ball: SeatNote[]) => ball.some(({ seat }) => seat !== ball[0].seat)
  const played = (seat: 0 | 1): TaikoChart => {
    const chart = charts[seat]
    const alone = new Set(groups.filter((ball) => !shared(ball) && ball[0].seat === seat).flatMap((ball) => ball.map(({ note }) => note)))
    if (alone.size === 0) return chart
    return { ...chart, notes: chart.notes.map((note, i) => (alone.has(i) ? { ...note, kind: NoteKind.Balloon, moji: moji.BALLOON } : note)) }
  }
  return { charts: [played(0), played(1)], balls: groups.filter(shared) }
}
