// The lane and what stands on it, in the game's 1920×1080 layout: the notes and bar lines the
// core places, the drum, the combo and the score, the judgment, the long notes' counters, the
// soul gauge. Every frame lists all of it again, back to front, from the play's state.

import { Container, Text } from 'pixi.js'
import { Judgment, Kind, type ChartInfo, type Frame } from './core'
import { ARC_FRAME, ARC_SECONDS, JUDGE_X, JUDGE_Y, arc, ball, cells, stretch, trail, type Effects } from './effects'
import { judgmentScale } from './judgment'
import { Painter, curve, smooth, type Sheet } from './painter'
import type { Skin } from './skin'
import { ball as ballPictures, fireworks } from './skin-files'

export const DESIGN_W = 1920
export const DESIGN_H = 1080
export const LANE_TOP = 276
export const LANE_HEIGHT = 264
export const LANE_LEFT = 498
const NOTE_SIZE = 192
/** Where a note's text is under its middle. */
const MOJI_DROP = 209 - 14 + 24 - NOTE_SIZE / 2
const GAUGE_CELLS = 50
const GAUGE_CELL = 21
const GAUGE_LEFT = 738
const DRUM_FLASH = 0.12
const NOTES = 'notes/notes_atlas.png'

export const FALLBACK = '"Hiragino Sans", "Noto Sans CJK JP", "Microsoft YaHei", sans-serif'

/**
 * The fonts of what is written over the lane, which the page has and the player does not: each a
 * CSS font-family value ('"My Title Font"', or a list), of fonts the page declared (@font-face,
 * FontFace) or the visitor's system has. What is left out is written in a plain sans-serif.
 */
export type Fonts = {
  /** The song's name and what is under it. */
  title?: string
  /** A replay's timing beside the judgement. */
  numbers?: string
  /** The lyrics (setLyrics), at weight 500. */
  lyrics?: string
}

/** A font that has been asked for and is used once the page has it. */
type Awaited = { family: string; size: number; sample: string; texts: Text[]; fit: boolean }

export class Lane {
  /** The lane with everything on it. */
  readonly view = new Container()
  /** What is over everything else, the Don with its balloon too: the kusudama's ball, then `overlays`. */
  readonly over: Container
  private readonly lane = new Painter()
  private readonly top = new Painter()
  private readonly title: Text
  private readonly subtitle: Text
  private readonly timing: Text
  private awaited: Awaited[] = []
  /** How much of the lane's background (its route's and GOGO's colours too) there is: less over a background movie. */
  background = 1

  constructor(
    private readonly skin: Skin,
    private info: ChartInfo,
    fonts: Fonts = {},
  ) {
    const outlined = (size: number) => ({
      fontFamily: FALLBACK,
      fontSize: size,
      fill: 0xffffff,
      stroke: { color: 0x000000, width: size / 7, join: 'round' as const },
    })
    this.title = new Text({ text: info.title, style: outlined(57) })
    this.subtitle = new Text({ text: info.subtitle, style: outlined(33) })
    this.timing = new Text({
      text: '',
      style: { fontFamily: FALLBACK, fontSize: 38, fill: 0xffffff, stroke: { color: 0x000000, width: 6, join: 'round' } },
    })
    this.timing.visible = false
    this.view.addChild(this.lane.view, this.title, this.subtitle)
    this.over = new Container()
    this.over.addChild(this.top.view, this.timing)
    this.setFonts(fonts)
    if (info.notes.some((note) => note.kind === Kind.Kusudama)) skin.want(ballPictures)
  }

  /** Writes in other fonts: in the plain one what they leave out, and the rest until its font is there. */
  setFonts(fonts: Fonts): void {
    const { title, subtitle, timing, info } = this
    for (const text of [title, subtitle, timing]) text.style.fontFamily = FALLBACK
    this.fitTitles()
    this.awaited = []
    if (fonts.title) {
      this.awaited.push({ family: fonts.title, size: 57, sample: info.title + info.subtitle, texts: [title, subtitle], fit: true })
    }
    if (fonts.numbers) this.awaited.push({ family: fonts.numbers, size: 38, sample: '+-0123456789', texts: [timing], fit: false })
    // A font the page only declared is not fetched until something is written in it.
    void this.fontsLoaded()
    this.awaited = this.awaited.filter((font) => !this.arrived(font))
  }

  /** Another chart in its place: only what is written over the lane is made again, and only if it changed. */
  take(info: ChartInfo): void {
    const renamed = info.title !== this.info.title || info.subtitle !== this.info.subtitle
    this.info = info
    if (info.notes.some((note) => note.kind === Kind.Kusudama)) this.skin.want(ballPictures)
    if (!renamed) return
    this.title.text = info.title
    this.subtitle.text = info.subtitle
    this.fitTitles()
  }

