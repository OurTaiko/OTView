// A seat's lane and what stands on it, in the game's 1920×1080 layout: the notes and bar lines the
// core places, the drum, the combo and the score, the judgment, the long notes' counters, the
// soul gauge. Every frame lists all of it again, back to front, from the play's state.
//
// Both seats are drawn in the 1P lane's place, where the core has them, and the layers are moved
// to the seat's lane; what 2P has elsewhere or in another picture is in its layout (layout.ts).

import { Container, Text, type Texture } from 'pixi.js'
import { TAIL } from 'tjaparser/moji'
import { Judgment, Kind, type ChartInfo, type Frame, type Shown } from './core'
import { ARC_FRAME, ARC_SECONDS, JUDGE_X, JUDGE_Y, arc, cells, stretch, trail, type Effects } from './effects'
import { judgmentScale } from './judgment'
import { DESIGN_W, LANE_HEIGHT, LANE_LEFT, LANE_TOP, type Placed, type SeatLayout } from './layout'
import { FALLBACK, type Fonts, Lettering } from './lettering'
import { Painter, curve, number, smooth, type Sheet } from './painter'
import type { Skin } from './skin'
import { fireworks } from './skin-files'

// (hands.ts asks for the picture's size here.)
export { DESIGN_H, DESIGN_W } from './layout'

const NOTE_SIZE = 192
/** Where a note's text is under its middle. */
const MOJI_DROP = 209 - 14 + 24 - NOTE_SIZE / 2
/** How far a roll's body goes on under its tail, so that nothing shows between them. */
const ROLL_LAP = NOTE_SIZE / 128
const GAUGE_CELLS = 50
const GAUGE_CELL = 21
const GAUGE_LEFT = 738
const DRUM_FLASH = 0.12
const NOTES = 'notes/notes_atlas.png'

/**
 * A partner note's arms (手つなぎ, NoteLaneRenderer.ShowArms) in its 128 units: 64 by 88 each,
 * swinging in opposite phase twice in 4/3 s, or letting go in three steps once it is missed.
 */
const ARMS = { frame: 128, w: 64, h: 88, swing: 32, period: 0.66667, letGoX: [15, 28, 32], letGoY: [74, 78, 74] } as const

/** The arms' top left corners at a chart time, and which picture they are. */
function arms({ missedMs }: Shown, time: number, up: boolean): { cel: number; at: [number, number][] } {
  let cel = 0
  let [lx, rx]: [number, number] = [15, 53]
  let ly: number
  let ry: number
  if (missedMs >= 0) {
    cel = missedMs < 33 ? 0 : missedMs < 67 ? 1 : 2
    lx = ARMS.letGoX[cel]
    rx = lx + (cel === 0 ? 38 : 40)
    ly = ry = ARMS.letGoY[cel]
  } else {
    // From the chart's start, so that it swings the same way before it.
    const t = ((((time / ARMS.period) % 1) + 1) % 1) * 2
    const swing = ARMS.swing * (t < 1 ? t : 2 - t)
    ly = 58 + swing
    ry = 90 - swing
  }
  // The lower lane's reach up: turned over above the note, the two in each other's phase.
  if (up) [ly, ry] = [41 - ry, 41 - ly]
  return { cel, at: [[lx, ly], [rx, ry]] }
}

/**
 * How a roll lies from its head to its tail: which way across the lane, how long, and how far it
 * is turned (clockwise) for a tail that is not level with the head (a vertical SCROLL).
 */
function rollTurn(across: number, down: number): { towards: 1 | -1; span: number; degrees: number } {
  const towards = across < 0 ? -1 : 1
  return { towards, span: Math.hypot(across, down), degrees: (Math.atan2(towards * down, Math.abs(across)) * 180) / Math.PI }
}

export class Lane {
  /** The lane and what is on it under the notes. */
  readonly low: Container
  /** The sign that a branch went up or down a level, of the lane and not of what is over it. */
  readonly level: Container
  /** The notes: 2P's arms reach up over 1P's lane (手つなぎ), and 1P's down over 2P's. */
  readonly notes: Container
  /** The notes' texts, over the arms of either lane. */
  readonly words: Container
  /** Over the notes and texts of every lane: the hits' light, the cover with its drum and numbers, the gauge. */
  readonly high: Container
  /** What the Don with its balloon is under too: `overlays`. */
  readonly over = new Container()
  private readonly lane = new Painter()
  private readonly sign = new Painter()
  private readonly heads = new Painter()
  private readonly texts = new Painter()
  private readonly front = new Painter()
  private readonly top = new Painter()
  private readonly timing: Text
  private readonly letters: Lettering
  /** How much of the lane's background (its route's and GOGO's colours too) there is: less over a background movie. */
  background = 1

