// The 3D Don (どんちゃん) and its companion (puchichara) beside the lane, reacting to the play as
// in the game. Three parts under ./don: `driver` decides which motion the play calls for (the
// game's DonLaneDriver), `figure` draws the Don with the website's three.js renderer and shows
// that as sprites, `look` reads the catalog and chooses what the Don wears.

import type { Container } from 'pixi.js'
import { DonDriver } from './don/driver'
import { DonFigure } from './don/figure'
import { chooseLook, defaultCatalogUrl, defaultRoot, fetchCatalog, rootAt } from './don/look'
import type { DonJudged, DonOptions, DonState } from './don/types'

export type { DonJudged, DonLookChoice, DonOptions, DonState } from './don/types'

export class DonActor {
  /** Under the lane: add between the background and the lane. 1920×1080 design coordinates. */
  readonly back: Container
  /** Over the lane (the Don while it holds a balloon): add above the lane. */
  readonly front: Container
  private readonly driver: DonDriver

  private constructor(private readonly figure: DonFigure) {
    this.back = figure.back
    this.front = figure.front
    this.driver = new DonDriver(figure)
  }

  /**
   * Fetches the catalog and starts loading the model; the Don appears when it has loaded. Rejects
   * if the catalog cannot be had, or there is no WebGL for the Don's own canvas.
   */
  static async create(options: DonOptions = {}): Promise<DonActor> {
    const catalog = await fetchCatalog(options.catalogUrl ?? defaultCatalogUrl)
    const figure = new DonFigure(catalog, rootAt(options.root ?? defaultRoot), chooseLook(options.look), options.pixelsPerUnit)
    return new DonActor(figure)
  }

  /** A judged note, in order, with the state after it. */
  judged(event: DonJudged, state: DonState): void {
    this.driver.judged(event, state)
  }

  /** Once a frame, before Pixi renders. */
  update(state: DonState): void {
    // Chara.Bpm = |BpmAt(time)|; a paused play holds the Don still.
    this.figure.setBpm(state.playing ? state.bpm : 0)
    this.driver.update(state)
    this.figure.frame()
  }

  /** After a seek or restart: forget streaks and long notes, stand at rest for this state. */
  reset(state: DonState): void {
    this.driver.reset(state)
  }

  /** The play reached its end. */
  ending(cleared: boolean, fullCombo: boolean): void {
    this.driver.ending(cleared, fullCombo)
  }

  destroy(): void {
    this.figure.destroy()
  }
}