  /** The names at the top right: right edge at 1878, squeezed into 1113. */
  private fitTitles(): void {
    for (const [text, middle] of [
      [this.title, 63],
      [this.subtitle, 126],
    ] as const) {
      text.scale.set(1)
      const squeeze = Math.min(1113 / Math.max(text.width, 1), 1)
      text.scale.set(squeeze)
      text.position.set(1878 - text.width, middle - text.height / 2)
    }
  }

  private picture(name: string): Sheet {
    return this.skin.get(name)
  }

  /** A picture of the skin at its own size. */
  private whole(name: string, x: number, y: number, alpha = 1, out = this.lane): void {
    out.at(this.picture(name).texture, x, y, alpha)
  }

  /** A named sprite of a sheet at its own size. */
  private sprite(sheet: Sheet, name: string, x: number, y: number, alpha = 1, out = this.lane): void {
    const texture = sheet.sprite(name)
    if (texture) out.at(texture, x, y, alpha)
  }

  /** A number in the digits of a sheet of ten: digit `i` of `n` has its left edge at `left(i, n)`. */
  private number(
    painter: Painter,
    sheet: string,
    value: number,
    left: (i: number, n: number) => number,
    top: number,
    w: number,
    h: number,
    alpha = 1,
    tint = 0xffffff,
  ): void {
    const picture = this.picture(sheet)
    const text = String(Math.max(Math.trunc(value), 0))
    for (let i = 0; i < text.length; i++) {
      painter.put(picture.cell(text.charCodeAt(i) - 48, 10, 10), left(i, text.length), top, w, h, alpha, tint)
    }
  }

  /**
   * A picture a few columns wide, all alike, over the lane's whole length. Only the middle ones
   * are stretched, as the outer ones would blend with what is next to them.
   */
  private stretched(name: string, x: number, y: number, w: number, h: number, alpha = 1): void {
    const picture = this.picture(name)
    this.lane.put(picture.part(3, 0, picture.width - 6, picture.height), x, y, w, h, alpha)
  }

  /**
   * Whether a font is there; what is written in it is then written and measured again. (Until
   * then the style does not name it, as text is measured once per style.)
   */
  private arrived(font: Awaited): boolean {
    try {
      if (!document.fonts.check(`${font.size}px ${font.family}`, font.sample)) return false
    } catch {
      return true // not a font-family value: left in the plain font
    }
    for (const text of font.texts) text.style.fontFamily = `${font.family}, ${FALLBACK}`
    if (font.fit) this.fitTitles()
    return true
  }

  /** Resolves once the page's fonts asked for are there, or could not be had. */
  async fontsLoaded(): Promise<void> {
    await Promise.all(
      this.awaited.map((font) => {
        try {
          return document.fonts.load(`${font.size}px ${font.family}`, font.sample).catch(() => undefined)
        } catch {
          return undefined
        }
      }),
    )
  }