  constructor(
    private readonly skin: Skin,
    private readonly layout: SeatLayout,
    private info: ChartInfo,
    fonts: Fonts = {},
  ) {
    this.low = this.lane.view
    this.level = this.sign.view
    this.notes = this.heads.view
    this.words = this.texts.view
    this.high = this.front.view
    this.timing = new Text({
      text: '',
      style: { fontFamily: FALLBACK, fontSize: 38, fill: 0xffffff, stroke: { color: 0x000000, width: 6, join: 'round' } },
    })
    this.timing.visible = false
    this.over.addChild(this.top.view, this.timing)
    for (const layer of [this.low, this.level, this.notes, this.words, this.high, this.over]) layer.y = layout.down
    this.letters = new Lettering([this.timing], 38, () => '+-0123456789')
    this.setFonts(fonts)
  }

  /** Writes in other fonts (Fonts): in the plain one what they leave out, and the rest until its font is there. */
  setFonts(fonts: Fonts): void {
    this.letters.set(fonts.numbers)
  }

  /** Another chart in its place. */
  take(info: ChartInfo): void {
    this.info = info
  }

  private picture(name: string): Sheet {
    return this.skin.get(name)
  }

  /** A picture of the skin at its own size. */
  private whole(name: string, x: number, y: number, alpha = 1, out = this.front): void {
    out.at(this.picture(name).texture, x, y, alpha)
  }

  /** A named sprite of a sheet at its own size. */
  private sprite(sheet: Sheet, name: string, x: number, y: number, alpha = 1, out = this.heads): void {
    const texture = sheet.sprite(name)
    if (texture) out.at(texture, x, y, alpha)
  }

  /**
   * A picture a few columns wide, all alike, over the lane's whole length. Only the middle ones
   * are stretched, as the outer ones would blend with what is next to them.
   */
  private stretched(name: string, x: number, y: number, w: number, h: number, alpha = 1): void {
    const picture = this.picture(name)
    this.lane.put(picture.part(3, 0, picture.width - 6, picture.height), x, y, w, h, alpha)
  }

  /** Resolves once the page's font is there, or could not be had. */
  fontsLoaded(): Promise<void> {
    return this.letters.loaded()
  }

  /** A picture where the layout has it, the right way up or upside down. */
  private placed(texture: Texture, x: number, { y, flipped }: Placed, w = texture.width, h = texture.height, alpha = 1): void {
    this.front.put(texture, x, LANE_TOP + y, w, flipped ? -h : h, alpha)
  }

  /** Everything at a chart time; `now` is the play's own clock. */
  draw(frame: Frame, effects: Effects, time: number, now: number, replay: boolean): void {
    this.letters.look()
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
    const { hit } = effects
    const sinceHit = hit ? time - hit.start : -1
    if (hit && sinceHit >= 0 && sinceHit < 0.2833) {
      // Whole at the hit, it fades evenly until it is gone.
      const flash = this.picture(`hit_effect/hit_effect_${hit.good ? 'good' : 'ok'}${hit.big ? '_big' : ''}.png`)
      out.at(flash.texture, jx - flash.width / 2, jy - flash.height / 2, 1 - sinceHit / 0.2833)
    }

    for (const bar of frame.bars) {
      if (bar.branch) out.fill(bar.x - 3, jy - 96, 6, 200, 0xffcc33, 0.8)
      else out.fill(bar.x - 1.5, jy - 96, 3, 200, 0xffffff, 0.35)
    }

    out.end()

    this.sign.begin()
    if (this.info.branches) this.levelChange(frame, effects, time)
    this.sign.end()

    this.heads.begin()
    this.texts.begin()
    this.drawNotes(frame, effects, time)
    this.heads.end()
    this.texts.end()

    this.front.begin()
    this.hitLight(effects, time, jx, jy)
    this.hud(frame, effects, time, now)
    this.gauge(frame, effects, time)
    this.front.end()

    this.top.begin()
    this.overlays(frame, effects, time, now, replay)
    this.top.end()
  }

