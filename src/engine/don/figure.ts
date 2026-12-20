// The Don and its companion as the Pixi scene shows them: the website's three.js renderer
// (OurTaikoNet web/src/kit/don3d) draws both into a canvas of its own that is never put on the
// page, and that canvas is the texture of two sprites, one under the lane and one over it, of
// which one shows at a time (the game's DonView, and the two sorting orders DonLaneDriver moves it
// between).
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
import { loadBase } from '@don3d/assets'
import type { DonCatalog, DonLook, DonRoot } from '@don3d/catalog'
import { baseAnim, DonAnim, DonAnimator, donRestBpm, type DonMotionName } from '@don3d/chara'
import { motionFrameRate } from '@don3d/motions'
import { createDonRenderer, type DonRenderer } from '@don3d/renderer'
import type { DonBody, DonMotion, DonTint } from './driver'

/** DonView.Create's defaults: the side of the area the Don may cover, and how far up it the feet are. */
const area = 640
const feet = 0.2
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
/** Frames a remade canvas is left alone before it is read: the renderer draws it at its own next turn. */
const settleFrames = 3
/** The renderer draws at most this often (its minFrameMs); the canvas is read no more often. */
const minFrameMs = (0.75 * 1000) / motionFrameRate

/**
 * A miss streak: the game's composite keeps 0.65 of the colour (Chara3D.SetTint(black, 0.35)), in
 * linear light; that is about 0.82 of an sRGB value, which is what a sprite's tint multiplies.
 */
const missStreakTint = 0xd1d1d1
/** A full gauge: the game adds Color32(125, 110, 5) inside the silhouette. */
const gold = [125 / 255, 110 / 255, 5 / 255] as const

/** The motions that loop or hold (DonAnimator.setAnim): a one-shot goes back to the last of them. */
const loops = (motion: DonMotionName) =>
  motion === 'Normal' || motion === 'Sabi' || motion === 'BalloonNoBeat' || motion === 'Miss6' || motion.endsWith('Loop')

const isKusudama = (motion: DonMotion): motion is Exclude<DonMotion, DonMotionName> => motion.startsWith('Kusu')

export class DonFigure implements DonBody {
  /** Under the lane, and over it. */
  readonly back = new Container()
  readonly front = new Container()

  private readonly canvas = document.createElement('canvas')
  private readonly renderer: DonRenderer
  private readonly source: CanvasSource
  private readonly texture: Texture
  private readonly under: Sprite
  private readonly over: Sprite
  private goldFilter: ColorMatrixFilter | null = null

  /**
   * The renderer does not say which motion it is playing, and the driver has to know whether a
   * balloon's cheer is over. This is the renderer's own animator class given the same motions at
   * the same times and stepped at the same pace, so it is where the renderer's is to within a
   * frame or two. Made once the motions have loaded.
   */
  private shadow: DonAnimator | null = null
  /** The loop the Don is in, or goes back to. */
  private loop: DonMotionName = 'Normal'
  private bpm = donRestBpm
  /** The look has loaded and the canvas has the Don in it. */
  private ready = false
  private holding = false
  private side = 0
  private resizeWaited = 0
  private settling = 0
  private readAt = -Infinity
  private steppedAt = -Infinity
  private destroyed = false

  /** Throws where there is no WebGL for a second canvas. */
  constructor(
    catalog: DonCatalog,
    root: DonRoot,
    look: DonLook,
    private readonly pixelsPerUnit?: () => number,
  ) {
    this.renderer = createDonRenderer(this.canvas, {
      catalog,
      root,
      frame: { width: area, height: area, pivotX: 0.5, pivotY: feet, drawScale: 1 },
      // The canvas is read as a texture at any later time, not right after the renderer drew it.
      preserveDrawingBuffer: true,
    })
    this.side = this.wantedSide()
    this.resizeRenderer()
    // The renderer's context is premultiplied and what it draws last is too (its composite
    // writes colour times alpha): the canvas is handed over as it is. Of Pixi's alpha modes that
    // is 'premultiply-alpha-on-upload' (UNPACK_PREMULTIPLY_ALPHA_WEBGL on, under which the browser
    // leaves a premultiplied canvas alone); 'premultiplied-alpha' turns the flag off, and the
    // browser then divides the colour by alpha first, which Pixi would blend as if it had not.
    this.source = new CanvasSource({ resource: this.canvas, resolution: 1, alphaMode: 'premultiply-alpha-on-upload', scaleMode: 'linear' })
    // `dynamic`: the canvas is remade at another size when the page is, and the sprites have to
    // hear of the texture's new size (they only listen to a texture that says it changes).
    this.texture = new Texture({ source: this.source, dynamic: true })
    this.under = this.sprite(home)
    this.over = this.sprite(balloonSpot)
    this.back.addChild(this.under)
    this.front.addChild(this.over)

    void this.renderer
      .setLook(look)
      .then(() => {
        const error = this.renderer.state.error
        if (error) throw error
        // the renderer's own copy: fetched and parsed once (don3d/assets.ts keeps it)
        return loadBase(catalog, root)
      })
      .then((base) => {
        if (this.destroyed) return
        const now = performance.now()
        this.shadow = new DonAnimator(base.motions, base.faceTimelines, base.faceCount, now)
        this.shadow.bpm = this.bpm
        // Both start the loop the play is in now: what was asked for while loading reached neither whole.
        this.renderer.setMotion(this.loop)
        this.shadow.setAnim(DonAnim[this.loop], now)
        this.ready = true
        this.settling = settleFrames
      })
      .catch((error: unknown) => {
        if (!this.destroyed) console.warn('The 3D Don could not be loaded; the play goes on without it.', error)
      })
  }

