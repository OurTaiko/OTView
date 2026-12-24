// The game's play backdrop: the band over the lane, the scene under it, the dancers, the stand,
// the crowd of a full gauge and what a drumroll throws. Each is an `.otanim` of the game's
// `Resources/Stage`, fetched from the game's checkout; how they follow the play is the game's
// StageView, StageBandView, DancerTroupe and StageRendaView. Each part drawn is a mesh of four
// corners, turned and skewed as the file places them.

import { Container, Graphics, ImageSource, Mesh, MeshGeometry, Rectangle, Sprite, Texture } from 'pixi.js'
import { type Clip, type Otanim, type Playhead, frameAt, framesOf, readOtanim } from './otanim'
import { type StageChoice, type StageSource, type TroupeKind, troupeFiles } from './stage-files'
import type { Rect } from './painter'
import type { Seat } from './seat'

/** What the stage follows of the play. */
export type Follow = {
  /** Chart time in seconds. */
  time: number
  bpm: number
  clear: boolean
  full: boolean
  /** Six misses in a row: the band over the lane darkens. */
  dark: boolean
  /** Gauge as a fraction of its clear line (gauge / clearThreshold). */
  gauge: number
}

/** The parts of a backdrop, in the order their files are listed: what is seen first comes first. */
const HEADER = 0
const SCENE = 1
const FOOTER = 2
const DANCERS = 3
const CLEAR = 8
const CROWD = 9
const THROWN = 10
/** The characters a chart's own backdrop brings out at each judgment, in the band over the lane. */
const CHIBI = 11
/** 2P's own band and what its drumrolls throw, in a play of two. */
const HEADER_2P = 12
const THROWN_2P = 13
const FILES = 14

/** Back to front. */
const ORDER = [HEADER, HEADER_2P, CHIBI, SCENE, CLEAR, THROWN, THROWN_2P, DANCERS, DANCERS + 1, DANCERS + 2, DANCERS + 3, DANCERS + 4, FOOTER, CROWD]

const UPPER: Rect = { x: 0, y: 0, w: 1920, h: 276 }
const LOWER: Rect = { x: 0, y: 540, w: 1920, h: 540 }
const SCREEN: Rect = { x: 0, y: 0, w: 1920, h: 1080 }

/**
 * A seat's part of it: its band, and where what its drumrolls throw is laid. In a play of two that is
 * moved so that what starts in the lower half of its files starts on the seat's band, and is cut
 * to the seat's half of the picture.
 */
type Half = { header: number; thrown: number; band: Rect; moved: number; cut: Rect | null }
const ALONE: readonly Half[] = [{ header: HEADER, thrown: THROWN, band: UPPER, moved: 0, cut: null }]
const TOGETHER: readonly Half[] = [
  { header: HEADER, thrown: THROWN, band: UPPER, moved: -642, cut: { x: 0, y: 0, w: 1920, h: 540 } },
  { header: HEADER_2P, thrown: THROWN_2P, band: { x: 0, y: 804, w: 1920, h: 276 }, moved: 162, cut: LOWER },
]
/** A band's change of state takes this long; a player missing notes plays under a darker one. */
const FADE = 0.25
const DARK = 0.55

/** The files of a set of the game's catalog, in their slots; none for no backdrop. */
function filesOf(choice: StageChoice): [number, string][] {
  const files: [number, string][] = []
  for (const [slot, part] of [[HEADER, 'header'], [SCENE, 'scene'], [FOOTER, 'footer'],
    [CLEAR, 'clear'], [CROWD, 'crowd'], [THROWN, 'renda'], [CHIBI, 'chibi']] as const) {
    if (choice[part]) files.push([slot, `${part}/${choice[part]}`])
  }
  if (choice.dancers) {
    troupeFiles(choice.dancers, choice.troupe).forEach((file, i) => files.push([DANCERS + i, file]))
  }
  return files
}

async function pictureOf(file: Otanim): Promise<Texture> {
  const blob = new Blob([file.picture], { type: 'image/png' })
  // A picture whose colours are already multiplied is kept as it is, and not multiplied again.
  const bitmap = await (file.premultiplied ? createImageBitmap(blob, { premultiplyAlpha: 'none' }) : createImageBitmap(blob))
  const alphaMode = file.premultiplied ? 'premultiplied-alpha' : 'premultiply-alpha-on-upload'
  return new Texture({ source: new ImageSource({ resource: bitmap, alphaMode }) })
}