  /** Everything at a chart time; `now` is the play's own clock. */
  draw(frame: Frame, effects: Effects, time: number, now: number, replay: boolean): void {
    if (this.awaited.length) this.awaited = this.awaited.filter((font) => !this.arrived(font))
    const out = this.lane
    out.begin()
    // The strip behind the cover is dark however much of the lane #LANE_ALPHA takes away.
    out.fill(0, LANE_TOP, LANE_LEFT, LANE_HEIGHT, 0x171717)
    // #LANE_ALPHA thins the lane's background; the stage shows through.
    this.stretched('lane/lane_background.png', LANE_LEFT, LANE_TOP, DESIGN_W - LANE_LEFT, LANE_HEIGHT, Math.min(Math.max(frame.laneAlpha, 0), 1) * this.background)
    if (this.info.branches) this.branch(frame, effects, time)

    // #JPOSSCROLL moves the judge, and with it everything placed from it.
    const [jx, jy] = [frame.judgeX, frame.judgeY]
    const sinceGogo = time - frame.gogoStarted
    if (frame.gogo) {
      // It opens from its middle line (GogoEntry.anim).
      const height =
        195 *
        curve(
          [
            [0, 0],
            [0.1334, 1],
          ],
          sinceGogo,
        )
      out.put(this.picture('gogo_time/lane_effect.png').texture, 496, LANE_TOP + 109.5 - height / 2, 1424, height, 0.5 * this.background)
    }
    const circle = this.picture('lane/lane_hit_circle.png')
    out.at(circle.texture, jx - circle.width / 2, jy - circle.height / 2)
    if (frame.gogo) {
      // Eight cels of 33.34 ms, four to a row, their light added to the lane. It flares up large
      // and bright in two frames, stays so for two, and settles at 1.351 of its size, fast at
      // first (GogoEntry.anim, GogoFire.anim).
      const fire = this.picture('gogo_time/fire.png')
      const cel = Math.floor(Math.max(sinceGogo, 0) / 0.03334) % 8
      const up = smooth(sinceGogo / 0.03334)
      const down = Math.min(Math.max((sinceGogo - 0.06668) / 0.26672, 0), 1)
      const side = 440 * (1.351 + 2.123 * (up - down * (2 - down)))
      const alpha = 0.699 + 0.121 * (up - smooth(down))
      out.put(fire.cell(cel, 4, 8), jx + 8 - side / 2, jy - 1 - side / 2, side, side, alpha, 0xffffff, true)
    }
    // The fireworks under the lane when GOGO starts; they finish even if it does not last.
    const cel = sinceGogo / 0.01667
    const burst = cel >= 0 && cel < 30 ? this.skin.find(fireworks[Math.floor(cel)])?.texture : null
    if (burst) {
      // Six in a fan: the outer ones lean inwards, and the right half is the left one mirrored.
      for (const [x, y, width, degrees] of [
        [152, 729, 392, 11.775],
        [480, 726, 392, 5.8875],
        [800, 726, 392, 0],
        [1120, 726, 392, 0],
        [1440, 726, -392, -5.8875],
        [1768, 729, -392, -11.775],
      ]) {
        out.turned(burst, x, y, width, 762, degrees)
      }
    }
    // The face of the last hit, under the notes (HitFace.anim).
    const hit = effects.hit && time - effects.hit.start >= 0 && time - effects.hit.start < 0.2833 ? effects.hit : null
    const sinceHit = hit ? time - hit.start : 0
    if (hit) {
      // Whole at the hit, it fades evenly until it is gone.
      const flash = this.picture(`hit_effect/hit_effect_${hit.good ? 'good' : 'ok'}${hit.big ? '_big' : ''}.png`)
      out.at(flash.texture, jx - flash.width / 2, jy - flash.height / 2, 1 - sinceHit / 0.2833)
    }

    for (const bar of frame.bars) {
      if (bar.branch) out.fill(bar.x - 3, jy - 96, 6, 200, 0xffcc33, 0.8)
      else out.fill(bar.x - 1.5, jy - 96, 3, 200, 0xffffff, 0.35)
    }

    this.notes(frame, effects, time)

    // The ring over the notes, its light added to them: four cels, a big note's a little faster
    // and longer, growing from 0.4 of its size in its first 50 ms (HitRing*.anim, HitRingView).
    const ringed = hit ? (hit.big ? { cels: [0.04, 0.06, 0.08], fades: 0.15, gone: 0.25 } : { cels: [0.0545, 0.0727, 0.0909], fades: 0.1667, gone: 0.2 }) : null
    if (hit && ringed && sinceHit < ringed.gone) {
      const sheet = this.picture(`hit_effect/outer_${hit.good ? 'good' : 'ok'}${hit.big ? '_big' : ''}.png`)
      const ring = sheet.cell(ringed.cels.filter((at) => sinceHit >= at).length, 4, 4)
      const alpha = curve(
        [
          [ringed.fades, 1],
          [ringed.gone, 0],
        ],
        sinceHit,
      )
      const scale = hit.big ? 0.4 + 0.6 * Math.min(sinceHit / 0.05, 1) : 1
      out.put(ring, jx - (ring.width * scale) / 2, jy - (ring.height * scale) / 2, ring.width * scale, ring.height * scale, alpha, 0xffffff, true)
    }
    // A big hit's rays, over the ring: one bursting out at once, and for 良 a second, an echo of
    // it, a tenth of a second later. A small hit after it takes the ring and leaves these.
    const rays = effects.rays
    const sinceRays = rays ? time - rays.start : -1
    if (rays && sinceRays >= 0 && sinceRays < 0.3) {
      const ray = this.picture(`hit_effect/outer_effect_${rays.good ? 'good' : 'ok'}.png`).texture
      const burst = (t: number, from: number, to: number, alpha: number) => {
        const side = 336 * (from + (to - from) * t * (2 - t))
        out.put(ray, jx - side / 2, jy - side / 2, side, side, Math.min(alpha, 1), 0xffffff, true)
      }
      if (sinceRays < 0.1167) burst(sinceRays / 0.1167, 0.575, 1, (0.1167 - sinceRays) / 0.05)
      if (rays.good && sinceRays >= 0.1) burst((sinceRays - 0.1) / 0.2, 0.247, 0.856, 1 - Math.abs(sinceRays - 0.2) / 0.1)
    }

    this.hud(frame, effects, time, now)
    out.end()

    this.top.begin()
    this.ballDraws(frame, effects, time)
    this.overlays(frame, effects, time, now, replay)
    this.top.end()
  }

