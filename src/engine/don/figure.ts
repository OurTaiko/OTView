// The Don and its companion as the Pixi scene shows them: the Don the page handed over (./types
// Don) draws both into a canvas of its own that is never put on the page, and that canvas is the
// texture of two sprites, one under the lane and one over it, of which one shows at a time (the
// game's DonView, and the two sorting orders DonLaneDriver moves it between).
//
// The Don has no clock of its own. `time` is the chart's (the audio's while there is sound), set
// by whoever drives the play before anything else is asked, with the chart's beat at that time;
// the renderer is drawn at that time from `frame`, so a paused play is a still Don, a seek moves
// it, and at twice the speed it dances twice as fast, on the beat.
//
// Where it stands, from the game:
// - DonView.Create: the Don's rect is 640 × 640 layout units with its pivot at (0.5, 0.2), and the
//   pivot (the feet) is put at (x, y) from the parent's top left, y down.
// - The parent is NoteLane, whose top left is (0, 276) of the 1920×1080 layout (NoteLane.prefab).
// - DonLaneDriver.SpotP1 (248, 29) and SpotBalloon (615, 180) are those (x, y).
// So the feet are at (248, 305) under the lane, which hides them, and at (615, 456) with a
// balloon; the picture reaches 320 to each side of the feet, 512 above and 128 below.
// The companion is in the same picture (DonView.DrawPuchi): 225 square, its centre 135 to the left
// of the feet and 180 above them.

import { CanvasSource, ColorMatrixFilter, Container, Sprite, Texture } from 'pixi.js'
import type { DonBody, DonMotion, DonTint } from './driver'
import { donFrame, type Don } from './types'

/** DonView.Create's defaults: the side of the area the Don may cover, and how far up it the feet are. */
const area = donFrame.width
const feet = donFrame.pivotY
/**
 * The motions are keyframed at 60 a second: on a faster screen the Don is drawn every other
 * refresh (three quarters of the interval, so that a 60 Hz screen's uneven refreshes all draw).
 */
const minFrameMs = (0.75 * 1000) / 60
/** NoteLane's top in the 1920×1080 layout. */
const laneTop = 276
/** DonLaneDriver.SpotP1 and SpotBalloon, from the lane's top left. */
const home = { x: 248, y: laneTop + 29 }
const balloonSpot = { x: 615, y: laneTop + 180 }

/** The canvas's side in pixels is the area's on screen, within these. */
const canvasMin = 160
const canvasMax = 1536
/** Frames the scene has to be shown at another size before the canvas is remade: a window being dragged does not remake it every frame. */
const resizeAfterFrames = 12

/**
 * A miss streak: the game's composite keeps 0.65 of the colour (Chara3D.SetTint(black, 0.35)), in
 * linear light; that is about 0.82 of an sRGB value, which is what a sprite's tint multiplies.
 */
const missStreakTint = 0xd1d1d1
/** A full gauge: the game adds Color32(125, 110, 5) inside the silhouette. */
const gold = [125 / 255, 110 / 255, 5 / 255] as const

/** The motions that loop or hold (the game's Chara3D.SetAnim): a one-shot goes back to the last of them. */
const loops = (motion: DonMotion) =>
  motion === 'Normal' || motion === 'Sabi' || motion.endsWith('NoBeat') || motion === 'Miss6' || motion.endsWith('Loop')

export class DonFigure implements DonBody {
  /** Under the lane, and over it. */
  readonly back = new Container()
  readonly front = new Container()

  private readonly source: CanvasSource
  private readonly texture: Texture
  private readonly under: Sprite
  private readonly over: Sprite
  private goldFilter: ColorMatrixFilter | null = null

  /** The chart's time in milliseconds: the clock everything here goes by. Set before asking anything. */
  time = 0
  /** The chart's beat at that time: what a looping motion follows. */
  beat = 0
  /** The loop the Don is in, or goes back to. */
  private loop: DonMotion = 'Normal'
  private bpm = NaN
  /** The Don can be drawn (its model has loaded) and is in the play's loop. */
  private ready = false
  /** The canvas has a picture of the Don in it. */
  private drawn = false
  private holding = false
  private side = 0
  private resizeWaited = 0
  /** When the canvas was last drawn, on the page's clock: a fast screen does not draw it every refresh. */
  private drawnAt = -Infinity
  private destroyed = false

  /**
   * The Don stays whoever made it's: it is sized and drawn here, and never disposed. `ratio`: the
   * renderer's pixels to a logical pixel of the stage.
   */
  constructor(
    private readonly don: Don,
    private readonly ratio: () => number,
  ) {
    this.side = this.wantedSide()
    this.resizeRenderer()
    // The Don's canvas is premultiplied and what is drawn on it last is too (the website's
    // renderer composites colour times alpha): it is handed over as it is. Of Pixi's alpha modes that
    // is 'premultiply-alpha-on-upload' (UNPACK_PREMULTIPLY_ALPHA_WEBGL on, under which the browser
    // leaves a premultiplied canvas alone); 'premultiplied-alpha' turns the flag off, and the
    // browser then divides the colour by alpha first, which Pixi would blend as if it had not.
    this.source = new CanvasSource({ resource: don.canvas, resolution: 1, alphaMode: 'premultiply-alpha-on-upload', scaleMode: 'linear' })
    // `dynamic`: the canvas is remade at another size when the page is, and the sprites have to
    // hear of the texture's new size (they only listen to a texture that says it changes).
    this.texture = new Texture({ source: this.source, dynamic: true })
    this.under = this.sprite(home)
    this.over = this.sprite(balloonSpot)
    this.back.addChild(this.under)
    this.front.addChild(this.over)
  }