/** How a part's light meets what is behind it; multiply is drawn as normal. */
const BLENDS = ['normal', 'add', 'normal', 'screen'] as const

/** Every part is two triangles from its first corner. */
const TRIANGLES = new Uint32Array([0, 1, 2, 0, 2, 3])

/** One part on screen: a mesh of its four corners, and the part whose places on the picture it has. */
type Quad = { mesh: Mesh<MeshGeometry>; part: number }

const playhead: Playhead = { frame: 0, next: 0, towards: 0 }
const corners = new Float32Array(8)

/**
 * One file and what it has on screen. As the painter's sprites, its meshes are kept from frame
 * to frame: the n-th part drawn is the n-th mesh.
 */
class Layer {
  readonly view = new Container()
  private readonly quads: Quad[] = []
  private used = 0
  private readonly found = new Map<string, Clip[]>()
  /** The dancers' one clip. */
  readonly rig: Clip | null

  constructor(
    readonly file: Otanim,
    readonly texture: Texture,
  ) {
    this.rig = file.clips.find((clip) => clip.name === 'rig') ?? null
  }

  begin(): void {
    this.used = 0
  }

  /** Hides what the last frame drew and this one did not. */
  end(): void {
    for (let i = this.used; i < this.quads.length && this.quads[i].mesh.visible; i++) this.quads[i].mesh.visible = false
  }

  /** The clips of a name, and of that name with `_` and more after it. */
  named(name: string): Clip[] {
    let clips = this.found.get(name)
    if (!clips) {
      clips = this.file.clips.filter((clip) => clip.name === name || clip.name.startsWith(`${name}_`))
      this.found.set(name, clips)
    }
    return clips
  }

  /** Draws every clip of a name at `seconds`. */
  drawNamed(name: string, seconds: number, area: Rect, alpha: number): void {
    for (const clip of this.named(name)) this.draw(clip, seconds, area, alpha)
  }

  /** Draws a clip at `seconds` with the file's view laid on `area`. */
  draw(clip: Clip, seconds: number, area: Rect, alpha: number): void {
    const { frame, next, towards } = frameAt(clip, seconds, playhead)
    this.drawFrames(clip, frame, next, towards, area, alpha)
  }