  /** The ring and the rays of the last hit at the judge. */
  private hitLight(effects: Effects, time: number, jx: number, jy: number): void {
    const out = this.front
    // The ring over the notes, its light added to them: four cels, a big note's a little faster
    // and longer, growing from 0.4 of its size in its first 50 ms (HitRing*.anim, HitRingView).
    const { hit, rays } = effects
    const sinceHit = hit ? time - hit.start : -1
    const ringed = hit && sinceHit >= 0 ? (hit.big ? { cels: [0.04, 0.06, 0.08], fades: 0.15, gone: 0.25 } : { cels: [0.0545, 0.0727, 0.0909], fades: 0.1667, gone: 0.2 }) : null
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
  }

  /**
   * A chart with branches shows the route: its lane colour (none on the normal route) and
   * its label at the lane's right end.
   */
  private branch(frame: Frame, effects: Effects, time: number): void {
    const out = this.lane
    const label = (route: number) => this.picture(['branch/normal.png', 'branch/expert.png', 'branch/master.png'][route]).texture
    const colour = [null, 'branch/expert_bg.png', 'branch/master_bg.png'][frame.laneRoute]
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
      towards = frame.laneRoute > change.before ? 1 : -1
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
    out.put(label(frame.laneRoute), x, y + offset, w, h, arriving)
  }

  /** Over the drum, whether a branch went to a better route or a worse one. */
  private levelChange(frame: Frame, effects: Effects, time: number): void {
    const changed = effects.branchChanged
    if (!changed || time < changed.at || time - changed.at >= 1.392) return
    const t = time - changed.at
    const badge = this.picture(frame.laneRoute > changed.before ? 'branch/level_up.png' : 'branch/level_down.png').texture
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
    this.sign.put(badge, 376.5 - (264 * scale) / 2, LANE_TOP - 42 - (84 * scale) / 2, 264 * scale, 84 * scale, alpha)
  }

