// The player's nameplate on the lane, as the Don is: the page draws it into a canvas of its own
// that is never put on the page, and that canvas is the texture of a sprite in the scene, over
// the lane and under the Don while it holds a balloon (the game's lane foreground, sorting order
// 50). It is in the picture, so it is in a video made of the picture.
//
// The plate has no clock of its own either: what moves on it (a title's effect) is drawn at the
// time the player gives, which stands still while the play does.

import { CanvasSource, Container, Sprite, Texture } from 'pixi.js'
import { LANE_TOP, type SeatLayout, layouts } from './layout'
import type { Seat } from './seat'

/** Where a nameplate is laid, in the picture's 1920x1080. */
export type NameplateFrame = { readonly x: number; readonly y: number; readonly width: 408; readonly height: 96 }

const frameOf = ({ down, plate: [x, y] }: SeatLayout): NameplateFrame => ({ x, y: LANE_TOP + down + y, width: 408, height: 96 })

/**
 * Where each seat's lane has its player's nameplate: the game's (its NoteLane prefab puts the
 * 408x96 plate at -44, -161 of 1P's lane, over the drum's left side; the plate's art starts 42 in,
 * at the picture's edge).
 */
export const nameplateFrames: Readonly<Record<Seat, NameplateFrame>> = { 1: frameOf(layouts[1]), 2: frameOf(layouts[2]) }

/** Where 1P's is: the one of a play of one. */
export const nameplateFrame: NameplateFrame = nameplateFrames[1]

/**
 * A nameplate drawn by someone else, handed to the player to lay on its lane. The player has no
 * nameplate of its own: the page that shows the player draws one (the website draws the game's
 * plate) into `canvas`, and the player says when and how large.
 *
 * Its units are those of the game's 408x96 plate canvas (nameplateFrame). `bounds` is the part of
 * that the canvas shows, which may reach out of the plate (an icon, a burst of sparkles above it).
 * The player sizes the canvas (`resize`) and reads it as a texture after `draw`, so the canvas must
 * keep its picture (a 2D canvas does), with straight alpha as a 2D canvas has it. It is not put on
 * the page. The plate stays its maker's: the player never disposes it.
 */
export interface Nameplate {
  readonly canvas: HTMLCanvasElement | OffscreenCanvas
  /** [x0, y0, x1, y1] of the 408x96 plate that the canvas shows. */
  readonly bounds: readonly [number, number, number, number]
  /** Whether it can be drawn as it is meant to look (its pictures and its fonts are there). */
  readonly ready: boolean
  /** The canvas's size in pixels. */
  resize(width: number, height: number): void
  /**
   * Draws it as it is `at` seconds of chart time into the play (0 where the play begins; it stands
   * still while the play is paused and goes back when the play is sought back). True if the
   * canvas changed.
   */
  draw(at: number): boolean
}

/** Frames the scene has to be shown at another size before the canvas is remade. */
const resizeAfterFrames = 12
/** The canvas's longer side in pixels, whatever the screen. */
const sideMin = 64
const sideMax = 2048

export class PlateFigure {
  readonly view = new Container()
  private readonly source: CanvasSource
  private readonly texture: Texture
  private readonly sprite: Sprite
  private size: [number, number] = [0, 0]
  private resizeWaited = 0
  private drawn = false

  /** `ratio`: the renderer's pixels to a logical pixel of the stage. */
  constructor(
    private readonly plate: Nameplate,
    { x, y }: NameplateFrame,
    private readonly ratio: () => number,
  ) {
    this.size = this.wantedSize()
    plate.resize(...this.size)
    this.source = new CanvasSource({ resource: plate.canvas, resolution: 1, scaleMode: 'linear' })
    this.texture = new Texture({ source: this.source, dynamic: true })
    this.sprite = new Sprite({ texture: this.texture, visible: false })
    const [x0, y0, x1, y1] = plate.bounds
    this.sprite.position.set(x + x0, y + y0)
    this.place(x1 - x0, y1 - y0)
    this.view.addChild(this.sprite)
  }

  get ready(): boolean {
    return this.plate.ready
  }

  /**
   * Once a frame, before Pixi renders: the plate as at `at` (seconds into the play). `now`: a
   * frame of a video, which takes the size it should have at once.
   */
  frame(at: number, now = false): void {
    let resized = false
    const wanted = this.wantedSize()
    if (wanted[0] === this.size[0] && wanted[1] === this.size[1]) this.resizeWaited = 0
    else if (now || ++this.resizeWaited >= resizeAfterFrames) {
      this.size = wanted
      this.resizeWaited = 0
      this.plate.resize(...wanted)
      resized = true
    }
    if (!this.plate.draw(at) && !resized) return
    this.source.update()
    if (this.texture.frame.width !== this.source.width) this.texture.update()
    const [x0, y0, x1, y1] = this.plate.bounds
    this.place(x1 - x0, y1 - y0)
    if (!this.drawn) {
      this.drawn = true
      this.sprite.visible = true
    }
  }

  private place(width: number, height: number): void {
    this.sprite.scale.set(width / Math.max(this.source.width, 1), height / Math.max(this.source.height, 1))
  }

  /** The canvas's size in pixels for the size the scene is shown at. */
  private wantedSize(): [number, number] {
    const matrix = this.view.worldTransform
    let shown = Math.hypot(matrix.a, matrix.b) * this.ratio()
    if (!Number.isFinite(shown) || shown <= 0) shown = 1
    const [x0, y0, x1, y1] = this.plate.bounds
    const width = x1 - x0
    const height = y1 - y0
    const long = Math.min(sideMax, Math.max(sideMin, Math.round(Math.max(width, height) * shown)))
    const scale = long / Math.max(width, height)
    return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))]
  }

  destroy(): void {
    this.view.destroy({ children: true })
    this.texture.destroy(true)
  }
}
