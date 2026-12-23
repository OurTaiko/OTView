// Someone at their drum, and what they play.

import type { HandPress } from '../engine/hands'
import type { Seat } from '../engine/seat'
import type { HandsCamera } from './camera'
import { lastBefore, strokesOf, type Strokes } from './motion'
import type { Person } from './person'

export class Drummer {
  private strokes: Strokes = [[], []]
  /** The times of each key's presses, for the light on the drum. */
  private keys: { time: number }[][] = [[], [], [], []]

  constructor(
    readonly person: Person,
    readonly seat: Seat,
  ) {}

  play(presses: readonly HandPress[]): void {
    this.strokes = strokesOf(presses)
    this.keys = [[], [], [], []]
    for (const { time, key } of presses) this.keys[key]?.push({ time })
    for (const times of this.keys) times.sort((a, b) => a.time - b.time)
  }

  /** At a time, as `camera` sees them: of themselves, from their own head, their hands alone. */
  pose(time: number, camera: HandsCamera): void {
    this.person.seenByThemselves = camera.inHeadOf(this.seat)
    this.person.pose(this.strokes, time)
  }

  /** The seconds since each key was last pressed, -1 for never. */
  since(time: number): number[] {
    return this.keys.map((times) => {
      const last = times[lastBefore(times, time)]
      return last ? time - last.time : -1
    })
  }
}
