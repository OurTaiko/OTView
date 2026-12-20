// The skin's pictures and sounds, fetched from where the page is told they are (`assets`): the
// game's DefaultSkin, never copied into this repository. Sprite rectangles come from the Unity
// `.meta` beside each sheet.

import { Assets, Texture } from 'pixi.js'
import { Sheet, type Rect } from './painter'

const range = (count: number, name: (i: number) => string) => Array.from({ length: count }, (_, i) => name(i))

/** The pictures the lane draws, relative to the skin's `Graphics/game`. */
const pictures = [
  'notes/notes_atlas.png',
  'notes/moji.png',
  'lane/lane_background.png',
  'lane/lane_hit_circle.png',
  'lane/1p_lane_cover.png',
  'lane/lane_score_cover.png',
  'lane/score_number.png',
  'lane/lane_difficulty.png',
  'lane/drum.png',
  'lane/drum_don.png',
  'lane/drum_kat.png',
  'hit_effect/judge_good.png',
  'hit_effect/judge_ok.png',
  'hit_effect/judge_bad.png',
  'hit_effect/hit_effect_good.png',
  'hit_effect/hit_effect_good_big.png',
  'hit_effect/hit_effect_ok.png',
  'hit_effect/hit_effect_ok_big.png',
  'hit_effect/outer_good.png',
  'hit_effect/outer_good_big.png',
  'hit_effect/outer_ok.png',
  'hit_effect/outer_ok_big.png',
  'combo/counter.png',
  'combo/counter_100.png',
  'combo/counter_gold.png',
  'combo/combo_ja.png',
  'combo/combo_100_ja.png',
  'combo/gleam.png',
  'combo/announce_bg_1p.png',
  'combo/announce_digit_1p.png',
  'combo/announce_text.png',
  'drumroll_counter/bubble.png',
  'drumroll_counter/counter.png',
  'balloon/bubble.png',
  'balloon/pop.png',
  'branch/normal.png',
  'branch/expert.png',
  'branch/master.png',
  'branch/expert_bg.png',
  'branch/master_bg.png',
  'branch/level_up.png',
  'branch/level_down.png',
  'gauge/1p_unfilled.png',
  'gauge/1p_bar.png',
  'gauge/1p_bar_fade.png',
  'gauge/bar_clear_top.png',
  'gauge/bar_clear_bottom.png',
  'gauge/bar_clear_fade.png',
  'gauge/bar_clear_transition.png',
  'gauge/bar_clear_transition_fade.png',
  'gauge/clear_ja.png',
  'gauge/clear_dark_ja.png',
  'gauge/hit_effect.png',
  'gauge/rainbow_easy.png',
  'gauge/rainbow_normal.png',
  'gauge/rainbow_hard.png',
  'gauge/tamashii.png',
  'gauge/tamashii_dark.png',
  'gauge/tamashii_overlay.png',
  'gauge/tick.png',
  ...range(8, (i) => `gauge/tamashii_fire/${i}.png`),
  'gogo_time/fire.png',
  'gogo_time/lane_effect.png',
  ...range(30, (i) => `gogo_time/explosion/explosion_${i}.png`),
  'kusudama/renda.png',
  'kusudama/counter.png',
]

/** The kusudama's ball, whole and opening: large, so only fetched for a chart with one. */
const ball = range(5, (i) => `kusudama/kusudama/${i}.png`)

/** The sheets cut into named sprites. */
const sheets = new Set(['notes/notes_atlas.png', 'notes/moji.png', 'lane/lane_difficulty.png'])

/** The sounds, under the skin's `Sounds`. */
export const sounds = {
  don: 'don.ogg',
  ka: 'ka.ogg',
  balloon: 'balloon_pop.ogg',
  kusudama: 'kusudama_pop.ogg',
} as const

/** The voice that calls a combo out: 50, then each hundred up to 1000. */
export function comboVoice(combo: number): string | null {
  if (combo === 50) return 'combo/50_1p.ogg'
  if (combo >= 100 && combo % 100 === 0) return `combo/${Math.min(combo, 1000)}_1p.ogg`
  return null
}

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

  soundUrl(name: string): string {
    return `${this.base}Sounds/${name}`
  }
}