  /**
   * A chart with branches shows the route played: its lane colour (none on the normal route) and
   * its label at the lane's right end.
   */
  private branch(frame: Frame, effects: Effects, time: number): void {
    const out = this.lane
    const label = (route: number) => this.picture(['branch/normal.png', 'branch/expert.png', 'branch/master.png'][route]).texture
    const colour = [null, 'branch/expert_bg.png', 'branch/master_bg.png'][frame.route]
    const [x, y, w, h] = [1606.5, LANE_TOP + 64.5, 264, 84]
    // A change of route (BranchChange.anim): a nudge, then the old label slides out as the new
    // one comes in, down for a better route and up for a worse one.
    const changed = effects.branchChanged
    const change = changed && time - changed.at >= 0 && time - changed.at < 1.392 ? changed : null
    const t = change ? time - change.at : Number.MAX_VALUE
    if (colour) {
      const alpha = curve(
        [
          [0.1, 0],
          [0.1665, 0.5],
        ],
        t,
      )
      this.stretched(colour, LANE_LEFT, LANE_TOP + 7, DESIGN_W - LANE_LEFT, 200, alpha * this.background)
    }
    const arriving = curve(
      [
        [0.1, 0],
        [0.233, 1],
      ],
      t,
    )
    let towards = 1
    if (change) {
      towards = frame.route > change.before ? 1 : -1
      const offset =
        curve(
          [
            [0, 0],
            [0.1, 30],
            [0.233, -75],
          ],
          t,
        ) * towards
      out.put(label(change.before), x, y + offset, w, h, 1 - arriving)
    }
    const offset =
      curve(
        [
          [0.1, 105],
          [0.233, 0],
        ],
        t,
      ) * towards
    out.put(label(frame.route), x, y + offset, w, h, arriving)
  }

  /** The notes the core listed, the earliest on top, and their texts over all of them. */
  private notes(frame: Frame, effects: Effects, time: number): void {
    const out = this.lane
    const atlas = this.picture(NOTES)
    const texts = this.picture('notes/moji.png')
    const half = NOTE_SIZE / 2
    const jx = frame.judgeX
    // Small notes rest with their mouths closed and big ones with them open; a note with no
    // angry face opens its mouth instead.
    const head = (name: string, big: boolean): string => {
      let other: string | null = null
      if (frame.face === 3) other = big ? 'Alternate' : null
      else if (frame.face !== 0 && !big) other = frame.face === 2 ? 'Angry' : 'Alternate'
      if (other === null) return name
      if (atlas.has(name + other)) return name + other
      return other === 'Angry' && atlas.has(`${name}Alternate`) ? `${name}Alternate` : name
    }
    const moji: [number, number, number][] = []
    const text = (frameOf: number, x: number, y: number) => {
      if (frameOf >= 0) moji.push([frameOf, x, y])
    }
    for (const shown of frame.notes) {
      const note = this.info.notes[shown.index]
      const { y } = shown
      let { x } = shown
      const long = note.kind === Kind.Roll || note.kind === Kind.BigRoll || note.kind === Kind.Balloon || note.kind === Kind.Kusudama
      if (!long) {
        if (x < -NOTE_SIZE || x > DESIGN_W + NOTE_SIZE) continue
        const names: Record<number, string> = {
          [Kind.Don]: 'Note1',
          [Kind.Ka]: 'Note2',
          [Kind.BigDon]: 'Note3',
          [Kind.BigKa]: 'Note4',
          [Kind.Mine]: 'Note12',
          [Kind.Kadon]: 'Note16',
        }
        const name = names[note.kind]
        if (!name) continue
        const big = note.kind === Kind.BigDon || note.kind === Kind.BigKa || note.kind === Kind.Kadon
        this.sprite(atlas, head(name, big), x - half, y - half)
        text(note.moji, x, y)
        continue
      }
      if (note.kind === Kind.Balloon || note.kind === Kind.Kusudama) {
        // A balloon waits at the judge while it is being hit; its counter up, it has lost its
        // tail and its text. The kusudama's ball takes the place of its note.
        if (time >= note.time) x = jx
        const counted = effects.balloon?.note === shown.index || effects.ball?.note === shown.index
        if (note.kind === Kind.Kusudama) {
          if (!counted) {
            this.sprite(atlas, 'Note9', x - half, y - half)
            text(note.moji, x, y)
          }
          continue
        }
        // Its face is an eighth of its width left of the middle of both.
        const shift = (NOTE_SIZE * 12) / 128
        if (!counted) {
          this.sprite(atlas, 'BalloonTail', x + half - shift, y - half)
          text(note.moji, x, y)
        }
        this.sprite(atlas, head('Note7', false), x - half - shift, y - half)
        continue
      }
      const big = note.kind === Kind.BigRoll
      // The body between head and tail; a roll with a vertical SCROLL is drawn level here.
      const body = atlas.sprite(big ? 'RollBodyBig' : 'RollBodySmall')
      if (body && shown.tailX > x) out.put(body, x, y - half, shown.tailX - x, NOTE_SIZE)
      this.sprite(atlas, big ? 'RollTailBig' : 'RollTailSmall', shown.tailX, shown.tailY - half)
      this.sprite(atlas, head(big ? 'Note6' : 'Note5', big), x - half, y - half)
      text(note.moji, x, y)
    }
    for (const [frameOf, x, y] of moji) {
      const texture = texts.sprite(`Moji${frameOf}`)
      if (texture) out.at(texture, x - texture.width / 2, y + MOJI_DROP - texture.height / 2)
    }
  }