  /** The notes the core listed, the earliest on top, and their texts. */
  private drawNotes(frame: Frame, effects: Effects, time: number): void {
    const out = this.heads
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
    const moji: { frame: number; x: number; y: number; roll?: Shown }[] = []
    const text = (frame: number, x: number, y: number, roll?: Shown) => {
      if (frame >= 0) moji.push({ frame, x, y, roll })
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
        if (shown.hands) this.partner(atlas, shown, note.kind === Kind.BigKa, frame.face, time)
        else this.sprite(atlas, head(name, big), x - half, y - half)
        text(note.moji, x, y)
        continue
      }
      if (note.kind === Kind.Balloon || note.kind === Kind.Kusudama) {
        // A balloon waits at the judge while it is being hit; its counter up, it has lost its
        // tail and its text. The kusudama's ball takes the place of its note.
        if (time >= note.time) x = jx
        const counted = effects.balloon?.note === shown.index
        if (note.kind === Kind.Kusudama) {
          if (!shown.struck) {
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
      // The body from the head to under the tail, and the tail: both turned toward it, the head upright.
      const { towards, span, degrees } = rollTurn(shown.tailX - x, shown.tailY - y)
      const turn = (degrees * Math.PI) / 180
      const [dx, dy] = [towards * Math.cos(turn), towards * Math.sin(turn)]
      const body = atlas.strip(big ? 'RollBodyBig' : 'RollBodySmall')
      const length = span + ROLL_LAP
      if (body) out.turned(body, x + (dx * length) / 2, y + (dy * length) / 2, towards * length, NOTE_SIZE, degrees)
      const tail = atlas.sprite(big ? 'RollTailBig' : 'RollTailSmall')
      if (tail) out.turned(tail, shown.tailX + (dx * tail.width) / 2, shown.tailY + (dy * tail.width) / 2, towards * tail.width, NOTE_SIZE, degrees)
      this.sprite(atlas, head(big ? 'Note6' : 'Note5', big), x - half, y - half)
      text(note.moji, x, y, shown)
    }
    for (const { frame, x, y, roll } of moji) {
      const [texture, at] = [texts.sprite(`Moji${frame}`), y + MOJI_DROP]
      if (roll) {
        // A roll's text goes on along all of it (連打ーーっ!!): a strip from the head's text, as
        // long as the roll and its own width more, and the tail's text over its end. Both turn
        // with the roll; the head's stays upright.
        const strip = this.picture('notes/moji_drumroll_mid.png').texture
        const [across, down] = [roll.tailX - x, roll.tailY - y]
        const { towards, span, degrees } = rollTurn(across, down)
        const [length, turn] = [towards * span + strip.width, (degrees * Math.PI) / 180]
        this.texts.turned(strip, x + (Math.cos(turn) * length) / 2, at + (Math.sin(turn) * length) / 2, length, strip.height, degrees)
        if (texture) this.texts.at(texture, x - texture.width / 2, at - texture.height / 2)
        const tail = texts.sprite(`Moji${TAIL}`)
        if (tail) this.texts.turned(tail, roll.tailX, at + down, tail.width, tail.height, degrees)
      } else if (texture) this.texts.at(texture, x - texture.width / 2, at - texture.height / 2)
    }
  }

  /** A big note holding hands with the other seat's: its arms, and its face over them. */
  private partner(atlas: Sheet, shown: Shown, ka: boolean, face: number, time: number): void {
    const k = NOTE_SIZE / ARMS.frame
    const [left, top] = [shown.x - NOTE_SIZE / 2, shown.y - NOTE_SIZE / 2]
    const { cel, at } = arms(shown, time, this.layout.armsUp)
    const arm = atlas.sprite(`PartnerArm${cel}`)
    for (const [x, y] of at) if (arm) this.heads.put(arm, left + x * k, top + y * k, ARMS.w * k, ARMS.h * k * (this.layout.armsUp ? -1 : 1))
    const looks = shown.missedMs >= 0 ? 2 : face === 3 ? 1 : 0
    const head = atlas.sprite(`${ka ? 'PartnerKa' : 'PartnerDon'}${looks}`)
    if (head) this.heads.put(head, left, top, NOTE_SIZE, NOTE_SIZE)
  }

  /**
   * What is drawn over the lane's left end and above it: the cover with the difficulty, the drum,
   * the combo and the score; the judgment; the gauge. A Don holding a balloon stands over these.
   */
  private hud(frame: Frame, effects: Effects, time: number, now: number): void {
    const { front: out, layout } = this
    const [jx, jy] = [frame.judgeX, frame.judgeY]
    this.whole(layout.cover, 0, LANE_TOP)
    if (this.info.difficulty !== null) this.sprite(this.picture('lane/lane_difficulty.png'), `LaneDifficulty${this.info.difficulty}`, 29, LANE_TOP + layout.difficulty, 1, out)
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
      number(out, this.picture(sheet), frame.combo, (i, n) => 401 - n * 26 + i * 52 - 6, LANE_TOP + 58 - grown, 64, 80 + grown)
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
    this.placed(this.picture('lane/lane_score_cover.png').texture, 0, layout.scoreCover)
    const grown = effects.scoreChanged === null ? 0 : stretch(now - effects.scoreChanged)
    const digit = (i: number, n: number) => 255 - n * 30 + i * 30
    number(out, this.picture('lane/score_number.png'), frame.score, digit, LANE_TOP + layout.score - grown, 56, 64 + grown)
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
  }

  /** The combo's scroll in its 560 by 240 box: 2P's is a part of its picture, stretched to it. */
  private scroll(x: number, y: number, alpha: number): void {
    const { calledScroll, calledScrollPart } = this.layout
    const picture = this.picture(calledScroll)
    const [px, py, pw, ph] = calledScrollPart
    this.top.put(picture.part(px, py, pw, ph), x, y, 560, 240, alpha)
  }

  /**
   * What the game draws over the Don while it holds a balloon (its HUD and what is sorted above
   * it): the notes flying to the gauge, the combo called out, the balloon with its counter, the
   * drumroll's counter, the points added and a recorded press's timing.
   */
  private overlays(frame: Frame, effects: Effects, time: number, now: number, replay: boolean): void {
    const { top: out, layout } = this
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
        const [x, y] = arc(layout.arc, trail.progress(n), left.shiftX, left.shiftY)
        out.at(sparks.cell(Math.floor(age), 4, 16), x - 128, LANE_TOP + y - 128)
      }
    }
    for (const note of effects.flying) {
      const progress = Math.min(Math.max((time - note.start) / ARC_SECONDS, 0), 1)
      const [x, y] = arc(layout.arc, progress, note.shiftX, note.shiftY)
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
      const [x, y] = [layout.landed[0], LANE_TOP + layout.landed[1]]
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
      this.scroll(642 - 280, LANE_TOP - 144 - 120 + layout.called, alpha)
      const count = String(called.combo)
      const n = count.length
      let [scale, pitch, first, textX] = [1, 64, 204 - 32 * (n - 1), 392]
      if (n === 4) [scale, pitch, first, textX] = [0.85, 54, 134, 398]
      else if (n > 4) [scale, pitch, first, textX] = [(0.85 * 4) / n, (54 * 4) / n, 296 - ((54 * 4) / n) * (n - 1), 398]
      const [x, y] = [362, LANE_TOP - 196 + layout.called]
      const digits = this.picture(layout.calledDigits)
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
      // (The page's own play is judged at the moment of a press, which the frame's time can be behind.)
      const t = Math.max(time - balloon.last, 0)
      const shown = balloon.popped !== null ? t < 0.166 : time <= note.end
      if (shown) {
        const [dx, dy] = [jx - JUDGE_X, jy - JUDGE_Y + layout.balloon]
        const hits = frame.hitsOf(balloon.note)
        const body = this.picture('balloon/pop.png')
        const swollen = [0, 2, 3, 4, 5, 6][Math.min(Math.max(Math.floor((hits * 6) / Math.max(note.hits, 1)), 0), 5)]
        const [cell, alpha] = balloon.popped !== null ? [7, 1 - t / 0.166] : [swollen, 1]
        out.put(body.cell(cell, 3, 9), 645 + dx, LANE_TOP - 81 + dy, 384, 360, alpha)
        this.whole('balloon/bubble.png', 589 + dx, LANE_TOP - 253 + dy, alpha, out)
        const stretched = stretch(t)
        const left = (i: number, n: number) => 723 + dx - n * 32 + i * 64
        number(out, this.picture('drumroll_counter/counter.png'), note.hits - hits, left, LANE_TOP - 180 + dy - stretched, 77, 90 + stretched, alpha)
      }
    }
    // A drumroll's hits so far, in a fan over the drum; it goes a while after the last one.
    const roll = effects.roll
    if (roll && time - roll.last < 2.698) {
      const t = Math.max(time - roll.last, 0)
      const stretched = stretch(t)
      const alpha = curve(
        [
          [2.532, 1],
          [2.698, 0],
        ],
        t,
      )
      this.whole('drumroll_counter/bubble.png', 296, LANE_TOP + layout.rollBubble, alpha, out)
      number(out, this.picture('drumroll_counter/counter.png'), frame.hitsOf(roll.note), (i, n) => 520 - n * 40 + i * 80, LANE_TOP + layout.rollNumber - stretched, 96, 112 + stretched, alpha)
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
      number(out, this.picture('lane/score_number.png'), points, (i, n) => digit(i, n) + across, LANE_TOP + layout.added + up, 56, 64, alpha, 0xfe6600)
    }
    // How early or late a recorded play's last press was, over the drum (the game's TimingFeedback).
    const timing = replay ? effects.timing : null
    const timed = timing !== null && now - timing.at >= 0 && now - timing.at < 0.45
    this.timing.visible = timed
    if (timing && timed) {
      const text = `${timing.offset < 0 ? '-' : '+'}${Math.abs(timing.offset).toFixed(0)}ms`
      if (this.timing.text !== text) this.timing.text = text
      this.timing.style.fill = timing.offset < 0 ? 0x379bff : 0xff4b41
      this.timing.position.set(356, LANE_TOP + layout.timing)
    }
  }

