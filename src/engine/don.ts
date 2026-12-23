// The Don (どんちゃん) and its companion (puchichara) beside the lane, reacting to the play as in
// the game. The Don itself is not made here: the page hands one over (./don/types Don). Two parts
// under ./don: `driver` decides which motion the play calls for (the game's DonLaneDriver),
// `figure` has the Don drawn and shows its canvas as sprites.
//
// The Don goes by the chart's clock: every call here carries the play's state, whose time is
// handed on before anything else, and nothing under here reads the page's clock to move the Don.

import type { Container } from 'pixi.js'
import { DonDriver } from './don/driver'
import { DonFigure } from './don/figure'
import type { Don, DonJudged, DonState } from './don/types'
import type { SeatLayout } from './layout'

export { donFrame } from './don/types'
export type { Don, DonJudged, DonState } from './don/types'

export class DonActor {
  /** Under the lane: add between the background and the lane. 1920×1080 design coordinates. */
  readonly back: Container
  /** Over the lane (the Don while it holds a balloon): add above the lane. */
  readonly front: Container
  private readonly driver: DonDriver

  private readonly figure: DonFigure

  /** `ratio`: the renderer's pixels to a logical pixel of the stage. */
  constructor(don: Don, ratio: () => number, layout: SeatLayout) {
    this.figure = new DonFigure(don, ratio, layout)
    this.back = this.figure.back
    this.front = this.figure.front
    this.driver = new DonDriver(this.figure)
  }

  /** A judged note, in order, with the state after it. */
  judged(event: DonJudged, state: DonState): void {
    this.at(state)
    this.driver.judged(event, state)
  }

  /** Once a frame, before Pixi renders. `now`: a frame of a video (see DonFigure.frame). */
  update(state: DonState, now = false): void {
    this.at(state)
    // Chara.Bpm = |BpmAt(time)|
    this.figure.setBpm(state.bpm)
    this.driver.update(state)
    this.figure.frame(now)
  }

  /** Whether the Don can be drawn (its model has loaded). */
  get ready(): boolean {
    return this.figure.loaded
  }

  /** After a seek or restart: forget streaks and long notes, stand at rest for this state. */
  reset(state: DonState): void {
    this.at(state)
    this.driver.reset(state)
    this.figure.jumped()
  }

  /** The last note is behind: the Don cheers a play that cleared without a 不可. */
  ending(cleared: boolean, fullCombo: boolean, state: DonState): void {
    this.at(state)
    this.driver.ending(cleared, fullCombo)
  }

  private at(state: DonState): void {
    this.figure.time = state.time * 1000
    this.figure.beat = state.beat
  }

  /** Takes the Don's sprites away; the Don itself is its maker's to dispose. */
  destroy(): void {
    this.figure.destroy()
  }
}
