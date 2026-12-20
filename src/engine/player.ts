// The player without its buttons: a chart (and perhaps a recorded play of it) shown at whatever
// time the transport says, on one canvas. It knows nothing of the page around it; the controls
// in ../ui call what is public here.
//
// Back to front, as the game sorts them: the stage, the Don, the lane with the notes and the
// numbers, the Don again while it holds a balloon, the kusudama, and what the game's HUD has over
// all of these (the balloon and its counter, the notes flying to the gauge, the points added).

import { Application, Container } from 'pixi.js'
import { Backdrop } from './backdrop'
import { folderStage, publishedStage } from './stage-files'
import { Core, type ChartInfo, type Frame, type Result, type Side } from './core'
import { DonActor, type Don, type DonState } from './don'
import { Effects } from './effects'
import { DESIGN_H, DESIGN_W, type Fonts, LANE_TOP, Lane } from './lane'
import { Painter } from './painter'
import { Skin, comboVoice, sounds } from './skin'
import { Transport, type Volumes } from './transport'

export type PlayerOptions = {
  /**
   * Where the skin is fetched from (the package's `skin` folder, served as `${assets}skin/`), and
   * the stage too unless stageRoot says where that is; ends with a slash.
   */
  assets: string
  /** The page's fonts for what is written over the lane; without them a plain sans-serif. */
  fonts?: Fonts
  /**
   * The player's nameplate, made by the page (see nameplateFrame). It can also be given, changed
   * or taken away later with setNameplate; without one the lane has none.
   */
  nameplate?: HTMLElement | null
  /**
   * Where the published stage files are: the distribution root's `stage/otanim/` (an index.json
   * and the files it names), ending with a slash. Several roots holding the same files, a mirror
   * before the root it copies, are tried in turn. Without it the stage is `${assets}stage/`, plain
   * files as the game carries them.
   */
  stageRoot?: string | readonly string[]
  /** Nothing is heard and no audio is set up (a test run). */
  mute?: boolean
  /** Whether the stage behind the lane is shown. */
  stage?: boolean
  /**
   * The Don beside the lane, made and dressed by the page (see Don). It can also be given, changed
   * or taken away later with setDon; without one the lane is shown without a Don.
   */
  don?: Don | null
}

export type Chart = {
  /** The TJA file's text and the course of it to show. */
  text: string
  course: string
  /**
   * Of a chart for two, the seat's block to show; left out, or where the course has no such
   * block, the one the 1P seat plays.
   */
  side?: Side
  /** A recorded play of it, as the game writes them (JSON). */
  replay?: string | null
}

/** What the controls show; `time` is asked for every frame instead. */
export type PlayerState = {
  info: ChartInfo | null
  playing: boolean
  /** The play reached its end and stands there. */
  ended: boolean
  rate: number
  /** 0–2 for a fixed route, -1 for the chart's own conditions. */
  route: number
  /** The browser will not let the page be heard until it is clicked. */
  blocked: boolean
  /** What the whole play comes to (known from the start: the chart plays itself, or the play was recorded). */
  result: Result | null
}

/** The numbers of the frame last drawn, for the page's own panel. */
export type Stats = { fps: number; frameMs: number; sprites: number }

const RED = 0xa52c24
/** How long before the play's end (core.ts END_AFTER after its last note) the Don starts its cheer, in seconds. */
const CHEER_BEFORE_END = 1.2
/**
 * Where the lane has the player's nameplate, in the picture's 1920x1080: the game's (its NoteLane
 * prefab puts the 408x96 plate at -44, -161 of the lane, over the drum's left side; the plate's
 * art starts 42 in, at the picture's edge). An element given as the nameplate is laid over this
 * box and fills it, so the page draws the whole 408x96 plate into it.
 */
export const nameplateFrame = { x: -44, y: LANE_TOP + 161, width: 408, height: 96 } as const

/** A scrub this far ahead at most is played through, in steps this long (chart seconds). */
const SCRUB_THROUGH = 2
const SCRUB_STEP = 1 / 60

