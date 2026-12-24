// The virtual hands: a recorded play acted out by a person at a drum, in 3D, or a play of two by
// two of them, each at their seat's. The player does not
// make the picture: whoever shows the player hands it something that can (`Hands`; the package
// has one, `otview/hands`, which brings three.js), and it is laid over the lane in a corner or
// fills the picture, with the lane on the cabinet's own screen. Like the Don and the nameplate it
// is a canvas that is never put on the page, so it is in a video made of the picture too.
//
// It has no clock: it is drawn at the time the player gives. What the arms do is known from the
// whole list of presses, so they are raised before a hit and a seek lands in the middle of a stroke.

import { CanvasSource, Container, Graphics, Sprite, Texture } from 'pixi.js'
import type { RemoteFile } from './downloads'
import { DESIGN_H, DESIGN_W } from './lane'
import type { Seat } from './seat'

/** A recorded press: when, in chart seconds, and the game's key: 0 left ka, 1 left don, 2 right don, 3 right ka. */
export type HandPress = { time: number; key: number }

/** Who strikes, by the address of their model, null being the maker's own: one person, or the 1P seat's and the 2P seat's. */
export type People = RemoteFile | null | readonly [RemoteFile | null, RemoteFile | null]

/** Where the camera stands. */
export const handsViews = [
  'player', 'shoulder', 'side', 'cabinet', 'front', 'wide', 'high', 'right', 'closeup',
  'play', 'face', 'faceClose', 'faceSlightLeft', 'faceSlightRight', 'faceLow', 'faceHigh', 'faceWide',
  'handsFront', 'handsLeft', 'handsRight', 'handsHigh', 'handsLow',
] as const
export type HandsView = (typeof handsViews)[number]

/** Not shown, in the picture's corner, or the whole picture. */
export type HandsMode = 'off' | 'corner' | 'full'

/**
 * How the camera is moved from where it is, by its own directions: metres forward and to the right,
 * and straight up whichever way it looks, radians to the left (`yaw`) and up (`pitch`), and degrees more of the view (`zoom`).
 */
export type CameraMove = { forward?: number; right?: number; up?: number; yaw?: number; pitch?: number; zoom?: number }

export interface Hands {
  /** What was drawn; it must keep its picture until it is read as a texture. */
  readonly canvas: HTMLCanvasElement
  /**
   * The play to act out: every press of it, in the order recorded, and of the 2P seat's (`second`).
   * Without a second nobody is at the right drum, nor where these hands were made for one person.
   */
  play(presses: readonly HandPress[], second?: readonly HandPress[] | null): void
  /**
   * `close`: near the drum, for a small picture beside the lane; else with the cabinet's screen in sight where that can be.
   * `seat`: whom the view is of, but for the cabinet's, which has everyone in it; the 1P seat's where nobody is at the 2P seat's.
   */
  setView(view: HandsView, close: boolean, seat?: Seat): void
  /** Moves the camera from where it is; `setView` puts it back. Left out where the camera only has its views. */
  moveCamera?(by: CameraMove): void
  /** Turns the camera the way its view looks again, and as wide, from where it stands. */
  aimCamera?(): void
  /** Whether the cabinet's screen is in sight, and `draw` should be given the lane's picture for it. */
  readonly showsScreen: boolean
  resize(width: number, height: number): void
  /** Draws the play as it is at a chart time; `screen` is the picture for the cabinet's screen, if there is one. */
  draw(time: number, screen: HTMLCanvasElement | null): void
  dispose(): void
}

/** The corner's place in the picture's 1920×1080: under the lane, clear of the page's controls. */
const CORNER = { x: 1256, y: 640, width: 640, height: 360, round: 18 } as const
/** Under two lanes there is only the strip below the lower one's gauge. */
const SMALL_CORNER = { x: 1576, y: 886, width: 320, height: 180, round: 12 } as const
/** The canvas in pixels at most, whatever the screen: the 3D is the dearest part of a frame. */
const MAX_WIDTH = 1920

export class HandsFigure {
  readonly view = new Container()
  private readonly source: CanvasSource
  private readonly texture: Texture
  private readonly sprite: Sprite
  private readonly frameLine = new Graphics()
  private readonly cut = new Graphics()
  private mode: HandsMode = 'off'
  private seen: HandsView = 'player'
  private seat: Seat = 1
  private corner: typeof CORNER | typeof SMALL_CORNER = CORNER
  private size: [number, number] = [0, 0]

  constructor(readonly hands: Hands) {
    this.source = new CanvasSource({ resource: hands.canvas, resolution: 1, scaleMode: 'linear' })
    this.texture = new Texture({ source: this.source, dynamic: true })
    this.sprite = new Sprite({ texture: this.texture })
    this.cutCorner()
    this.view.addChild(this.sprite, this.cut, this.frameLine)
    this.setMode('off')
  }

  private cutCorner(): void {
    const { x, y, width, height, round } = this.corner
    this.cut.clear().roundRect(x, y, width, height, round).fill(0xffffff)
    this.frameLine.clear().roundRect(x, y, width, height, round).stroke({ width: 4, color: 0xffffff, alpha: 0.85 })
  }

  /** The play to act out (Hands' `play`); with a second the corner makes room for the lower lane. */
  play(presses: readonly HandPress[], second: readonly HandPress[] | null = null): void {
    this.hands.play(presses, second)
    const corner = second ? SMALL_CORNER : CORNER
    if (corner === this.corner) return
    this.corner = corner
    this.cutCorner()
  }

  /** `seat`: whom the view is of (Hands' `setView`). */
  setMode(mode: HandsMode, view: HandsView = 'player', seat: Seat = 1): void {
    // A camera that was moved stays where it is until it is to stand elsewhere.
    const moves = mode !== this.mode || view !== this.seen || seat !== this.seat
    this.mode = mode
    this.seen = view
    this.seat = seat
    if (moves) this.resetCamera()
    this.view.visible = mode !== 'off'
    const corner = mode === 'corner'
    this.sprite.mask = corner ? this.cut : null
    this.cut.visible = this.frameLine.visible = corner
  }

  /** The camera goes back to its view's own place. */
  resetCamera(): void {
    this.hands.setView(this.seen, this.mode === 'corner', this.seat)
  }

  /** Whether nothing of the lane's own picture is seen. */
  get fills(): boolean {
    return this.mode === 'full'
  }

  /** `scale`: the renderer's pixels to one of the picture's 1920. */
  draw(time: number, scale: number, screen: HTMLCanvasElement | null): void {
    const box = this.mode === 'full' ? { x: 0, y: 0, width: DESIGN_W, height: DESIGN_H } : this.corner
    const width = Math.max(16, Math.min(MAX_WIDTH, Math.round(box.width * scale)))
    const height = Math.round((width * box.height) / box.width)
    if (width !== this.size[0] || height !== this.size[1]) {
      this.size = [width, height]
      this.hands.resize(width, height)
    }
    this.hands.draw(time, screen)
    this.source.update()
    if (this.texture.frame.width !== this.source.width || this.texture.frame.height !== this.source.height) this.texture.update()
    this.sprite.position.set(box.x, box.y)
    this.sprite.scale.set(box.width / Math.max(this.source.width, 1), box.height / Math.max(this.source.height, 1))
  }

  /** The one who made the player's hands made them for it: they go with it. */
  destroy(): void {
    this.view.destroy({ children: true })
    this.texture.destroy(true)
    this.hands.dispose()
  }
}