  drawFrames(clip: Clip, frame: number, next: number, towards: number, area: Rect, alpha: number): void {
    if (alpha <= 0) return
    const { view, unit } = this.file
    const scaleX = area.w / (view[2] - view[0])
    const scaleY = area.h / (view[3] - view[1])
    // A corner at (x, y) steps of the file, y up, is at (left + x · stepX, top − y · stepY).
    const stepX = unit * scaleX
    const stepY = unit * scaleY
    const left = area.x - view[0] * scaleX
    const top = area.y + view[3] * scaleY
    const { frames, part, alpha: opaque, at } = clip
    const from = frames[frame]
    const to = frames[frame + 1]
    const laterFrom = frames[next]
    const laterTo = frames[next + 1]
    for (let drawn = from; drawn < to; drawn++) {
      const index = part[drawn]
      // The same part a frame later, nearly always in the same place of the list.
      let later = -1
      if (towards > 0) {
        later = laterFrom + (drawn - from)
        if (later >= laterTo || part[later] !== index) {
          later = laterFrom
          while (later < laterTo && part[later] !== index) later += 1
          if (later >= laterTo) later = -1
        }
      }
      let opacity = opaque[drawn]
      if (later >= 0) opacity += (opaque[later] - opacity) * towards
      opacity = (opacity / 255) * alpha
      let minX = Infinity
      let maxX = -Infinity
      let minY = Infinity
      let maxY = -Infinity
      for (let i = 0; i < 8; i += 2) {
        let x = at[8 * drawn + i]
        let y = at[8 * drawn + i + 1]
        if (later >= 0) {
          x += (at[8 * later + i] - x) * towards
          y += (at[8 * later + i + 1] - y) * towards
        }
        x = left + x * stepX
        y = top - y * stepY
        corners[i] = x
        corners[i + 1] = y
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
      // What is off the band is under the lane or off the screen.
      if (opacity <= 0 || maxX - minX <= 0 || maxY - minY <= 0 || maxX <= area.x || minX >= area.x + area.w || maxY <= area.y || minY >= area.y + area.h) continue
      this.put(index, opacity)
    }
  }

  /** The next mesh, as the part `index` with its corners at `corners`. */
  private put(index: number, opacity: number): void {
    let quad = this.quads[this.used]
    if (!quad) {
      const geometry = new MeshGeometry({ positions: new Float32Array(8), uvs: new Float32Array(8), indices: TRIANGLES })
      quad = { mesh: new Mesh({ geometry, texture: this.texture }), part: -1 }
      this.quads.push(quad)
      this.view.addChild(quad.mesh)
    }
    this.used += 1
    const { mesh } = quad
    const { geometry } = mesh
    if (quad.part !== index) {
      const part = this.file.parts[index]
      quad.part = index
      geometry.uvs.set(part.uv)
      geometry.getBuffer('aUV').update()
      mesh.blendMode = BLENDS[part.blend] ?? 'normal'
    }
    // Most of a band stands still from one frame to the next: only what moved is sent again.
    const { positions } = geometry
    let moved = false
    for (let i = 0; i < 8; i++) {
      if (positions[i] !== corners[i]) {
        positions[i] = corners[i]
        moved = true
      }
    }
    if (moved) geometry.getBuffer('aPosition').update()
    mesh.alpha = Math.min(opacity, 1)
    mesh.visible = true
  }

  destroy(): void {
    for (const { mesh } of this.quads) {
      const { geometry } = mesh
      mesh.destroy()
      geometry.destroy(true)
    }
    this.quads.length = 0
    this.view.destroy({ children: true })
    // (Both seats' may be of one file.)
    if (this.texture.destroyed) return
    const { resource } = this.texture.source
    this.texture.destroy(true)
    if (resource instanceof ImageBitmap) resource.close()
  }
}

/** Something a drumroll's hit threw: its clip, its start on the bands' clock, how far from its place. */
type Thrown = { clip: Clip; at: number; x: number; y: number }
/** A character out for a judgment, its clip going at `rate` times its speed. */
type Out = { clip: Clip; at: number; rate: number }

const clamp = (value: number, low: number, high: number): number => Math.min(Math.max(value, low), high)

/** A file as a layer, or null where there is none to read (`bytes` is null) or it cannot be read, which is told of. */
async function layerOf(name: string, bytes: Promise<Uint8Array<ArrayBuffer> | null>): Promise<Layer | null> {
  try {
    const had = await bytes
    if (!had) return null
    const file = await readOtanim(had)
    return new Layer(file, await pictureOf(file))
  } catch (error) {
    // (Stopped with the player: nothing is amiss.)
    if (!(error instanceof DOMException && error.name === 'AbortError')) console.warn(`backdrop ${name}:`, error)
    return null
  }
}

export class Backdrop {
  /** Everything it draws, in the 1920×1080 design, back to front. */
  readonly view = new Container({ eventMode: 'none', interactiveChildren: false })
  private readonly files: (Layer | null)[] = Array.from({ length: FILES }, () => null)
  /** A dot of each file's picture, see `warm`. */
  private readonly dots: Sprite[] = []
  private troupe: Troupe
  /** The bands' own clock, and when it last moved. */
  private seconds = 0
  private shown: number | null = null
  private clearFrom = 0
  /** Each seat's band: how much of its clear clip is there, how light it is, and what was thrown over it. */
  private readonly bands: { clear: number; shade: number; thrown: Thrown[] }[]
  private readonly crowd = { full: false, beats: 0, out: false }
  private readonly out: Out[] = []
  private picks = 0
  /** Where a thrown thing's file is laid: the screen, moved by its scatter. */
  private readonly spot: Rect = { ...SCREEN }

  /** A chart's picture is in the place of the header, its characters and the scene: the rest is drawn over it. */
  covered = false

  private constructor(
    private readonly choice: StageChoice,
    private readonly halves: readonly Half[],
  ) {
    this.troupe = new Troupe(choice.troupe)
    this.bands = halves.map(() => ({ clear: 0, shade: 1, thrown: [] }))
  }