export class Player {
  private readonly scene = new Container()
  private readonly base = new Painter()
  private readonly shade = new Painter()
  private readonly behind = new Container()
  private readonly middle = new Container()
  private readonly front = new Container()
  private readonly transport: Transport
  private backdrop: Backdrop | null = null
  private don: DonActor | null = null
  private donShown = true
  private core: Core | null = null
  private lane: Lane | null = null
  private effects: Effects | null = null
  private last: Frame | null = null
  private route = -1
  private ended = false
  /** The Don was told the play is ending (once a play, until a seek). */
  private cheered = false
  private blocked = false
  private result: Result | null = null
  private dirty = true
  private raf = 0
  /** Real seconds that only pass while the play runs: the stage's clock and the numbers'. */
  private clock = 0
  private tickedAt = 0
  private drawnAt = 0
  private readonly listeners = new Set<() => void>()
  private readonly frameTimes: number[] = []
  private stats: Stats = { fps: 0, frameMs: 0, sprites: 0 }
  private destroyed = false
  private sized: ResizeObserver | null = null
  /** The box the page's nameplate is in. */
  private plate: HTMLElement | null = null

  private constructor(
    private readonly app: Application,
    private readonly skin: Skin,
    private readonly options: PlayerOptions,
  ) {
    this.transport = new Transport(options.mute ?? false)
    this.scene.addChild(this.base.view, this.behind, this.shade.view, this.middle, this.front)
    app.stage.addChild(this.scene)
  }

  /** Puts a canvas into `host` (which it fills) and fetches the skin. */
  static async create(host: HTMLElement, options: PlayerOptions): Promise<Player> {
    // The picture is 16:9 whatever the host's shape; what is left over stays black.
    const frame = document.createElement('div')
    frame.className = 'otp-frame'
    host.prepend(frame)
    const app = new Application()
    await app.init({
      resizeTo: frame,
      autoStart: false,
      antialias: false,
      autoDensity: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      backgroundColor: 0x000000,
      preference: 'webgl',
      powerPreference: 'high-performance',
    })
    app.canvas.classList.add('otp-canvas')
    frame.append(app.canvas)
    const skin = await Skin.load(options.assets)
    const player = new Player(app, skin, options)
    player.furnish()
    // Pixi follows the frame only when the window changes size; a page can give the player's box
    // another size without that (a side bar folding away), and what is laid over the picture
    // (the nameplate) follows the box at once.
    if (typeof ResizeObserver === 'function') {
      player.sized = new ResizeObserver(() => {
        app.resize()
        player.dirty = true
      })
      player.sized.observe(frame)
    }
    player.raf = requestAnimationFrame(player.frame)
    return player
  }

  /** The stage arrives when it arrives; the lane does not wait for it. */
  private furnish(): void {
    const { assets, stage = true, stageRoot, don } = this.options
    if (stage) {
      const roots = stageRoot === undefined ? [] : typeof stageRoot === 'string' ? [stageRoot] : stageRoot
      Backdrop.load(roots.length ? publishedStage(roots) : folderStage(`${assets}stage/`)).then(
        (backdrop) => {
          if (this.destroyed) return backdrop.destroy()
          this.backdrop = backdrop
          this.behind.addChildAt(backdrop.view, 0)
          this.dirty = true
        },
        (error: unknown) => console.warn('The stage could not be loaded.', error),
      )
    }
    if (don) this.setDon(don)
    if (this.options.nameplate) this.setNameplate(this.options.nameplate)
  }

  /**
   * The nameplate on the lane, or null for none: an element of the page's, laid over the picture
   * where the game has the plate (nameplateFrame) and scaled with it. It is the page's to draw
   * and to keep; the player only places it, and lets go of it when another comes or it is destroyed.
   */
  setNameplate(element: HTMLElement | null): void {
    this.plate?.remove()
    this.plate = null
    if (!element || this.destroyed) return
    const slot = document.createElement('div')
    slot.className = 'otp-nameplate'
    const { x, y, width, height } = nameplateFrame
    slot.style.left = `${(x / DESIGN_W) * 100}%`
    slot.style.top = `${(y / DESIGN_H) * 100}%`
    slot.style.width = `${(width / DESIGN_W) * 100}%`
    slot.style.height = `${(height / DESIGN_H) * 100}%`
    slot.append(element)
    this.app.canvas.parentElement?.append(slot)
    this.plate = slot
  }