  /**
   * What is drawn over the lane's left end and above it: the cover with the difficulty, the drum,
   * the combo and the score; the judgment; the gauge. A Don holding a balloon stands over these.
   */
  private hud(frame: Frame, effects: Effects, time: number, now: number): void {
    const out = this.lane
    const [jx, jy] = [frame.judgeX, frame.judgeY]
    this.whole('lane/1p_lane_cover.png', 0, LANE_TOP)
    if (this.info.difficulty !== null) this.sprite(this.picture('lane/lane_difficulty.png'), `LaneDifficulty${this.info.difficulty}`, 29, LANE_TOP + 70)
    this.whole('lane/drum.png', 262, LANE_TOP - 18)
    const halves = ['lane/drum_don.png', 'lane/drum_don.png', 'lane/drum_kat.png', 'lane/drum_kat.png']
    halves.forEach((half, i) => {
      const at = effects.struck[i]
      if (at === null || now - at < 0 || now - at >= DRUM_FLASH) return
      const picture = this.picture(half).texture
      // The right hand's half is the left one's, mirrored.
      out.put(picture, 262, LANE_TOP - 18, i % 2 ? -picture.width : picture.width, picture.height)
    })
    // The combo on the drum, from 10: white, then another sheet from 50 and from 100.
    if (frame.combo >= 10) {
      const sheet = frame.combo >= 100 ? 'combo/counter_gold.png' : frame.combo >= 50 ? 'combo/counter_100.png' : 'combo/counter.png'
      // A changed number's digits grow upwards and settle.
      const grown = effects.comboChanged === null ? 0 : stretch(now - effects.comboChanged)
      this.number(out, sheet, frame.combo, (i, n) => 401 - n * 26 + i * 52 - 6, LANE_TOP + 58 - grown, 64, 80 + grown)
      this.whole(frame.combo >= 100 ? 'combo/combo_100_ja.png' : 'combo/combo_ja.png', 320, LANE_TOP + 136)
      if (frame.combo >= 100) {
        // Three rows of gleams rise and fade over the digits, one after another (ComboGlimmer.anim).
        const gleam = this.picture('combo/gleam.png').texture
        const rows = [
          [17.5, 0],
          [-20, 30],
          [55, 30],
        ]
        rows.forEach(([x, y], row) => {
          const t = (((time - row / 6) % 0.5) + 0.5) % 0.5
          const alpha = curve(
            [
              [0.086, 1],
              [0.25, 0],
            ],
            t,
          )
          for (const across of [0, 52, 104]) out.at(gleam, 320 + x + across, LANE_TOP + 39 + y - t * 60, alpha)
        })
      }
    }
    this.whole('lane/lane_score_cover.png', 0, LANE_TOP + 12)
    const grown = effects.scoreChanged === null ? 0 : stretch(now - effects.scoreChanged)
    const digit = (i: number, n: number) => 255 - n * 30 + i * 30
    this.number(out, 'lane/score_number.png', frame.score, digit, LANE_TOP + 5.5 - grown, 56, 64 + grown)
    const judged = effects.judged
    if (judged && now - judged.at >= 0 && now - judged.at < 0.25) {
      const name = judged.judgment === Judgment.Good ? 'good' : judged.judgment === Judgment.Ok ? 'ok' : 'bad'
      const picture = this.picture(`hit_effect/judge_${name}.png`)
      // NoteLane.prefab anchors the 144×80 judgment by its bottom edge.
      const t = now - judged.at
      const height = 80 * judgmentScale(t)
      const alpha = Math.min(1, (0.25 - t) * 12)
      out.put(picture.texture, jx - 72, jy - 90 - height, 144, height, alpha)
    }

    // Over the drum, whether a branch went to a better route or a worse one.
    const changed = effects.branchChanged
    if (changed && time - changed.at >= 0 && time - changed.at < 1.392) {
      const t = time - changed.at
      const badge = this.picture(frame.route > changed.before ? 'branch/level_up.png' : 'branch/level_down.png').texture
      const scale = curve(
        [
          [0, 1],
          [0.116, 1.2],
          [0.232, 1],
        ],
        t,
      )
      const alpha = curve(
        [
          [0, 0],
          [0.116, 1],
          [1.276, 1],
          [1.392, 0],
        ],
        t,
      )
      out.put(badge, 376.5 - (264 * scale) / 2, LANE_TOP - 42 - (84 * scale) / 2, 264 * scale, 84 * scale, alpha)
    }
    this.gauge(frame, effects, time)
  }

