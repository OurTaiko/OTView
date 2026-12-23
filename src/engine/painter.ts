// Drawing by listing: each frame lists what is on screen, back to front, in the
// game's 1920×1080 layout. The sprites behind that are kept from frame to frame; the n-th thing
// listed is the n-th sprite, so nothing is made or thrown away while playing.

import { Container, Rectangle, Sprite, Texture } from 'pixi.js'

export type Rect = { x: number; y: number; w: number; h: number }

export class Painter {
  readonly view = new Container()
  private readonly pool: Sprite[] = []
  private used = 0

  begin(): void {
    this.used = 0
  }

  /** Hides what the last frame listed and this one did not. */
  end(): void {
    for (let i = this.used; i < this.pool.length && this.pool[i].visible; i++) this.pool[i].visible = false
  }

  /** The next sprite, as a plain one: what the last frame made of it is undone. */
  private next(texture: Texture, alpha: number, tint: number, add: boolean): Sprite {
    let sprite = this.pool[this.used]
    if (!sprite) {
      sprite = new Sprite(texture)
      this.pool.push(sprite)
      this.view.addChild(sprite)
    }
    this.used += 1
    if (sprite.texture !== texture) sprite.texture = texture
    sprite.anchor.set(0)
    sprite.rotation = 0
    sprite.alpha = Math.min(alpha, 1)
    sprite.tint = tint
    sprite.blendMode = add ? 'add' : 'normal'
    sprite.visible = true
    return sprite
  }

  /**
   * A texture over a rectangle from (x, y); a negative width mirrors it in its place, and a
   * negative height turns it upside down there.
   * `add`: its light is added to what is under it (the game's UI Additive material).
   */
  put(texture: Texture, x: number, y: number, w: number, h: number, alpha = 1, tint = 0xffffff, add = false): void {
    if (alpha <= 0 || w === 0 || h === 0) return
    const sprite = this.next(texture, alpha, tint, add)
    sprite.scale.set(w / texture.width, h / texture.height)
    sprite.position.set(w < 0 ? x - w : x, h < 0 ? y - h : y)
  }

  /**
   * A texture `w` by `h` about its middle at (cx, cy), turned clockwise by `degrees`; a negative
   * width mirrors it first.
   */
  turned(texture: Texture, cx: number, cy: number, w: number, h: number, degrees: number, alpha = 1, add = false): void {
    if (alpha <= 0 || w === 0 || h === 0) return
    const sprite = this.next(texture, alpha, 0xffffff, add)
    sprite.anchor.set(0.5)
    sprite.scale.set(w / texture.width, h / texture.height)
    sprite.position.set(cx, cy)
    sprite.rotation = (degrees * Math.PI) / 180
  }

  /** A texture at its own size. */
  at(texture: Texture, x: number, y: number, alpha = 1, tint = 0xffffff): void {
    this.put(texture, x, y, texture.width, texture.height, alpha, tint)
  }

  fill(x: number, y: number, w: number, h: number, color: number, alpha = 1): void {
    this.put(Texture.WHITE, x, y, w, h, alpha, color)
  }
}

/** Parts of a picture, made once each. */
export class Sheet {
  private readonly parts = new Map<string, Texture>()

  constructor(
    readonly texture: Texture,
    /** The named sprites cut from it (a Unity sprite sheet), in its own pixels from the top left. */
    readonly sprites: ReadonlyMap<string, Rect> = new Map(),
  ) {}

  get width(): number {
    return this.texture.width
  }

  get height(): number {
    return this.texture.height
  }

  part(x: number, y: number, w: number, h: number): Texture {
    const key = `${x},${y},${w},${h}`
    let part = this.parts.get(key)
    if (!part) {
      part = new Texture({ source: this.texture.source, frame: new Rectangle(x, y, w, h) })
      this.parts.set(key, part)
    }
    return part
  }

  /** A named sprite, or null if the sheet has none of that name. */
  sprite(name: string): Texture | null {
    const rect = this.sprites.get(name)
    return rect ? this.part(rect.x, rect.y, rect.w, rect.h) : null
  }

  /**
   * A named sprite that is the same all the way across, to be stretched: only its inner columns,
   * as the outer ones would blend with the sprites beside it in the sheet.
   */
  strip(name: string): Texture | null {
    const rect = this.sprites.get(name)
    return rect ? this.part(rect.x + 3, rect.y, rect.w - 6, rect.h) : null
  }

  has(name: string): boolean {
    return this.sprites.has(name)
  }

  /** One of the `count` equal cells of a sheet laid out `columns` to a row. */
  cell(index: number, columns: number, count: number): Texture {
    const rows = Math.ceil(count / columns)
    const w = this.width / columns
    const h = this.height / rows
    return this.part((index % columns) * w, Math.floor(index / columns) * h, w, h)
  }
}

/** A whole number in the digits of a sheet of ten: digit `i` of `n` has its left edge at `left(i, n)`. */
export function number(
  painter: Painter,
  digits: Sheet,
  value: number,
  left: (i: number, n: number) => number,
  top: number,
  w: number,
  h: number,
  alpha = 1,
  tint = 0xffffff,
): void {
  const text = String(Math.max(Math.trunc(value), 0))
  for (let i = 0; i < text.length; i++) {
    painter.put(digits.cell(text.charCodeAt(i) - 48, 10, 10), left(i, text.length), top, w, h, alpha, tint)
  }
}

/** 0 to 1 over 0 to 1, slow at both ends: a curve between two keys with flat tangents. */
export function smooth(t: number): number {
  const s = Math.min(Math.max(t, 0), 1)
  return s * s * (3 - 2 * s)
}

/** A curve of straight pieces through (seconds, value); flat before the first and after the last. */
export function curve(points: readonly (readonly [number, number])[], at: number): number {
  let next = 0
  while (next < points.length && points[next][0] <= at) next += 1
  if (next === 0) return points[0][1]
  const [from, a] = points[next - 1]
  if (next === points.length) return a
  const [to, b] = points[next]
  return a + ((b - a) * (at - from)) / (to - from)
}
