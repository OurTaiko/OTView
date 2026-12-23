// Two seats playing one song together, brought on as one: their kusudama balls are shared, so what
// one seat does changes the other's play, and the two must come to every such moment in the order
// it was. (In the game the frame is that order: each frame brings on 1P, then 2P.)
//
// So the way to a time is cut where one seat's play may matter to the other: at every recorded
// press, at every strike of autoplay on a ball, and at every checkpoint (a branch decides whose
// count a ball needs). Up to each cut both seats are brought on, 1P first. What the play comes to
// then does not depend on how far it is brought on at a time.

import { Kusudama } from './kusudama'
import { autoLongHits, autoStrikeAt, type Judged, type PlaySession } from './session'

/** What a seat judged; `seat` is 0 for 1P and 1 for 2P. */
export type SeatJudged = Judged & { seat: 0 | 1 }

export class Together {
  readonly sessions: readonly [PlaySession, PlaySession]
  /** The balls both seats share, in time order. */
  readonly balls: readonly Kusudama[]
  /** The first ball that may still be struck. */
  private nextBall = 0
  /** The furthest the two were brought to. */
  private reached = -Infinity
  private judged: SeatJudged[] = []

  constructor(sessions: readonly [PlaySession, PlaySession], balls: readonly Kusudama[]) {
    this.sessions = sessions
    this.balls = balls
  }

  /**
   * Brings both up to a chart time: a recorded play by its presses, the other seat by autoplay.
   * What was judged comes back in the order it was.
   */
  advance(time: number): SeatJudged[] {
    for (;;) {
      const seat = this.nextToPress()
      const pressAt = seat === undefined ? undefined : this.sessions[seat].nextInputAt
      const cut = this.nextCut()
      if (cut !== undefined && cut <= time && (pressAt === undefined || cut < pressAt)) {
        this.run(cut)
      } else if (seat !== undefined && pressAt !== undefined && pressAt <= time) {
        this.run(pressAt)
        this.sessions[seat].pressNext()
        this.collect(seat)
      } else {
        break
      }
    }
    this.run(time)
    for (const session of this.sessions) session.look(time)
    const { judged } = this
    this.judged = []
    return judged
  }

  /** The seat whose recorded press is next: the earlier one, 1P at the same time. Each seat's keep their own order. */
  private nextToPress(): 0 | 1 | undefined {
    const [first, second] = this.sessions.map((session) => session.nextInputAt)
    if (first === undefined) return second === undefined ? undefined : 1
    return second !== undefined && second < first ? 1 : 0
  }

  /** The next checkpoint of either seat or strike of autoplay on a ball. */
  private nextCut(): number | undefined {
    let next: number | undefined
    const consider = (at: number | undefined) => {
      if (at !== undefined && at < (next ?? Infinity)) next = at
    }
    for (const session of this.sessions) consider(session.nextCheckpointAt)
    while (this.nextBall < this.balls.length && this.over(this.balls[this.nextBall])) this.nextBall++
    for (let i = this.nextBall; i < this.balls.length; i++) {
      const { members } = this.balls[i]
      // In time order, a ball's earliest note first: neither it nor a later one is struck before that.
      if (next !== undefined && members[0].session.chart.notes[members[0].note].time > next) break
      for (const { session, note } of members) {
        if (session.recorded || !session.isPending(note)) continue
        const struck = session.chart.notes[note]
        const made = session.longHits[note]
        if (made >= autoLongHits(struck, struck.endTime, -Infinity)) continue
        const at = autoStrikeAt(struck, made, -Infinity)
        // One that was due by now was made with everything else due.
        if (at > this.reached) consider(at)
      }
    }
    return next
  }

  /** Whether nobody will strike a ball any more. */
  private over(ball: Kusudama): boolean {
    return ball.broken || ball.members.every(({ session, note }) => session.resolved()[note] || session.chart.notes[note].endTime < this.reached)
  }

  private run(time: number): void {
    for (const seat of [0, 1] as const) {
      const session = this.sessions[seat]
      session.run(time, !session.recorded)
      this.collect(seat)
    }
    this.reached = Math.max(this.reached, time)
  }

  private collect(seat: 0 | 1): void {
    for (const judged of this.sessions[seat].takeJudged()) this.judged.push({ ...judged, seat })
  }
}
