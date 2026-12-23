// What the game shows of a play's standing and its end: the score rank's badge (PlayScoreRankView)
// and the ending over the lane (EndingView), both played from the game's clips (clip.ts). The
// player asks for them as a chart is opened (only the ending of the play's crown), and they are
// drawn once they are there.

import { Container, Sprite, Texture } from 'pixi.js'
import { clipFrame, sample, type Clip, type ClipLayer } from './clip'
import type { Result } from './core'
import { DESIGN_W, LANE_HEIGHT, LANE_TOP, type SeatLayout } from './layout'
import type { Skin } from './skin'
import { endingSounds, rankIcons, type ClipName } from './skin-files'

/** 白粋, 銅粋, 銀粋, 金雅, 桃雅, 紫雅: these percent of the kiwami line, without rounding (ScoreRankUtil). */
const RANK_PERCENTS = [50, 60, 70, 80, 90, 95]

/** A score's rank against the chart's kiwami line: 0 none, 1 白粋 … 6 紫雅, 7 極. */
export function scoreRank(score: number, kiwami: number): number {
  if (!(kiwami > 0)) return 0
  if (score >= kiwami) return 7
  for (let i = RANK_PERCENTS.length - 1; i >= 0; i--) if (score * 100 >= kiwami * RANK_PERCENTS[i]) return i + 1
  return 0
}

export type Crown = 'fail' | 'clear' | 'fullCombo' | 'donderful'

/** PlayResult.ResultCrown: a cleared gauge; with no 不可 and no mine a full combo; with no 可 as well, donderful. */
export function crownOf(result: Pick<Result, 'clear' | 'bad' | 'mines' | 'ok'>): Crown {
  if (!result.clear) return 'fail'
  if (result.bad > 0 || result.mines > 0) return 'clear'
  return result.ok === 0 ? 'donderful' : 'fullCombo'
}

const endingClip: Record<Crown, ClipName> = {
  fail: 'EndingFail',
  clear: 'EndingClear',
  fullCombo: 'EndingFullCombo',
  donderful: 'EndingDonderful',
}

/**
 * How long each ending is, in seconds: known before its clip is fetched, as the play's length
 * depends on it (tests/skin-files.test.ts holds these to the baked clips).
 */
export const ENDING_SECONDS: Record<Crown, number> = { fail: 3, clear: 3, fullCombo: 325 / 60, donderful: 325 / 60 }

/** The ending's sound, and the voice of a full combo or better (EndingView). */
export function endingHeard(crown: Crown): { sound: string; voice: string | null } {
  return {
    sound: endingSounds[crown],
    voice: crown === 'donderful' ? endingSounds.donderfulVoice : crown === 'fullCombo' ? endingSounds.fullComboVoice : null,
  }
}

/**
 * A clip's layers as sprites about a point of the picture (the clip's root), the first layer
 * at the bottom. `fit`: a layer without its own size is drawn in a box this big, its picture
 * keeping its shape (an Image with preserveAspect).
 */
class ClipFigure {
  readonly view = new Container()
  private readonly sprites: Sprite[]
  private readonly textures = new Map<string, Texture>()

  constructor(
    private readonly clip: Clip,
    private readonly x: number,
    private readonly y: number,
    private readonly fit?: number,
  ) {
    this.sprites = clip.layers.map(() => this.view.addChild(new Sprite()))
    for (const sprite of this.sprites) sprite.visible = false
  }

  set(name: string, texture: Texture): void {
    this.textures.set(name, texture)
  }

  /** The clip's frame `seconds` in; `picture` stands in for a layer's own (the rank's icon). */
  show(seconds: number, picture?: string): void {
    const f = clipFrame(this.clip, seconds)
    this.clip.layers.forEach((layer, i) => this.place(this.sprites[i], layer, f, picture))
  }

  private place(sprite: Sprite, layer: ClipLayer, f: number, picture?: string): void {
    const name = picture ?? sample(layer.sprite, f, null)
    const texture = name ? this.textures.get(name) : undefined
    const alpha = sample(layer.a, f, 1)
    sprite.visible = texture !== undefined && sample(layer.on, f, 1) > 0 && alpha > 0
    if (!texture || !sprite.visible) return
    let [w, h] = [sample(layer.w, f, texture.width), sample(layer.h, f, texture.height)]
    if (this.fit !== undefined && !layer.w) {
      const k = Math.min(this.fit / texture.width, this.fit / texture.height)
      ;[w, h] = [texture.width * k, texture.height * k]
    }
    sprite.texture = texture
    // Unity's y and rotation go up and anticlockwise; the picture's go down and clockwise.
    sprite.anchor.set(sample(layer.px, f, 0.5), 1 - sample(layer.py, f, 0.5))
    sprite.scale.set((sample(layer.sx, f, 1) * w) / texture.width, (sample(layer.sy, f, 1) * h) / texture.height)
    sprite.position.set(this.x + sample(layer.x, f, 0), this.y - sample(layer.y, f, 0))
    sprite.rotation = (-sample(layer.r, f, 0) * Math.PI) / 180
    sprite.alpha = alpha
    sprite.blendMode = sample(layer.add, f, 0) > 0 ? 'add' : 'normal'
  }

