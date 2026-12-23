// The skin's pictures and sounds, fetched from where the page is told they are (`assets`): the
// part of the game's skin the player draws, kept in this repository's `skin` folder (skin-files.ts
// lists it). Sprite rectangles come from the Unity `.meta` beside each sheet.

import { ImageSource, Texture } from 'pixi.js'
import type { Clip } from './clip'
import { type Download, jsonOf } from './downloads'
import { Sheet, type Rect } from './painter'
import { pictures, sheets, type ClipName } from './skin-files'

export { comboVoice, endingSounds, sounds } from './skin-files'

/**
 * The sprites of a Unity texture `.meta`: each sprite's `name:` and the x, y, width and height
 * of its `rect:`, which counts y from the bottom.
 */
export function spritesOf(meta: string, pictureHeight: number): Map<string, Rect> {
  const found = new Map<string, Rect>()
  let name: string | null = null
  let rect: Partial<Rect> = {}
  for (const raw of meta.split('\n')) {
    const line = raw.trim()
    if (line.startsWith('name: ')) {
      name = line.slice(6)
      rect = {}
      continue
    }
    if (name === null) continue
    const field = (key: string) => (line.startsWith(key) ? Number.parseFloat(line.slice(key.length)) : Number.NaN)
    const [x, y, w, h] = [field('x: '), field('y: '), field('width: '), field('height: ')]
    if (!Number.isNaN(x)) rect.x = x
    else if (!Number.isNaN(y)) rect.y = y
    else if (!Number.isNaN(w)) rect.w = w
    else if (!Number.isNaN(h) && rect.x !== undefined && rect.y !== undefined && rect.w !== undefined) {
      found.set(name, { x: rect.x, y: pictureHeight - rect.y - h, w: rect.w, h })
      name = null
    }
  }
  return found
}

export class Skin {
  /** Settled once every picture the lane draws is there: the first frame is drawn then. */
  readonly ready: Promise<void>
  private readonly base: string
  private readonly sheets = new Map<string, Sheet>()
  private readonly clips = new Map<string, Promise<Clip>>()
  private readonly textures = new Map<string, Promise<Texture>>()
  private readonly wanted = new Map<string, Promise<void>>()
  private destroyed = false

  /** Begins fetching what the lane draws. */
  constructor(
    assets: string,
    private readonly download: Download,
  ) {
    this.base = `${assets}skin/`
    this.ready = Promise.all(pictures.map((name) => this.fetch(name))).then(() => undefined)
    // Whoever waits for it is told; it may be nobody yet.
    this.ready.catch(() => undefined)
  }

  private async fetch(name: string): Promise<void> {
    const [texture, meta] = await Promise.all([
      this.picture(name),
      sheets.has(name) ? this.download(`${this.base}Graphics/game/${name}.meta`).then((bytes) => new TextDecoder().decode(bytes)) : '',
    ])
    this.sheets.set(name, new Sheet(texture, meta ? spritesOf(meta, texture.height) : undefined))
  }

  /** Begins to fetch pictures only some charts need (the kusudama's ball, GOGO's fireworks); each is drawn once it is there. */
  want(names: readonly string[]): void {
    for (const name of names) kept(this.wanted, name, () => this.fetch(name)).catch(() => undefined)
  }

  /** Fetches pictures that nothing can be drawn without: rejects if one cannot be had. */
  async need(names: readonly string[]): Promise<void> {
    await Promise.all(names.map((name) => kept(this.wanted, name, () => this.fetch(name))))
  }

  /** Settled once what is wanted has come, or cannot be had. */
  async wantedCame(): Promise<void> {
    await Promise.allSettled(this.wanted.values())
  }

  /** A picture of the list above. */
  get(name: string): Sheet {
    const sheet = this.sheets.get(name)
    if (!sheet) throw new Error(`the skin has no ${name}`)
    return sheet
  }

  /** A picture that may not have arrived (want). */
  find(name: string): Sheet | null {
    return this.sheets.get(name) ?? null
  }

  /** One of the game's clips, as sync-skin baked it (fetched once). */
  clip(name: ClipName): Promise<Clip> {
    return kept(this.clips, name, () => jsonOf(this.download, `${this.base}Clips/${name}.json`) as Promise<Clip>)
  }

  /** A picture under Graphics/game, fetched once: one of the list, a clip's, the rank's. */
  picture(name: string): Promise<Texture> {
    return kept(this.textures, name, async () => {
      const bitmap = await createImageBitmap(new Blob([await this.download(`${this.base}Graphics/game/${name}`)]))
      const texture = new Texture({ source: new ImageSource({ resource: bitmap, alphaMode: 'premultiply-alpha-on-upload', label: name }) })
      if (this.destroyed) this.release(texture)
      return texture
    })
  }

  /** One of its sounds, as the file is. */
  sound(name: string): Promise<Uint8Array<ArrayBuffer>> {
    return this.download(`${this.base}Sounds/${name}`)
  }

  private release(texture: Texture): void {
    const bitmap = texture.source.resource as ImageBitmap
    texture.destroy(true)
    bitmap.close()
  }

  /** Lets go of every picture; nothing drawn with them may be drawn any more. */
  destroy(): void {
    this.destroyed = true
    for (const texture of this.textures.values()) void texture.then((had) => had.destroyed || this.release(had), () => undefined)
  }
}

/** What `make` gives, made once for a key; what fails is made again the next time. */
function kept<K, V>(had: Map<K, Promise<V>>, key: K, make: () => Promise<V>): Promise<V> {
  let value = had.get(key)
  if (!value) {
    value = make()
    value.catch(() => had.delete(key))
    had.set(key, value)
  }
  return value
}