  /**
   * What the game draws over the Don while it holds a balloon (its HUD and what is sorted above
   * it): the notes flying to the gauge, the combo called out, the balloon with its counter, the
   * drumroll's counter, the points added and a recorded press's timing. The kusudama is under
   * these.
   */
  private overlays(frame: Frame, effects: Effects, time: number, now: number, replay: boolean): void {
    const out = this.top
    const [jx, jy] = [frame.judgeX, frame.judgeY]
    // Hit notes on their way to the soul, later ones on top, and the burst where one landed
    // (GaugeHitEffect.anim: yellow, orange, red while it grows and fades).
    const atlas = this.picture(NOTES)
    const half = NOTE_SIZE / 2
    // The sparks big ones left, each where the note was, under the notes still flying.
    const sparks = this.picture('hit_effect/firework.png')
    for (const left of effects.trails) {
      const frames = (time - left.start) / ARC_FRAME
      for (let n = 0; n < trail.COUNT; n++) {
        const age = frames - trail.starts(n)
        if (age < 0) break
        if (age >= trail.FRAMES) continue
        const [x, y] = arc(trail.progress(n), left.shiftX, left.shiftY)
        out.at(sparks.cell(Math.floor(age), 4, 16), x - 128, LANE_TOP + y - 128)
      }
    }
    for (const note of effects.flying) {
      const progress = Math.min(Math.max((time - note.start) / ARC_SECONDS, 0), 1)
      const [x, y] = arc(progress, note.shiftX, note.shiftY)
      this.sprite(atlas, note.sprite, x - half, LANE_TOP + y - half, 1, out)
    }
    const landed = effects.landed
    if (landed && time - landed.at >= 0 && time - landed.at < 0.383) {
      const t = time - landed.at
      const alpha = curve(
        [
          [0.3, 1],
          [0.383, 0],
        ],
        t,
      )
      const tint = t < 0.1167 ? 0xfdf900 : t < 0.1547 ? 0xffa100 : 0xe62937
      const side = curve(
        [
          [0.1167, 185.6],
          [0.3827, 348],
        ],
        t,
      )
      const [x, y] = [1834, LANE_TOP - 30]
      const sheet = this.picture('gauge/hit_effect.png')
      out.put(sheet.cell(Math.min(Math.floor(t / 0.0333), 2), 3, 3), x - side / 2, y - side / 2, side, side, alpha, tint)
      this.sprite(atlas, landed.sprite, x - half, y - half, alpha, out)
    }
    // The combo called out on a scroll, at 50 and at each hundred (ComboAnnounceView).
    const called = effects.called
    if (called && time - called.at >= 0 && time - called.at < 1.7667) {
      const alpha = curve(
        [
          [0, 0],
          [0.1, 1],
          [1.6667, 1],
          [1.7667, 0],
        ],
        time - called.at,
      )
      this.whole('combo/announce_bg_1p.png', 642 - 280, LANE_TOP - 144 - 120, alpha, out)
      const count = String(called.combo)
      const n = count.length
      let [scale, pitch, first, textX] = [1, 64, 204 - 32 * (n - 1), 392]
      if (n === 4) [scale, pitch, first, textX] = [0.85, 54, 134, 398]
      else if (n > 4) [scale, pitch, first, textX] = [(0.85 * 4) / n, (54 * 4) / n, 296 - ((54 * 4) / n) * (n - 1), 398]
      const [x, y] = [362, LANE_TOP - 196]
      const digits = this.picture('combo/announce_digit_1p.png')
      for (let i = 0; i < n; i++) {
        out.put(digits.cell(count.charCodeAt(i) - 48, 1, 10), x + first + pitch * i - 52 * scale, y, 104 * scale, 104, alpha)
      }
      const caption = this.picture('combo/announce_text.png')
      out.put(caption.texture, x + textX - 84 * scale, y + 59, caption.width * scale, caption.height, alpha)
    }
    // The hits a balloon still needs over its body, which swells with each sixth of them and bursts.
    const balloon = effects.balloon
    if (balloon) {
      const note = this.info.notes[balloon.note]
      const t = time - balloon.last
      const shown = balloon.popped !== null ? t < 0.166 : time <= note.end
      if (shown && t >= 0) {
        const [dx, dy] = [jx - JUDGE_X, jy - JUDGE_Y]
        const hits = frame.hitsOf(balloon.note)
        const body = this.picture('balloon/pop.png')
        const swollen = [0, 2, 3, 4, 5, 6][Math.min(Math.max(Math.floor((hits * 6) / Math.max(note.hits, 1)), 0), 5)]
        const [cell, alpha] = balloon.popped !== null ? [7, 1 - t / 0.166] : [swollen, 1]
        out.put(body.cell(cell, 3, 9), 645 + dx, LANE_TOP - 81 + dy, 384, 360, alpha)
        this.whole('balloon/bubble.png', 589 + dx, LANE_TOP - 253 + dy, alpha, out)
        const stretched = stretch(t)
        const left = (i: number, n: number) => 723 + dx - n * 32 + i * 64
        this.number(out, 'drumroll_counter/counter.png', note.hits - hits, left, LANE_TOP - 180 + dy - stretched, 77, 90 + stretched, alpha)
      }
    }
    // A drumroll's hits so far, in a fan over the drum; it goes a while after the last one.
    const roll = effects.roll
    if (roll && time - roll.last >= 0 && time - roll.last < 2.698) {
      const t = time - roll.last
      const stretched = stretch(t)
      const alpha = curve(
        [
          [2.532, 1],
          [2.698, 0],
        ],
        t,
      )
      this.whole('drumroll_counter/bubble.png', 296, LANE_TOP - 271, alpha, out)
      this.number(out, 'drumroll_counter/counter.png', frame.hitsOf(roll.note), (i, n) => 520 - n * 40 + i * 80, LANE_TOP - 215 - stretched, 96, 112 + stretched, alpha)
    }
    const digit = (i: number, n: number) => 255 - n * 30 + i * 30
    // The points just added, over the score: in from the right, then up and out (ScoreAddition.anim).
    for (const { points, at } of effects.additions) {
      const t = now - at
      if (t < 0 || t >= 0.4467) continue
      const alpha = curve(
        [
          [0, 0],
          [0.05, 1],
          [0.3667, 1],
          [0.4467, 0],
        ],
        t,
      )
      const across = curve(
        [
          [0, 30],
          [0.08, 0],
        ],
        t,
      )
      const up = curve(
        [
          [0.2794, -58.5],
          [0.3454, -61.5],
          [0.3667, -61.5],
          [0.4467, -76.5],
        ],
        t,
      )
      this.number(out, 'lane/score_number.png', points, (i, n) => digit(i, n) + across, LANE_TOP + 5.5 + up, 56, 64, alpha, 0xfe6600)
    }
    // How early or late a recorded play's last press was, over the drum (the game's TimingFeedback).
    const timing = replay ? effects.timing : null
    const timed = timing !== null && now - timing.at >= 0 && now - timing.at < 0.45
    this.timing.visible = timed
    if (timing && timed) {
      const text = `${timing.offset < 0 ? '-' : '+'}${Math.abs(timing.offset).toFixed(0)}ms`
      if (this.timing.text !== text) this.timing.text = text
      this.timing.style.fill = timing.offset < 0 ? 0x379bff : 0xff4b41
      this.timing.position.set(356, LANE_TOP - 59)
    }
  }