  /**
   * The soul gauge beside the lane, as the game's SoulGaugeView lays it out: the empty cells (a
   * narrow picture whose three flat runs are stretched), red cells up to the clear cell, gold
   * ones from it, the クリア mark and 魂.
   */
  private gauge(frame: Frame, effects: Effects, time: number): void {
    const out = this.front
    const at = this.layout.gauge
    const clearCell = Math.round(frame.clearLine * GAUGE_CELLS)
    const shift = (clearCell - 30) * GAUGE_CELL
    // Sprite columns from..to, and how wide they are drawn; the runs keep 8 columns each, of
    // which the middle ones are read so that the neighbours do not bleed in.
    const empty = this.picture(at.empty.picture)
    let x = 720
    for (const [from, to, width] of [
      [0, 18, 18],
      [20, 24, 597 + shift],
      [26, 55, 29],
      [57, 61, 418 - shift],
      [63, 65, 2],
      [67, 71, 136],
    ]) {
      this.placed(empty.part(from, 0, to - from, empty.height), x, at.empty, width)
      x += width
    }
    const filled = cells(frame.gauge)
    const cellX = (cell: number) => GAUGE_LEFT + cell * GAUGE_CELL
    // A cell just lit fades in over the empty one.
    const lit = effects.cell
    const lighting = lit && lit.cell === filled && time - lit.at >= 0 && time - lit.at < 0.45 ? lit : null
    const solid = lighting ? filled - 1 : filled
    const bar = this.picture(at.red.picture).texture
    for (let cell = 0; cell < Math.min(solid, clearCell - 1); cell++) this.placed(bar, cellX(cell), at.red)
    if (frame.clear && !(lighting && filled === clearCell)) this.placed(this.picture('gauge/bar_clear_transition.png').texture, cellX(clearCell - 1), at.cap)
    const [upper, lower] = [this.picture('gauge/bar_clear_top.png').texture, this.picture('gauge/bar_clear_bottom.png').texture]
    for (let cell = clearCell; cell < solid; cell++) {
      this.placed(upper, cellX(cell), at.upper)
      this.placed(lower, cellX(cell), at.lower)
    }
    // A full gauge is a rainbow: eight pictures of 75 ms, each fading into the next.
    if (effects.fullSince !== null) {
      const t = Math.max(time - effects.fullSince, 0)
      const sheet = this.picture(frame.clearLine < 0.7 ? 'gauge/rainbow_easy.png' : frame.clearLine < 0.8 ? 'gauge/rainbow_normal.png' : 'gauge/rainbow_hard.png')
      const shown = Number.isFinite(t) ? Math.min(t / 0.45, 1) : 1
      const beat = Number.isFinite(t) ? t / 0.075 : time / 0.075
      const step = Math.floor(Math.abs(beat))
      const next = Math.abs(beat) - step
      this.placed(sheet.cell(step % 8, 1, 8), 731, at.rainbow, undefined, undefined, shown)
      this.placed(sheet.cell((step + 1) % 8, 1, 8), 731, at.rainbow, undefined, undefined, shown * next)
    }
    if (lighting) {
      const [name, place] =
        lighting.cell < clearCell
          ? [at.redFade.picture, at.redFade]
          : [lighting.cell === clearCell ? 'gauge/bar_clear_transition_fade.png' : 'gauge/bar_clear_fade.png', at.goldFade]
      this.placed(this.picture(name).texture, cellX(lighting.cell - 1), place, undefined, undefined, (time - lighting.at) / 0.45)
    }
    // The cell dividers: full height from the clear cell on, only their lower part before it.
    const tick = this.picture('gauge/tick.png')
    for (let cell = 0; cell <= GAUGE_CELLS; cell++) {
      const cut = cell >= clearCell ? 0 : 33
      const { y, flipped } = at.ticks
      this.placed(tick.part(0, cut, tick.width, tick.height - cut), 732 + cell * GAUGE_CELL, { y: flipped ? y : y + cut, flipped }, undefined, undefined, 0.68)
    }
    this.whole(frame.clear ? 'gauge/clear_ja.png' : 'gauge/clear_dark_ja.png', 1350 + shift, LANE_TOP + at.label)
    if (frame.full) {
      const fire = this.picture(`gauge/tamashii_fire/${Math.floor((((time / 0.05) % 8) + 8) % 8)}.png`)
      const side = fire.width * 0.75
      out.put(fire.texture, 1877 - side / 2, LANE_TOP + at.fire - side / 2, side, side)
    }
    this.whole(frame.clear ? 'gauge/tamashii.png' : 'gauge/tamashii_dark.png', 1790, LANE_TOP + at.soul)
    if (frame.full && ((time % 0.2) + 0.2) % 0.2 < 0.1) this.whole('gauge/tamashii_overlay.png', 1790, LANE_TOP + at.soul, 0.5)
  }

  destroy(): void {
    for (const layer of [this.low, this.level, this.notes, this.words, this.high, this.over]) layer.destroy({ children: true })
  }
}