  /**
   * Fetches a set of the game's catalog from where the stage's files are: `practice`, `dojo`,
   * `tutorial`, `none` for no backdrop, anything else the common one, or the one the chart asks
   * for (`preset`). A file that cannot be read is left out. `two`: a play of two's, which has a band
   * and what is thrown for each seat and nothing else.
   */
  static async load(source: StageSource, set = 'common', preset?: string, two = false, leadFirst = false): Promise<Backdrop> {
    const choice = set === 'none' ? {}
      : set === 'practice' || set === 'dojo' || set === 'tutorial' ? { header: set, scene: set }
      : await source.choose(preset, two, leadFirst)
    const backdrop = new Backdrop(choice, two ? TOGETHER : ALONE)
    // 2P's own header where the set has one, else the same.
    const own = two && choice.header ? layerOf(`header/${choice.header}_2p`, source(`header/${choice.header}_2p`).catch(() => null)) : null
    await Promise.all(
      filesOf(choice).map(async ([slot, name]) => {
        backdrop.files[slot] = await layerOf(name, source(name))
      }),
    )
    if (two) backdrop.second(await own)
    backdrop.warm()
    for (const slot of ORDER) {
      const layer = backdrop.files[slot]
      if (layer) backdrop.view.addChild(layer.view)
    }
    return backdrop
  }

  /** 2P's layers: its header, and what its drumrolls throw, over its own half. */
  private second(own: Layer | null): void {
    const { files } = this
    const again = (layer: Layer | null) => layer && new Layer(layer.file, layer.texture)
    files[HEADER_2P] = own ?? again(files[HEADER])
    files[THROWN_2P] = again(files[THROWN])
    for (const { thrown, cut } of this.halves) {
      const view = files[thrown]?.view
      if (view && cut) view.mask = view.addChild(new Graphics().rect(cut.x, cut.y, cut.w, cut.h).fill(0xffffff))
    }
  }

  /**
   * The pictures not drawn from the start (the clear's, the crowd's, what is thrown) are drawn
   * as one dot each under everything, too faint to see, so that they are on the GPU before the
   * play needs them and are not taken off it for going unused.
   */
  private warm(): void {
    for (const layer of this.files) {
      if (!layer) continue
      const dot = new Sprite(new Texture({ source: layer.texture.source, frame: new Rectangle(0, 0, 1, 1) }))
      dot.alpha = 0.01
      this.dots.push(dot)
      this.view.addChild(dot)
    }
  }

  /** A play starts over: the dancers hop in again and the bands are as they were. */
  restart(): void {
    this.troupe = new Troupe(this.choice.troupe)
    for (const { thrown } of this.bands) thrown.length = 0
    this.out.length = 0
  }

  /** A note of 1P's was judged: one of the characters of the chart's own backdrop comes out for it. */
  judged(missed: boolean, bpm: number): void {
    const layer = this.files[CHIBI]
    if (!layer) return
    const clips = layer.named(missed ? 'bad' : 'good')
    if (clips.length === 0) return
    this.out.push({ clip: clips[this.pick() % clips.length], at: this.seconds, rate: Math.abs(bpm) > 0 ? Math.abs(bpm) / 120 : 1 })
  }

  /** A seat's drumroll hit throws one of the file's clips. */
  throw(seat: Seat): void {
    const layer = this.files[THROWN]
    const band = this.bands[seat - 1]
    if (!band || !layer || layer.file.clips.length === 0) return
    const { clips } = layer.file
    const clip = clips[this.pick() % clips.length]
    const [width, height] = this.choice.scatter ?? [375, 15]
    const x = this.spread(width)
    const y = this.spread(height)
    band.thrown.push({ clip, at: this.seconds, x, y })
  }

  /** Any scatter does: xorshift from a fixed seed. */
  private pick(): number {
    let value = Math.imul(Math.max(this.picks, 1), 0x9e3779b9) | 1
    value ^= value << 13
    value ^= value >>> 17
    value ^= value << 5
    this.picks = (this.picks + 1) >>> 0
    return value >>> 8
  }

  private spread(by: number): number {
    return ((this.pick() % 2001) / 1000) * by - by
  }