  private sprite(spot: { x: number; y: number }): Sprite {
    const sprite = new Sprite({ texture: this.texture, anchor: { x: 0.5, y: 1 - feet }, visible: false })
    sprite.position.set(spot.x, spot.y)
    sprite.scale.set(area / this.source.width)
    return sprite
  }

  // ---- what the driver asks ----

  setAnim(motion: DonMotion): void {
    // A Don that does not have the motion (the kusudama's came to the game later) stays in the one
    // it was in.
    if (!this.don.has(motion)) return
    if (loops(motion)) this.loop = motion
    // Before the Don can be drawn it is asked for nothing: it starts in the loop, in `frame`.
    if (this.ready) this.don.setMotion(motion, this.time)
  }

  setTint(tint: DonTint): void {
    // The darkening is a multiply, which a sprite's tint is. The gold is an addition, which it is
    // not: a colour matrix screens the gold over the picture instead (colour × (1 − gold) + gold),
    // which is the game's sum at black and at white and a little brighter between; it also turns
    // the thin dark rim outside the silhouette gold, which the game leaves black.
    let filters: ColorMatrixFilter[] = []
    if (tint === 'fullGauge') {
      if (!this.goldFilter) {
        const [r, g, b] = gold
        this.goldFilter = new ColorMatrixFilter({ resolution: 'inherit', antialias: 'inherit' })
        this.goldFilter.matrix = [1 - r, 0, 0, 0, r, 0, 1 - g, 0, 0, g, 0, 0, 1 - b, 0, b, 0, 0, 0, 1, 0]
      }
      filters = [this.goldFilter]
    }
    for (const sprite of [this.under, this.over]) {
      sprite.tint = tint === 'missStreak' ? missStreakTint : 0xffffff
      sprite.filters = filters
    }
  }

  stand(holdingBalloon: boolean): void {
    this.holding = holdingBalloon
    this.under.visible = this.drawn && !holdingBalloon
    this.over.visible = this.drawn && holdingBalloon
  }

  /** The Don can be drawn (its model has loaded, it is not being dressed again). */
  get loaded(): boolean {
    return this.don.running !== null
  }

  get isBalloonResult(): boolean {
    const motion = this.don.running
    return motion === 'BalloonSuccess' || motion === 'BalloonFailure'
  }

  // ---- once a frame ----

  /** `time` was set somewhere else (a seek): the Don is drawn as it would be had the play been played up to there. */
  jumped(): void {
    this.don.jumped()
  }

  /** The Don's tempo, in beats a minute of chart time. */
  setBpm(bpm: number): void {
    const tempo = Number.isFinite(bpm) ? Math.abs(bpm) : 0
    if (tempo === this.bpm) return
    this.bpm = tempo
    this.don.setBpm(tempo)
  }

  /**
   * Draws the Don as it is at `time` and brings the sprites' picture up to it. Before Pixi renders.
   * `now`: a frame of a video, which is drawn whatever the page's clock says and takes the size it
   * should have at once.
   */
  frame(now = false): void {
    if (this.destroyed) return
    let resized = false
    const side = this.wantedSide()
    if (side === this.side) this.resizeWaited = 0
    else if (now || ++this.resizeWaited >= resizeAfterFrames) {
      this.side = side
      this.resizeWaited = 0
      // empties the canvas; it is drawn again below, before anything reads it
      this.resizeRenderer()
      resized = true
    }
    if (!this.ready) {
      // Its model is still loading, or its maker is dressing it again.
      if (this.don.running === null) return
      // It starts in the loop the play is in now: of what was asked for while it loaded, the last
      // may have been a one-shot with no loop to go back to.
      this.don.setMotion(this.loop, this.time)
      this.don.jumped()
      this.ready = true
    } else if (this.don.running === null) {
      this.ready = false
      return
    }
    const real = performance.now()
    if (!now && !resized && this.drawn && real - this.drawnAt < minFrameMs) return
    // false: nothing is different from the picture the canvas has (a paused play)
    if (!this.don.draw(this.time, this.beat)) return
    this.drawnAt = real
    // update() also takes the canvas's size when that changed
    this.source.update()
    if (this.texture.frame.width !== this.source.width) this.texture.update()
    const scale = area / this.source.width
    this.under.scale.set(scale)
    this.over.scale.set(scale)
    if (!this.drawn) {
      this.drawn = true
      this.stand(this.holding)
    }
  }

  /** The canvas's side in pixels for the size the scene is shown at. */
  private wantedSide(): number {
    // logical pixels a unit on the stage (1 until the containers are on one), times the screen's
    const matrix = (this.holding ? this.front : this.back).worldTransform
    let shown = Math.hypot(matrix.a, matrix.b) * this.ratio()
    if (!Number.isFinite(shown) || shown <= 0) shown = 1
    return Math.min(canvasMax, Math.max(canvasMin, Math.round(area * shown)))
  }

  private resizeRenderer(): void {
    // As the website sizes it: CSS pixels and the pixel ratio, from which the renderer works out
    // how far to supersample (twice the CSS pixels).
    const ratio = this.ratio()
    this.don.resize(this.side / ratio, this.side / ratio, ratio)
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.back.destroy({ children: true })
    this.front.destroy({ children: true })
    this.texture.destroy(true)
    this.goldFilter?.destroy()
  }
}