  /**
   * The Don to stand beside the lane, or null for none. The one there before is let go of, not
   * disposed: a Don is its maker's.
   */
  setDon(don: Don | null): void {
    if (this.destroyed) return
    this.don?.destroy()
    this.don = null
    if (don) {
      const actor = new DonActor(don)
      this.don = actor
      actor.back.visible = actor.front.visible = this.donShown
      this.behind.addChild(actor.back)
      this.front.addChildAt(actor.front, 0)
      const state = this.donState()
      if (state) actor.reset(state)
    }
    this.dirty = true
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private changed(): void {
    for (const listener of this.listeners) listener()
  }

  get state(): PlayerState {
    return {
      info: this.core?.info ?? null,
      playing: this.transport.playing,
      ended: this.ended,
      rate: this.transport.rate,
      route: this.route,
      blocked: this.blocked,
      result: this.result,
    }
  }

  get time(): number {
    return this.transport.time
  }

  get begin(): number {
    return this.core?.info.begin ?? 0
  }

  get end(): number {
    return this.core?.info.end ?? 0
  }

  get audible(): boolean {
    return this.transport.audible
  }

  get numbers(): Stats {
    return this.stats
  }

  /** The last frame's play: score, combo and the rest. */
  get play(): Frame | null {
    return this.last
  }

  /** The bar lines' times on the route shown. */
  measures(): number[] {
    return this.core?.measures() ?? []
  }

  /** Shows a chart from its start, paused. Throws what the reader says if it cannot be read. */
  async open(chart: Chart): Promise<ChartInfo> {
    const core = await Core.open({ text: chart.text, course: chart.course, side: chart.side, replay: chart.replay, route: this.route })
    this.transport.pause()
    this.core?.dispose()
    this.lane?.destroy()
    this.core = core
    this.lane = new Lane(this.skin, core.info, this.options.fonts)
    this.middle.addChild(this.lane.view)
    this.front.addChild(this.lane.over)
    this.ended = false
    this.transport.setMusic(null)
    this.listen()
    this.settle(core.info.begin)
    this.backdrop?.restart()
    this.changed()
    return core.info
  }

  /** What the play will make heard goes to the transport, and the files of it are fetched. */
  private listen(): void {
    const core = this.core
    if (!core) return
    const heard = core.timeline()
    this.result = core.result()
    this.transport.setSounds(heard)
    if (!this.transport.audible) return
    const files = new Map<number, string>([
      [0, sounds.don],
      [1, sounds.ka],
      [2, sounds.balloon],
      [3, sounds.kusudama],
    ])
    for (const { sound } of heard) {
      const voice = sound >= 1000 ? comboVoice(sound - 1000) : null
      if (voice) files.set(sound, voice)
    }
    for (const [sound, file] of files) {
      fetch(this.skin.soundUrl(file))
        .then((response) => (response.ok ? response.arrayBuffer() : Promise.reject(new Error(file))))
        .then((bytes) => this.transport.decode(bytes))
        .then((buffer) => buffer && this.transport.setBuffer(sound, buffer))
        .catch(() => undefined)
    }
  }

  /** The song's bytes; false if the browser cannot read them as audio (or nothing is heard at all). */
  async setMusic(bytes: ArrayBuffer): Promise<boolean> {
    const buffer = await this.transport.decode(bytes)
    if (buffer) this.transport.setMusic(buffer)
    return buffer !== null
  }

  /** The play stands at a time with nothing moving. */
  private settle(time: number): void {
    const core = this.core
    if (!core) return
    core.seek(time)
    this.transport.move(time)
    this.last = core.frame(time)
    this.effects = new Effects(this.last)
    this.cheered = false
    const state = this.donState()
    if (state) this.don?.reset(state)
    this.dirty = true
  }

  private donState(): DonState | null {
    const { core, last: frame } = this
    if (!frame || !core) return null
    // The time and the beat are of the same moment, now: the frame is the last the play stepped
    // to, which a pause or a seek leaves a little behind.
    const time = Math.min(this.transport.time, core.info.end)
    return {
      time,
      beat: core.beatAt(time),
      bpm: Math.abs(frame.bpm),
      gogo: frame.gogo,
      clear: frame.clear,
      full: frame.full,
      combo: frame.combo,
    }
  }

  async start(): Promise<void> {
    if (!this.core || this.transport.playing) return
    if (this.ended) {
      this.ended = false
      this.settle(this.begin)
      this.backdrop?.restart()
    }
    const started = await this.transport.play()
    this.blocked = !started
    this.tickedAt = performance.now() / 1000
    this.changed()
  }

  pause(): void {
    if (!this.transport.playing) return
    this.transport.pause()
    this.dirty = true
    this.changed()
  }

  toggle(): void {
    if (this.transport.playing) this.pause()
    else void this.start()
  }

  /** To a chart time: the play is there as if it had been played up to it. */
  seek(time: number): void {
    if (!this.core) return
    const to = Math.min(Math.max(time, this.begin), this.end)
    const wasEnded = this.ended
    this.ended = false
    this.settle(to)
    if (to <= this.begin) this.backdrop?.restart()
    if (wasEnded) this.changed()
  }

  /**
   * To a chart time as the play is dragged along by hand (the wheel, a drag over the picture). A
   * little way forward of a paused play is played through, unheard, so the notes are struck and
   * fly as they pass the judge; the play's own clock goes on by as much, and stands again when
   * the hand does. Anything else (backward, far ahead, a running play) is a seek.
   */
  scrub(time: number): void {
    const core = this.core
    if (!core) return
    const to = Math.min(Math.max(time, this.begin), this.end)
    const from = this.transport.time
    if (this.transport.playing || this.ended || to <= from || to - from > SCRUB_THROUGH) return this.seek(to)
    const steps = Math.ceil((to - from) / SCRUB_STEP)
    for (let i = 1; i <= steps && !this.ended; i++) {
      const at = i === steps ? to : from + i * SCRUB_STEP
      this.clock += (at - this.transport.time) / this.transport.rate
      this.transport.move(at)
      this.advance()
    }
    this.dirty = true
  }

  /** How fast the play runs; the song's pitch goes with it. */
  setRate(rate: number): void {
    this.transport.move(this.transport.time, rate)
    this.changed()
  }

  /** A fixed route for a chart with branches (0–2), or -1 for its own conditions. A recorded play keeps its own. */
  setRoute(route: number): void {
    this.route = route
    const core = this.core
    if (!core || core.info.replay) return
    const time = this.transport.time
    core.retune(route, 1, time)
    this.listen()
    this.settle(time)
    this.changed()
  }

  /** How many times as far apart the notes are drawn. */
  setSpread(spread: number): void {
    this.core?.setSpread(spread)
    this.dirty = true
  }

  setVolumes(volumes: Partial<Volumes>, effectsOn?: boolean): void {
    this.transport.setVolumes(volumes, effectsOn)
  }

  /** Milliseconds the chart and its sounds are behind the song. */
  setLead(ms: number): void {
    this.transport.setLead(ms / 1000)
  }

  setVisible(part: 'stage' | 'don', shown: boolean): void {
    if (part === 'stage' && this.backdrop) this.backdrop.view.visible = shown
    if (part === 'don') {
      this.donShown = shown
      if (this.don) this.don.back.visible = this.don.front.visible = shown
    }
    this.dirty = true
  }

  /** The canvas changed size, or something else that needs a frame while paused. */
  redraw(): void {
    this.dirty = true
  }

  private readonly frame = (): void => {
    if (this.destroyed) return
    this.raf = requestAnimationFrame(this.frame)
    const real = performance.now() / 1000
    const playing = this.transport.playing
    // Paused, a frame is only drawn when something changed, and now and then for what is still
    // arriving (the stage, the Don).
    if (!playing && !this.dirty && real - this.drawnAt < 0.2) return
    const started = performance.now()
    if (playing) this.clock += Math.min(Math.max(real - this.tickedAt, 0), 0.1)
    this.tickedAt = real
    this.step()
    this.draw()
    this.app.renderer.render(this.app.stage)
    this.dirty = false
    this.measure(real, performance.now() - started)
    this.drawnAt = real
  }

  /** A running play is brought on to the transport's time. */
  private step(): void {
    if (this.transport.playing) this.advance()
  }

  /** Brings the play on to the transport's time: what was judged on the way is shown. */
  private advance(): void {
    const { core, effects } = this
    if (!core || !effects) return
    const over = this.transport.time >= core.info.end
    const time = Math.min(this.transport.time, core.info.end)
    const { judged, presses } = core.advance(time)
    const frame = core.frame(time)
    this.last = frame
    const now = this.clock
    for (const press of presses) effects.press(press, now)
    const state = this.donState()
    for (const event of judged) {
      const note = core.info.notes[event.note]
      effects.judge(event, note, frame, time, now, !core.info.replay)
      if (state && this.don) {
        this.don.judged({ judgment: event.judgment, missed: event.missed, kind: note.kind, hits: event.hits, needed: note.hits, end: note.end }, state)
      }
    }
    effects.follow(frame, time, now)
    if (effects.rolled > 0) {
      effects.rolled = 0
      this.backdrop?.throw()
    }
    // The Don goes by the chart's clock, which stops at the end: its cheer is started while
    // there is still time for it, once the last note is well behind.
    if (!this.cheered && time >= core.info.end - CHEER_BEFORE_END) {
      this.cheered = true
      const at = this.donState()
      if (at) this.don?.ending(frame.clear, frame.clear && frame.bad === 0, at)
    }
    if (over) {
      // The play stands at its end, as a video does.
      this.transport.pause()
      this.transport.move(core.info.end)
      this.ended = true
      this.changed()
    }
  }

  private draw(): void {
    const { width, height } = this.app.screen
    const scale = Math.min(width / DESIGN_W, height / DESIGN_H)
    this.scene.scale.set(scale)
    this.scene.position.set((width - DESIGN_W * scale) / 2, (height - DESIGN_H * scale) / 2)

    const { core, lane, effects, last } = this
    const time = core ? Math.min(this.transport.time, core.info.end) : 0
    this.base.begin()
    this.base.fill(0, 0, DESIGN_W, DESIGN_H, RED)
    this.base.end()
    let shade = 1
    if (this.backdrop) {
      shade = this.backdrop.draw(this.clock, {
        time,
        bpm: last ? last.bpm : 120,
        clear: last?.clear ?? false,
        full: last?.full ?? false,
        dark: effects?.dark ?? false,
        gauge: last ? last.gauge / last.clearLine : 0,
      })
    }
    this.shade.begin()
    if (shade < 1) this.shade.fill(0, 0, DESIGN_W, LANE_TOP, 0x000000, 1 - shade)
    this.shade.end()
    const state = this.donState()
    if (state) this.don?.update(state)
    if (core && lane && effects && last) lane.draw(last, effects, time, this.clock, core.info.replay)
  }

  private measure(real: number, spent: number): void {
    const times = this.frameTimes
    times.push(real)
    while (times.length > 1 && real - times[0] > 1) times.shift()
    const span = real - times[0]
    this.stats = { fps: span > 0 ? (times.length - 1) / span : 0, frameMs: spent, sprites: 0 }
  }

  destroy(): void {
    this.destroyed = true
    cancelAnimationFrame(this.raf)
    this.transport.destroy()
    this.core?.dispose()
    this.backdrop?.destroy()
    this.don?.destroy()
    this.sized?.disconnect()
    // The nameplate goes back to the page as it came: out of its box.
    this.plate?.replaceChildren()
    // the picture's box, which `create` put into the host
    const frame = this.app.canvas.parentElement
    this.app.destroy({ removeView: true }, { children: true })
    frame?.remove()
  }
}