  /**
   * Moves everything on to `now`, seconds of a clock that only runs while the play does, and
   * shows what stands behind the lanes. `players`: the seats', 1P first, whom everything but 2P's
   * own band follows. Returns how light each seat's band is: 1, or less under a player missing
   * notes (the caller lays the dark over it; the header is what goes dark, so not a picture).
   */
  draw(now: number, players: readonly [Follow, ...Follow[]]): { shade: number; area: Rect }[] {
    const [follow] = players
    const step = clamp(now - (this.shown ?? now), 0, 1)
    this.shown = now
    this.seconds += step
    const change = step / FADE
    if (follow.clear && this.bands[0].clear <= 0) this.clearFrom = this.seconds
    this.bands.forEach((band, i) => {
      const { dark, clear } = players[i] ?? follow
      band.shade += clamp((dark ? DARK : 1) - band.shade, -change * (1 - DARK), change * (1 - DARK))
      band.clear = clamp(band.clear + (clear ? change : -change), 0, 1)
    })
    const { seconds, covered, files, halves, bands } = this
    const clearAlpha = bands[0].clear
    for (const layer of files) layer?.begin()

    halves.forEach(({ header: slot, band }, i) => {
      const header = files[slot]
      if (!header || covered) return
      const cleared = bands[i].clear
      // A header's clear clip runs in step with its normal one, which it covers when it is all there.
      if (header.named('clear').length === 0 || cleared < 1) header.drawNamed('normal', seconds, band, 1)
      header.drawNamed('clear', seconds, band, cleared)
      header.drawNamed('top', seconds, band, 1)
    })
    const characters = files[CHIBI]
    if (characters) {
      let kept = 0
      for (const one of this.out) if ((seconds - one.at) * one.rate <= framesOf(one.clip) / one.clip.fps) this.out[kept++] = one
      this.out.length = kept
      if (!covered) for (const one of this.out) characters.draw(one.clip, (seconds - one.at) * one.rate, UPPER, 1)
    }
    const clear = files[CLEAR]
    if (!covered) {
      if (!clear || clearAlpha < 1) files[SCENE]?.drawNamed('normal', seconds, LOWER, 1)
      clear?.drawNamed('clear', seconds - this.clearFrom, LOWER, clearAlpha)
    }
    halves.forEach(({ thrown: slot, moved }, i) => {
      const thrower = files[slot]
      if (!thrower) return
      const { thrown } = bands[i]
      let kept = 0
      for (const one of thrown) if (seconds - one.at <= framesOf(one.clip) / one.clip.fps) thrown[kept++] = one
      thrown.length = kept
      for (const one of thrown) {
        this.spot.x = one.x
        this.spot.y = one.y + moved
        thrower.draw(one.clip, seconds - one.at, this.spot, 1)
      }
    })
    this.troupe.follow(follow)
    // The rig's frames are pictures of their own: none is eased into the next.
    for (let slot = 0; slot < 5; slot++) {
      const dancer = files[DANCERS + slot]
      const leave = this.choice.troupe?.leaveEach?.[slot] ?? this.choice.leave
      const frame = this.troupe.frameOf(slot, leave, dancer?.rig ? framesOf(dancer.rig) : undefined)
      if (dancer?.rig && frame >= 0) {
        const shown = Math.min(frame, framesOf(dancer.rig) - 1)
        dancer.drawFrames(dancer.rig, shown, shown, 0, SCREEN, 1)
      }
    }
    files[FOOTER]?.drawNamed('normal', seconds, LOWER, 1)
    const audience = files[CROWD]
    if (audience) {
      // Its clips count beats: up while the gauge is full, and down again once when it no longer is.
      const { crowd } = this
      if (follow.full !== crowd.full) {
        crowd.full = follow.full
        crowd.beats = 0
        crowd.out = true
      } else {
        crowd.beats += (step * follow.bpm) / 60
      }
      const clip = crowd.out ? audience.named(crowd.full ? 'full' : 'release')[0] : undefined
      if (clip) {
        crowd.out = crowd.full || crowd.beats <= (framesOf(clip) - 1) / clip.fps
        if (crowd.out) audience.draw(clip, crowd.beats, LOWER, 1)
      }
    }

    for (const layer of files) layer?.end()
    return bands.map(({ shade }, i) => ({ shade: covered ? 1 : shade, area: halves[i].band }))
  }

  destroy(): void {
    for (const dot of this.dots) dot.destroy({ texture: true })
    this.dots.length = 0
    for (const layer of this.files) layer?.destroy()
    this.files.fill(null)
    for (const { thrown } of this.bands) thrown.length = 0
    this.out.length = 0
    this.view.destroy()
  }
}

type Dancer = {
  state: 'away' | 'coming' | 'dancing' | 'going'
  /**
   * Coming: when its hop starts on the troupe's clock. Going: the clock's time when the
   * playhead reached the frame it leaves on, not a number until it has.
   */
  start: number
  /** The playhead's frame it lands on, or leaves on. */
  on: number
}

/**
 * The dancers (DancerTroupe.cs): one playhead of 40 frames a beat for all of them; they hop in to
 * land on a phrase and leave on one. Three open the play, a fourth comes at half the clear line
 * and the fifth with the clear. A chart's own troupe may be fewer, may open with its lead alone
 * and grow by the quarter of the clear line, or be one file that is all its dance.
 */
export class Troupe {
  static readonly BEAT = 40
  static readonly PHRASE = 80
  static readonly DANCE = 80
  static readonly LEAVE = 720
  static readonly FRAMES = 800
  static readonly MOVE = 0.5