  /**
   * The soul gauge over the lane, as the game's SoulGaugeView lays it out: the empty cells (a
   * narrow picture whose three flat runs are stretched), red cells up to the clear cell, gold
   * ones from it, the クリア mark and 魂.
   */
  private gauge(frame: Frame, effects: Effects, time: number): void {
    const out = this.lane
    const top = (up: number) => LANE_TOP - up
    const clearCell = Math.round(frame.clearLine * GAUGE_CELLS)
    const shift = (clearCell - 30) * GAUGE_CELL
    // Sprite columns from..to, and how wide they are drawn; the runs keep 8 columns each, of
    // which the middle ones are read so that the neighbours do not bleed in.
    const empty = this.picture('gauge/1p_unfilled.png')
    let x = 720
    for (const [from, to, width] of [
      [0, 18, 18],
      [20, 24, 597 + shift],
      [26, 55, 29],
      [57, 61, 418 - shift],
      [63, 65, 2],
      [67, 71, 136],
    ]) {
      out.put(empty.part(from, 0, to - from, empty.height), x, top(72), width, empty.height)
      x += width
    }
    const filled = cells(frame.gauge)
    const cellX = (cell: number) => GAUGE_LEFT + cell * GAUGE_CELL
    // A cell just lit fades in over the empty one.
    const lit = effects.cell
    const lighting = lit && lit.cell === filled && time - lit.at >= 0 && time - lit.at < 0.45 ? lit : null
    const solid = lighting ? filled - 1 : filled
    const bar = this.picture('gauge/1p_bar.png').texture
    for (let cell = 0; cell < Math.min(solid, clearCell - 1); cell++) out.at(bar, cellX(cell), top(27))
    if (frame.clear && !(lighting && filled === clearCell)) this.whole('gauge/bar_clear_transition.png', cellX(clearCell - 1), top(63))
    const [upper, lower] = [this.picture('gauge/bar_clear_top.png').texture, this.picture('gauge/bar_clear_bottom.png').texture]
    for (let cell = clearCell; cell < solid; cell++) {
      out.at(upper, cellX(cell), top(60))
      out.at(lower, cellX(cell), top(26))
    }
    // A full gauge is a rainbow: eight pictures of 75 ms, each fading into the next.
    if (effects.fullSince !== null) {
      const t = Math.max(time - effects.fullSince, 0)
      const sheet = this.picture(frame.clearLine < 0.7 ? 'gauge/rainbow_easy.png' : frame.clearLine < 0.8 ? 'gauge/rainbow_normal.png' : 'gauge/rainbow_hard.png')
      const shown = Number.isFinite(t) ? Math.min(t / 0.45, 1) : 1
      const beat = Number.isFinite(t) ? t / 0.075 : time / 0.075
      const step = Math.floor(Math.abs(beat))
      const next = Math.abs(beat) - step
      const h = sheet.height / 8
      out.put(sheet.cell(step % 8, 1, 8), 731, top(67), sheet.width, h, shown)
      out.put(sheet.cell((step + 1) % 8, 1, 8), 731, top(67), sheet.width, h, shown * next)
    }
    if (lighting) {
      const [name, y] =
        lighting.cell < clearCell
          ? (['gauge/1p_bar_fade.png', 27] as const)
          : lighting.cell === clearCell
            ? (['gauge/bar_clear_transition_fade.png', 60] as const)
            : (['gauge/bar_clear_fade.png', 60] as const)
      this.whole(name, cellX(lighting.cell - 1), top(y), (time - lighting.at) / 0.45)
    }
    // The cell dividers: full height from the clear cell on, only their lower part before it.
    const tick = this.picture('gauge/tick.png')
    for (let cell = 0; cell <= GAUGE_CELLS; cell++) {
      const cut = cell >= clearCell ? 0 : 33
      out.put(tick.part(0, cut, tick.width, tick.height - cut), 732 + cell * GAUGE_CELL, top(60) + cut, tick.width, tick.height - cut, 0.68)
    }
    this.whole(frame.clear ? 'gauge/clear_ja.png' : 'gauge/clear_dark_ja.png', 1350 + shift, top(74))
    if (frame.full) {
      const fire = this.picture(`gauge/tamashii_fire/${Math.floor((((time / 0.05) % 8) + 8) % 8)}.png`)
      const side = fire.width * 0.75
      out.put(fire.texture, 1877 - side / 2, top(73) - side / 2, side, side)
    }
    this.whole(frame.clear ? 'gauge/tamashii.png' : 'gauge/tamashii_dark.png', 1790, top(74))
    if (frame.full && ((time % 0.2) + 0.2) % 0.2 < 0.1) this.whole('gauge/tamashii_overlay.png', 1790, top(74), 0.5)
  }