  destroy(): void {
    this.view.destroy({ children: true })
  }
}

/** Where the badge's clip is about across the lane (the layout says how high). */
const RANK_X = 152
/** The icon's box (the HUD's ScoreRank, 208 square, keeping the icon's shape). */
const RANK_BOX = 208

/**
 * The score rank's badge over the Don (PlayScoreRankView): when the score reaches another rank its
 * icon rises in, stands, and fades away, on the play's own clock (real seconds). A play that is
 * set somewhere (a seek) is at its rank with nothing shown.
 */
export class RankBadge {
  readonly view = new Container()
  private figure: ClipFigure | null = null
  private rank = 0
  private since = Number.NEGATIVE_INFINITY
  private asked: Promise<void> | null = null

  constructor(
    private readonly skin: Skin,
    private readonly layout: SeatLayout,
    private kiwami: number,
  ) {}

  /** Fetches the clip and the icons, once. */
  want(): Promise<void> {
    this.asked ??= (async () => {
      const [clip, ...icons] = await Promise.all([this.skin.clip('PlayScoreRank'), ...rankIcons.map((name) => this.skin.picture(name))])
      if (this.view.destroyed) return
      const figure = new ClipFigure(clip, RANK_X, LANE_TOP + this.layout.down + this.layout.rank, RANK_BOX)
      rankIcons.forEach((name, i) => figure.set(name, icons[i]))
      this.figure = figure
      this.view.addChild(figure.view)
    })().catch(() => undefined)
    return this.asked
  }

  get ready(): boolean {
    return this.figure !== null
  }

  /** The play is set at a score: its rank, not shown. */
  reset(score: number): void {
    this.rank = scoreRank(score, this.kiwami)
    this.since = Number.NEGATIVE_INFINITY
  }

  /** The chart was replaced under the play: its score's rank against another line, a badge that is up left as it is. */
  rebase(kiwami: number, score: number): void {
    this.kiwami = kiwami
    const rank = scoreRank(score, kiwami)
    if (rank !== this.rank) this.reset(score)
  }

  /** The score as the play goes on: another rank is shown from `now`. */
  follow(score: number, now: number): void {
    const rank = scoreRank(score, this.kiwami)
    if (rank === this.rank) return
    this.rank = rank
    this.since = now
    if (rank > 0) void this.want()
  }

  draw(now: number): void {
    const figure = this.figure
    this.view.visible = figure !== null && this.rank > 0 && Number.isFinite(this.since)
    if (!figure || !this.view.visible) return
    figure.show(Math.max(now - this.since, 0), rankIcons[this.rank - 1])
  }

  destroy(): void {
    this.view.destroy({ children: true })
  }
}

/** Where the ending's clip is about: the middle of the lane's notes (the game's Ending, at 0.63, 0.585 of the lane). */
const ENDING_X = 0.6296875 * DESIGN_W
const ENDING_Y = LANE_TOP + LANE_HEIGHT * (1 - 0.58522725)

/** The ending of a seat's crown over its lane (EndingView), from the play's end. */
export class Ending {
  readonly view = new Container()
  private figure: ClipFigure | null = null
  private asked: Promise<void> | null = null

  constructor(
    private readonly skin: Skin,
    private readonly layout: SeatLayout,
    readonly crown: Crown,
  ) {
    this.view.visible = false
  }

  /** Fetches its clip and the pictures it shows, once. */
  want(): Promise<void> {
    this.asked ??= (async () => {
      const clip = await this.skin.clip(endingClip[this.crown])
      const names = [...new Set(clip.layers.flatMap((layer) => (layer.sprite ?? []).map(([, name]) => name)))].filter((name): name is string => name !== null)
      const textures = await Promise.all(names.map((name) => this.skin.picture(name)))
      if (this.view.destroyed) return
      const figure = new ClipFigure(clip, ENDING_X, ENDING_Y + this.layout.down)
      names.forEach((name, i) => figure.set(name, textures[i]))
      this.figure = figure
      this.view.addChild(figure.view)
    })().catch(() => undefined)
    return this.asked
  }

  get ready(): boolean {
    return this.figure !== null
  }

  get seconds(): number {
    return ENDING_SECONDS[this.crown]
  }

  /** `seconds` since the play's end (real seconds); before it, nothing. */
  draw(seconds: number): void {
    this.view.visible = this.figure !== null && seconds >= 0
    if (this.figure && this.view.visible) this.figure.show(seconds)
  }

  destroy(): void {
    this.view.destroy({ children: true })
  }
}