  private readonly dancers: Dancer[] = Array.from({ length: 5 }, () => ({ state: 'away', start: 0, on: 0 }))
  private active = 0
  private now: number | null = null
  private clock = 0
  private frame = 0
  private rate = 0
  private readonly dance: number

  constructor(private readonly kind: TroupeKind = {}) {
    this.dance = kind.dance ?? Troupe.DANCE
  }

  /** How many are to be on stage. */
  private wanted(follow: Follow): number {
    const { movie, leadFirst, members = 5 } = this.kind
    if (movie) return 1
    const earned = leadFirst ? Math.trunc(4 * follow.gauge + 1) : Math.trunc(2 * follow.gauge + 3)
    return Math.min(follow.clear ? 5 : clamp(earned, leadFirst ? 1 : 3, 5), members)
  }

  follow(follow: Follow): void {
    const { MOVE } = Troupe
    const bpm = Math.abs(follow.bpm) > 0 ? Math.abs(follow.bpm) : 120
    this.rate = (bpm / 60) * Troupe.BEAT
    const opening = this.now === null
    const elapsed = Math.max(follow.time - (this.now ?? follow.time), 0)
    this.now = follow.time
    if (opening) this.frame = this.dance - MOVE * this.rate
    this.clock += elapsed
    this.frame += elapsed * this.rate
    for (const dancer of this.dancers) {
      if (dancer.state === 'coming' && this.frame >= dancer.on) {
        dancer.state = 'dancing'
      } else if (dancer.state === 'going' && this.frame >= dancer.on) {
        if (Number.isNaN(dancer.start)) dancer.start = this.clock - (this.frame - dancer.on) / this.rate
        if (this.clock - dancer.start >= MOVE) dancer.state = 'away'
      }
    }
    const count = this.wanted(follow)
    while (this.active < count) {
      const dancer = this.dancers[this.active]
      dancer.state = 'coming'
      dancer.on = this.phrase(this.frame + MOVE * this.rate - 1e-6)
      dancer.start = this.clock + (dancer.on - this.frame) / this.rate - MOVE
      this.active += 1
    }
    while (this.active > count) {
      this.active -= 1
      const dancer = this.dancers[this.active]
      if (dancer.state === 'coming') {
        // Earned and lost again before it landed: it never arrives.
        dancer.state = 'away'
      } else if (dancer.state === 'dancing') {
        dancer.state = 'going'
        dancer.start = Number.NaN
        dancer.on = this.phrase(this.frame)
      }
    }
  }

  /** The first frame at or after `frame` on which a phrase of the dance starts. */
  private phrase(frame: number): number {
    const { PHRASE } = Troupe
    return this.dance + Math.ceil((frame - this.dance) / PHRASE) * PHRASE
  }

  /** The frame of its file a dancer shows; -1 off the stage. */
  frameOf(slot: number, leave = Troupe.LEAVE, frames = Troupe.FRAMES): number {
    const { MOVE } = Troupe
    const { dance } = this
    const dancer = this.dancers[slot]
    // One file is no hop in and out: the whole of it goes round.
    if (this.kind.movie) return slot === 0 && this.active > 0 ? Math.floor(((this.frame % frames) + frames) % frames) : -1
    // How far through its hop it is, of 1.
    const hop = (this.clock - dancer.start) / MOVE
    let frame: number
    if (dancer.state === 'away') return -1
    if (dancer.state === 'coming') {
      if (this.clock < dancer.start || dance === 0) return -1
      frame = Math.min(Math.floor(dance * hop), dance - 1)
    } else if (dancer.state === 'going' && !Number.isNaN(dancer.start)) {
      frame = leave + Math.floor((frames - leave) * hop)
    } else {
      const span = leave - dance
      frame = dance + Math.floor((((this.frame - dance) % span) + span) % span)
    }
    return frame < frames ? Math.max(frame, 0) : -1
  }
}