  /**
   * The kusudama's ball over everything, from its first hit until it has opened and faded, or
   * until its time is over (KusudamaView).
   */
  private ballDraws(frame: Frame, effects: Effects, time: number): void {
    const long = effects.ball
    if (!long) return
    const note = this.info.notes[long.note]
    const [shown, hit] = [time - long.first, time - long.last]
    const popped = long.popped === null ? null : time - long.popped
    if (shown < 0 || (popped === null ? time > note.end : popped >= ball.GONE)) return
    const out = this.top
    const picture = this.skin.find(`kusudama/kusudama/${ball.open(popped)}.png`)
    if (picture) {
      const size = ball.size(hit)
      const [w, h] = [2040 * size, 1872 * size]
      out.put(picture.texture, 960 - w / 2, -1527 + 936 - h / 2 + ball.drop(shown), w, h, ball.alpha(popped))
    }
    out.at(this.picture('kusudama/renda.png').texture, 780, 420 + ball.caption(shown), ball.captionAlpha(shown, popped))
    const left = note.hits - frame.hitsOf(long.note)
    if (shown >= ball.DROP && popped === null && left > 0) {
      const grown = stretch(hit)
      this.number(out, 'kusudama/counter.png', left, (i, n) => 960 - n * 120 + i * 240, 219 - grown, 240, 312 + grown)
    }
  }

  destroy(): void {
    this.view.destroy({ children: true })
    this.over.destroy({ children: true })
  }
}