  private sprite(spot: { x: number; y: number }): Sprite {
    const sprite = new Sprite({ texture: this.texture, anchor: { x: 0.5, y: 1 - feet }, visible: false })
    sprite.position.set(spot.x, spot.y)
    sprite.scale.set(area / this.source.width)
    return sprite
  }

  // ---- what the driver asks ----

  setAnim(motion: DonMotion): void {
    // The website's renderer knows the game's first 26 motions; the kusudama's came later. During
    // a kusudama the Don stays in the motion it was in.
    if (isKusudama(motion)) return
    if (loops(motion)) this.loop = motion
    this.renderer.setMotion(motion)
    this.shadow?.setAnim(DonAnim[motion], performance.now())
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
    this.under.visible = this.ready && !holdingBalloon
    this.over.visible = this.ready && holdingBalloon
  }

  get isBalloonResult(): boolean {
    if (!this.shadow) return false
    const motion = baseAnim(this.shadow.animIndex)
    return motion === DonAnim.BalloonSuccess || motion === DonAnim.BalloonFailure
  }

  // ---- once a frame ----

  /**
   * The Don's tempo; 0 holds it where it is (a paused play). The renderer's `freeze` is not used
   * for that: it takes a point of the loop to jump to, and the frame the Don is at is not known.
   * A tempo of 0 stops the motion and an animated companion at their frame, and they go on from
   * it; a two-frame companion keeps bobbing, as it does in the game whatever the tempo.
   */
  setBpm(bpm: number): void {
    const tempo = Number.isFinite(bpm) ? Math.abs(bpm) : 0
    if (tempo === this.bpm) return
    this.bpm = tempo
    this.renderer.setBpm(tempo)
    if (this.shadow) this.shadow.bpm = tempo
  }

  /** Brings the sprites' picture up to what the renderer last drew. Before Pixi renders. */
  frame(): void {
    if (this.destroyed) return
    const now = performance.now()
    if (this.shadow && now - this.steppedAt >= minFrameMs) {
      this.steppedAt = now
      this.shadow.update(now, now)
    }
    const side = this.wantedSide()
    if (side === this.side) this.resizeWaited = 0
    else if (++this.resizeWaited >= resizeAfterFrames) {
      // The canvas is emptied as it is resized; the texture keeps the old picture until the
      // renderer has drawn the new one.
      this.side = side
      this.resizeWaited = 0
      this.resizeRenderer()
      this.settling = settleFrames
    }
    if (!this.ready) return
    if (this.settling > 0) {
      this.settling -= 1
      return
    }
    if (now - this.readAt < minFrameMs) return
    this.readAt = now
    // update() also takes the canvas's size when that changed
    this.source.update()
    if (this.texture.frame.width !== this.source.width) this.texture.update()
    const scale = area / this.source.width
    this.under.scale.set(scale)
    this.over.scale.set(scale)
  }

  /** The canvas's side in pixels for the size the scene is shown at. */
  private wantedSide(): number {
    let shown = this.pixelsPerUnit?.()
    if (shown === undefined) {
      // logical pixels a unit on the stage (1 until the containers are on one), times the screen's
      const matrix = (this.holding ? this.front : this.back).worldTransform
      shown = Math.hypot(matrix.a, matrix.b) * (window.devicePixelRatio || 1)
    }
    if (!Number.isFinite(shown) || shown <= 0) shown = 1
    return Math.min(canvasMax, Math.max(canvasMin, Math.round(area * shown)))
  }

  private resizeRenderer(): void {
    // As the website sizes it: CSS pixels and the pixel ratio, from which the renderer works out
    // how far to supersample (twice the CSS pixels).
    const ratio = window.devicePixelRatio || 1
    this.renderer.resize(this.side / ratio, this.side / ratio, ratio)
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.renderer.dispose()
    this.back.destroy({ children: true })
    this.front.destroy({ children: true })
    this.texture.destroy(true)
    this.goldFilter?.destroy()
  }
}
