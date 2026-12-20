// The skin's pictures and sounds, fetched from where the page is told they are (`assets`): the
// part of the game's skin the player draws, kept in this repository's `skin` folder (skin-files.ts
// lists it). Sprite rectangles come from the Unity `.meta` beside each sheet.

import { Assets, Texture } from 'pixi.js'
import type { Clip } from './clip'
import { Sheet, type Rect } from './painter'
import { ball, pictures, sheets, type ClipName } from './skin-files'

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
  private readonly sheets = new Map<string, Sheet>()
  private readonly clips = new Map<string, Promise<Clip>>()
  private ballAsked = false

  private constructor(private readonly base: string) {}

  /** Fetches every picture the lane draws; the first frame is drawn when they are all there. */
  static async load(assets: string): Promise<Skin> {
    const skin = new Skin(`${assets}skin/`)
    await Promise.all(pictures.map((name) => skin.fetch(name)))
    return skin
  }

  private async fetch(name: string): Promise<void> {
    const url = `${this.base}Graphics/game/${name}`
    const [texture, meta] = await Promise.all([
      Assets.load<Texture>(url),
      sheets.has(name) ? fetch(`${url}.meta`).then((response) => (response.ok ? response.text() : '')) : Promise.resolve(''),
    ])
    this.sheets.set(name, new Sheet(texture, meta ? spritesOf(meta, texture.height) : undefined))
  }

  /** Starts fetching the kusudama's ball; it is drawn once it is there. */
  wantBall(): void {
    if (this.ballAsked) return
    this.ballAsked = true
    for (const name of ball) void this.fetch(name).catch(() => undefined)
  }

  /** A picture of the list above. */
  get(name: string): Sheet {
    const sheet = this.sheets.get(name)
    if (!sheet) throw new Error(`the skin has no ${name}`)
    return sheet
  }

  /** A picture that may not have arrived (the kusudama's ball). */
  find(name: string): Sheet | null {
    return this.sheets.get(name) ?? null
  }

  /** One of the game's clips, as sync-skin baked it (fetched once). */
  clip(name: ClipName): Promise<Clip> {
    let clip = this.clips.get(name)
    if (!clip) {
      clip = fetch(`${this.base}Clips/${name}.json`).then((response) => (response.ok ? (response.json() as Promise<Clip>) : Promise.reject(new Error(name))))
      clip.catch(() => this.clips.delete(name))
      this.clips.set(name, clip)
    }
    return clip
  }

  /** A picture under Graphics/game that is not on the list fetched at the start (a clip's, the rank's). */
  picture(name: string): Promise<Texture> {
    return Assets.load<Texture>(`${this.base}Graphics/game/${name}`)
  }

  soundUrl(name: string): string {
    return `${this.base}Sounds/${name}`
  }
}
