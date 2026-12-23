// What one seat has in the picture while a chart is open: its lane and what moves on it, its score
// rank's badge and the ending of its crown. (Its Don and its nameplate are the page's, and stay
// from chart to chart: the player keeps those.)

import { Container } from 'pixi.js'
import type { ChartInfo, Core, Frame, Judged, Result } from './core'
import { Effects } from './effects'
import { Ending, RankBadge, type Crown } from './finale'
import { Lane } from './lane'
import { layouts, type SeatLayout } from './layout'
import type { Fonts } from './lettering'
import type { Seat } from './seat'
import type { Skin } from './skin'

export class SeatView {
  readonly layout: SeatLayout
  readonly lane: Lane
  readonly rank: RankBadge
  /** Where the ending is, whichever it is. */
  readonly endingPlace = new Container()
  private shownEnding: Ending | null = null
  effects: Effects
  /** What the whole of its play comes to, once that is known. */
  result: Result | null = null
  /** The Don was told the play is ending (once a play, until a seek). */
  cheered = false

  constructor(
    readonly seat: Seat,
    private readonly skin: Skin,
    info: ChartInfo,
    fonts: Fonts,
    /** The play as it was last drawn. */
    public last: Frame,
  ) {
    this.layout = layouts[seat]
    this.lane = new Lane(skin, this.layout, info, fonts)
    this.rank = new RankBadge(skin, this.layout, info.kiwami)
    this.effects = new Effects(last)
    void this.rank.want()
  }

  get ending(): Ending | null {
    return this.shownEnding
  }

  /** The ending of a crown, fetched now, behind everything else, so that it is there by the end. */
  setEnding(crown: Crown | null): void {
    if (this.shownEnding?.crown === crown) return
    this.shownEnding?.destroy()
    this.shownEnding = null
    if (!crown) return
    this.shownEnding = new Ending(this.skin, this.layout, crown)
    this.endingPlace.addChild(this.shownEnding.view)
    void this.shownEnding.want()
  }

  /** The play stands somewhere, nothing in the air. */
  stand(frame: Frame): void {
    this.last = frame
    this.effects = new Effects(frame)
    this.rank.reset(frame.score)
    this.cheered = false
  }

  /** Another chart under the play, which goes on (Effects.rebase). */
  take(info: ChartInfo, frame: Frame, find: (note: number) => number | null): void {
    this.lane.take(info)
    this.last = frame
    this.effects.rebase(frame, find)
    this.rank.rebase(info.kiwami, frame.score)
  }

  /** What was judged of its notes starts what it starts; `now` is the play's own clock. */
  show(core: Core, judged: readonly Judged[], frame: Frame, time: number, now: number): void {
    const { effects, seat } = this
    const { notes } = core.infoOf(seat)
    this.last = frame
    for (const event of judged) effects.judge(event, notes[event.note], frame, time, now, core.autoOf(seat))
    effects.follow(frame, time, now)
    this.rank.follow(frame.score, now)
  }

  /** `replay`: a press's timing is told. `sinceEnd`: real seconds since the play's end. */
  draw(time: number, now: number, replay: boolean, sinceEnd: number): void {
    this.lane.draw(this.last, this.effects, time, now, replay)
    this.shownEnding?.draw(sinceEnd)
    this.rank.draw(now)
  }

  destroy(): void {
    this.lane.destroy()
    this.rank.destroy()
    this.endingPlace.destroy({ children: true })
  }
}
