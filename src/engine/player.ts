// The player without its buttons: a chart (and perhaps a recorded play of it) shown at whatever
// time the transport says, on one canvas. It knows nothing of the page around it; the controls
// in ../ui call what is public here.
//
// Back to front, as the game sorts them: the stage, the Don, the lane with the notes and the
// numbers, the ending over the lane, the nameplate, the Don again while it holds a balloon, the
// kusudama, what the game's HUD has over all of these (the balloon and its counter, the notes
// flying to the gauge, the points added), and the score rank's badge.
//
// Over all of it, in a corner or instead of it, a recorded play's virtual hands (hands.ts).
//
// A play runs on past its end (the core's, END_AFTER after its last note) for as long as the
// ending of its crown takes, the song fading out under it, as the game's play scene does.
//
// A video of the play (exportVideo) is the same picture drawn frame by frame at the video's
// times rather than the screen's, and the same sounds mixed without being played.

import { Application, Container } from 'pixi.js'
import { Backdrop } from './backdrop'
import { folderStage, publishedStage } from './stage-files'
import { Core, type ChartInfo, type Frame, type Result, type Side } from './core'
import { DonActor, type Don, type DonState } from './don'
import { Effects } from './effects'
import { Ending, RankBadge, crownOf, endingHeard } from './finale'
import { HandsFigure, type Hands, type HandsMode, type HandsView } from './hands'
import { DESIGN_H, DESIGN_W, type Fonts, LANE_TOP, Lane } from './lane'
import { Painter } from './painter'
import { PlateFigure, type Nameplate } from './plate'
import { Skin, comboVoice, sounds } from './skin'
import { Transport, type Volumes } from './transport'
import { VideoWriter, type Video } from './video'

export { handsViews } from './hands'
export type { HandPress, Hands, HandsMode, HandsView } from './hands'
export { nameplateFrame } from './plate'
export type { Nameplate } from './plate'
export type { Video } from './video'

export type PlayerOptions = {
  /**
   * Where the skin is fetched from (the package's `skin` folder, served as `${assets}skin/`), and
   * the stage too unless distributionRoot says where that is; ends with a slash.
   */
  assets: string
  /** The page's fonts for what is written over the lane; without them a plain sans-serif. */
  fonts?: Fonts
  /**
   * The player's nameplate, drawn by the page (see Nameplate). It can also be given, changed or
   * taken away later with setNameplate; without one the lane has none.
   */
  nameplate?: Nameplate | null
  /**
   * Distribution root, e.g. https://distrib.ourtaiko.org/.
   * OTView resolves the catalog and stage files underneath it. Several roots holding the same files, a mirror
   * before the root it copies, are tried in turn. Without it the stage is `${assets}stage/`, plain
   * files as the game carries them.
   */
  distributionRoot?: string | readonly string[]
  /** Nothing is heard and no audio is set up (a test run). */
  mute?: boolean
  /** Whether the stage behind the lane is shown. */
  stage?: boolean
  /**
   * The Don beside the lane, made and dressed by the page (see Don). It can also be given, changed
   * or taken away later with setDon; without one the lane is shown without a Don.
   */
  don?: Don | null
  /**
   * Makes the virtual hands (`createHands` of `otview/hands`): asked once, when a recorded play is
   * first to be shown with them (setHands). They are the player's from then on, and go with it.
   * Without it there are none.
   */
  hands?: () => Promise<Hands>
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
  /** A video of it is being made (exportVideo): the play is not the page's to move meanwhile. */
  exporting: boolean
  rate: number
  /** 0–2 for a fixed route, -1 for the chart's own conditions. */
  route: number
  /** The browser will not let the page be heard until it is clicked. */
  blocked: boolean
  /** The play can be shown with virtual hands: it was recorded, and the page can make them. */
  hands: boolean
  /** What the whole play comes to (known from the start: the chart plays itself, or the play was recorded). */
  result: Result | null
}

/** The numbers of the frame last drawn, for the page's own panel. */
export type Stats = { fps: number; frameMs: number; sprites: number }

export type VideoOptions = {
  /** Pixels; 1920 by 1080 if left out. */
  width?: number
  height?: number
  /** Frames a second; 60 if left out. */
  fps?: number
  /** How far it has come, 0–1, after each frame. */
  onProgress?: (done: number) => void
  /** Stops making it: exportVideo then rejects with an AbortError. */
  signal?: AbortSignal
}

const RED = 0xa52c24
/** The sounds of the ending (in core's Sound numbers, after those of the play): its own, and its voice. */
const ENDING_SOUND = 4
const ENDING_VOICE = 5
/** How long a video waits for what is still arriving (the stage, the Don, fonts, sounds) before it starts without it. */
const VIDEO_WAIT_MS = 15000

/** A scrub this far ahead at most is played through, in steps this long (chart seconds). */
const SCRUB_THROUGH = 2
const SCRUB_STEP = 1 / 60

export class Player {
  private readonly scene = new Container()
  private readonly base = new Painter()
  private readonly shade = new Painter()
  private readonly behind = new Container()
  private readonly middle = new Container()
  private readonly plateLayer = new Container()
  private readonly front = new Container()
  private readonly endingLayer = new Container()
  private readonly rankLayer = new Container()
  /** Beside the scene, not in it: the scene is what the cabinet's screen shows. */
  private readonly handsLayer = new Container()
  private rank: RankBadge | null = null
  private ending: Ending | null = null
  private readonly transport: Transport
  private stageVisible = true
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
  private plate: PlateFigure | null = null
  /** The stage and the sounds while they are fetched: a video waits for them. */
  private staging: Promise<unknown> | null = null
  private hearing: Promise<unknown> | null = null
  /** A video is being made: the screen's frames are not drawn. */
  private exporting = false
  private hands: HandsFigure | null = null
  /** The hands while they are made (and after); null until they are first wanted, or if that failed. */
  private handsMade: Promise<void> | null = null
  private handsMode: HandsMode = 'off'
  private handsView: HandsView = 'player'

  private constructor(
    private readonly app: Application,
    private readonly skin: Skin,
    private readonly options: PlayerOptions,
  ) {
    this.transport = new Transport(options.mute ?? false)
    this.scene.addChild(this.base.view, this.behind, this.shade.view, this.middle, this.endingLayer, this.plateLayer, this.front, this.rankLayer)
    app.stage.addChild(this.scene, this.handsLayer)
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
    // another size without that (a side bar folding away).
    if (typeof ResizeObserver === 'function') {
      player.sized = new ResizeObserver(() => {
        if (player.exporting) return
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
    const { don, nameplate } = this.options
    if (don) this.setDon(don)
    if (nameplate) this.setNameplate(nameplate)
  }

  private drawStage(core: Core): void {
    const { assets, stage = true, distributionRoot } = this.options
    if (stage) {
      const roots = distributionRoot === undefined ? [] : typeof distributionRoot === 'string' ? [distributionRoot] : distributionRoot
      this.staging = Backdrop.load(roots.length ? publishedStage(roots) : folderStage(`${assets}stage/`)).then(
        (backdrop) => {
          if (this.destroyed || this.core !== core) return backdrop.destroy()
          this.backdrop?.destroy()
          backdrop.view.visible = this.stageVisible
          this.backdrop = backdrop
          this.behind.addChildAt(backdrop.view, 0)
          this.dirty = true
        },
        (error: unknown) => console.warn('The stage could not be loaded.', error),
      )
    }
  }

  /**
   * The nameplate on the lane, or null for none: drawn by the page (see Nameplate), shown where
   * the game has the plate (nameplateFrame). The one there before is let go of, not disposed: a
   * plate is its maker's.
   */
  setNameplate(plate: Nameplate | null): void {
    if (this.destroyed) return
    this.plate?.destroy()
    this.plate = null
    if (plate) {
      this.plate = new PlateFigure(plate, this.ratio)
      this.plateLayer.addChild(this.plate.view)
    }
    this.dirty = true
  }

  /** The renderer's pixels to a logical pixel of the stage. */
  private readonly ratio = (): number => this.app.renderer.resolution

  /**
   * The Don to stand beside the lane, or null for none. The one there before is let go of, not
   * disposed: a Don is its maker's.
   */
  setDon(don: Don | null): void {
    if (this.destroyed) return
    this.don?.destroy()
    this.don = null
    if (don) {
      const actor = new DonActor(don, this.ratio)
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
      exporting: this.exporting,
      rate: this.transport.rate,
      route: this.route,
      blocked: this.blocked,
      hands: this.options.hands !== undefined && (this.core?.info.replay ?? false),
      result: this.result,
    }
  }

  get time(): number {
    return this.transport.time
  }

  get begin(): number {
    return this.core?.info.begin ?? 0
  }

  /** Where the play stops: after its end, its ending (at the rate it runs). */
  get end(): number {
    const core = this.core
    return core ? core.info.end + (this.ending?.seconds ?? 0) * this.transport.rate : 0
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
    this.drawStage(core)
    this.lane = new Lane(this.skin, core.info, this.options.fonts)
    this.middle.addChild(this.lane.view)
    this.front.addChild(this.lane.over)
    this.rank?.destroy()
    this.rank = new RankBadge(this.skin, core.info.kiwami)
    this.rankLayer.addChild(this.rank.view)
    void this.rank.want()
    this.ending?.destroy()
    this.ending = null
    this.ended = false
    this.transport.setMusic(null)
    this.listen()
    this.settle(core.info.begin)
    this.backdrop?.restart()
    this.hands?.hands.play(core.presses())
    this.placeHands()
    this.changed()
    return core.info
  }

  /** What the play will make heard goes to the transport, and the files of it are fetched. */
  private listen(): void {
    const core = this.core
    if (!core) return
    const heard = core.timeline()
    this.result = core.result()
    // The ending of the crown the whole play comes to, its sound and voice at the play's end.
    const crown = this.result ? crownOf(this.result) : 'fail'
    if (this.ending?.crown !== crown) {
      this.ending?.destroy()
      this.ending = new Ending(this.skin, crown)
      this.endingLayer.addChild(this.ending.view)
      // Fetched now, behind everything else, so that it is there by the end.
      void this.ending.want()
    }
    const ending = endingHeard(crown)
    heard.push({ time: core.info.end, sound: ENDING_SOUND })
    if (ending.voice) heard.push({ time: core.info.end, sound: ENDING_VOICE })
    heard.sort((a, b) => a.time - b.time)
    this.transport.setSounds(heard)
    this.transport.setFade(core.info.end, this.end)
    if (!this.transport.audible) return
    const files = new Map<number, string>([
      [0, sounds.don],
      [1, sounds.ka],
      [2, sounds.balloon],
      [3, sounds.kusudama],
      [ENDING_SOUND, ending.sound],
    ])
    if (ending.voice) files.set(ENDING_VOICE, ending.voice)
    for (const { sound } of heard) {
      const voice = sound >= 1000 ? comboVoice(sound - 1000) : null
      if (voice) files.set(sound, voice)
    }
    const fetched = [...files].map(([sound, file]) =>
      fetch(this.skin.soundUrl(file))
        .then((response) => (response.ok ? response.arrayBuffer() : Promise.reject(new Error(file))))
        .then((bytes) => this.transport.decode(bytes))
        .then((buffer) => buffer && this.transport.setBuffer(sound, buffer))
        .catch(() => undefined),
    )
    this.hearing = Promise.all(fetched)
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
    this.rank?.reset(this.last.score)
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
    const time = Math.min(this.transport.time, this.end)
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
    if (!this.core || this.transport.playing || this.exporting) return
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
    if (!this.core || this.exporting) return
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
    if (!core || this.exporting) return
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
    if (this.exporting) return
    this.transport.move(this.transport.time, rate)
    if (this.core) this.transport.setFade(this.core.info.end, this.end)
    this.changed()
  }

  /** A fixed route for a chart with branches (0–2), or -1 for its own conditions. A recorded play keeps its own. */
  setRoute(route: number): void {
    if (this.exporting) return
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
    if (part === 'stage') {
      this.stageVisible = shown
      if (this.backdrop) this.backdrop.view.visible = shown
    }
    if (part === 'don') {
      this.donShown = shown
      if (this.don) this.don.back.visible = this.don.front.visible = shown
    }
    this.dirty = true
  }

  /**
   * How a recorded play's virtual hands are shown: not at all, in the picture's corner, or as the
   * whole picture with the lane on the cabinet's screen; and from where. A chart playing itself
   * has none (nothing says which hand strikes).
   */
  setHands(mode: HandsMode, view: HandsView = this.handsView): void {
    this.handsMode = mode
    this.handsView = view
    this.placeHands()
  }

  private placeHands(): void {
    const { core } = this
    const mode = core?.info.replay ? this.handsMode : 'off'
    this.hands?.setMode(mode, this.handsView)
    if (mode !== 'off') this.handsMade ??= this.makeHands()
    this.dirty = true
  }

  private async makeHands(): Promise<void> {
    if (!this.options.hands) return
    try {
      const hands = await this.options.hands()
      if (this.destroyed) return hands.dispose()
      this.hands = new HandsFigure(hands)
      this.handsLayer.addChild(this.hands.view)
      if (this.core) hands.play(this.core.presses())
      this.placeHands()
    } catch (error) {
      console.warn('The virtual hands could not be loaded; the play goes on without them.', error)
    }
  }

  /** The canvas changed size, or something else that needs a frame while paused. */
  redraw(): void {
    this.dirty = true
  }

  /** Whether this browser can make a video of the play (it has WebCodecs). */
  static get canExportVideo(): boolean {
    return VideoWriter.supported
  }

  /**
   * A video of the whole play, from its beginning to its end at the rate it is set to, as the
   * picture shows it (the stage, the Don and the nameplate as they are set now) and with what
   * would be heard (the volumes and the offset as set now; nothing muted). It is drawn frame by
   * frame, not recorded: it takes as long as the machine takes, and every frame is there. Meanwhile
   * the canvas shows the frames being made and the play cannot be moved; afterwards it stands
   * where it stood, paused. Rejects with 'VIDEO_UNSUPPORTED' where the browser cannot encode a
   * video, and with an AbortError when `signal` stops it.
   */
  async exportVideo(options: VideoOptions = {}): Promise<Video> {
    const core = this.core
    if (!core) throw new Error('NOT_LOADED')
    if (this.exporting) throw new Error('VIDEO_BUSY')
    const width = Math.max(2, Math.round((options.width ?? 1920) / 2) * 2)
    const height = Math.max(2, Math.round((options.height ?? 1080) / 2) * 2)
    const fps = options.fps ?? 60
    const { signal, onProgress } = options
    const rate = this.transport.rate
    const from = core.info.begin
    const to = this.end
    const stood = this.transport.time
    this.pause()
    this.exporting = true
    this.changed()
    const app = this.app
    const box = app.canvas.parentElement
    const resolution = app.renderer.resolution
    let writer: VideoWriter | null = null
    // Stopped by the page, or the player has another chart now or is gone.
    const stopped = () => {
      if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new DOMException('The video was stopped.', 'AbortError')
      if (this.destroyed || this.core !== core) throw new DOMException('The video was stopped.', 'AbortError')
    }
    try {
      await this.readyForVideo(signal)
      stopped()
      const audio = await this.transport.render(from, to, rate)
      stopped()
      // The canvas is the video's size while it is made; on the page it still fills its box.
      ;(app as unknown as { resizeTo: HTMLElement | null }).resizeTo = null
      app.renderer.resize(width, height, 1)
      app.canvas.style.width = app.canvas.style.height = '100%'
      writer = await VideoWriter.open(app.canvas, width, height, fps, audio)
      this.ended = false
      this.settle(from)
      this.backdrop?.restart()
      const frames = Math.max(1, Math.ceil(((to - from) / rate) * fps))
      for (let i = 0; i <= frames; i++) {
        stopped()
        if (i > 0) {
          // The play's own clock is real seconds: a video's.
          this.clock += 1 / fps
          this.transport.move(Math.min(from + (i / fps) * rate, to))
          this.advance()
        }
        this.draw(true)
        this.render()
        await writer.frame(i / fps, 1 / fps)
        onProgress?.((i + 1) / (frames + 1))
      }
      return await writer.finish((frames + 1) / fps)
    } catch (error) {
      await writer?.cancel()
      throw error
    } finally {
      if (!this.destroyed) {
        if (box) {
          app.renderer.resize(box.clientWidth, box.clientHeight, resolution)
          ;(app as unknown as { resizeTo: HTMLElement | null }).resizeTo = box
        }
        this.exporting = false
        if (this.core === core) {
          this.ended = false
          this.settle(stood)
        }
        this.dirty = true
        this.changed()
      }
    }
  }

  /** Waits for what is still arriving (fonts, the stage, sounds, the Don, the nameplate), a while at most. */
  private async readyForVideo(signal?: AbortSignal): Promise<void> {
    const started = performance.now()
    const until = (check: () => boolean) =>
      new Promise<void>((resolve) => {
        const look = () => (check() || signal?.aborted || performance.now() - started > VIDEO_WAIT_MS ? resolve() : setTimeout(look, 100))
        look()
      })
    const waits: Promise<unknown>[] = []
    if (this.lane) waits.push(this.lane.fontsLoaded())
    if (this.staging) waits.push(this.staging)
    if (this.hearing) waits.push(this.hearing)
    if (this.don && this.donShown) waits.push(until(() => this.don?.ready ?? true))
    if (this.plate) waits.push(until(() => this.plate?.ready ?? true))
    if (this.handsMade && this.core?.info.replay && this.handsMode !== 'off') waits.push(this.handsMade)
    if (this.rank) waits.push(this.rank.want())
    if (this.ending) waits.push(this.ending.want())
    await Promise.race([Promise.all(waits), until(() => false)])
  }

  private readonly frame = (): void => {
    if (this.destroyed) return
    this.raf = requestAnimationFrame(this.frame)
    if (this.exporting) return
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
    this.render()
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
    const end = this.end
    const over = this.transport.time >= end
    const time = Math.min(this.transport.time, end)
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
    this.rank?.follow(frame.score, now)
    if (effects.rolled > 0) {
      effects.rolled = 0
      this.backdrop?.throw()
    }
    // At the play's end, as the ending starts (DonLaneDriver.OnEnding).
    if (!this.cheered && time >= core.info.end) {
      this.cheered = true
      const at = this.donState()
      if (at) this.don?.ending(frame.clear, frame.clear && frame.bad === 0, at)
    }
    if (over) {
      // The play stands at its end, as a video does.
      this.transport.pause()
      this.transport.move(end)
      this.ended = true
      this.changed()
    }
  }

  /** `video`: a frame of a video, for which everything is drawn as it is now, whatever the page's clock. */
  private draw(video = false): void {
    const { width, height } = this.app.screen
    const scale = Math.min(width / DESIGN_W, height / DESIGN_H)
    this.scene.scale.set(scale)
    this.scene.position.set((width - DESIGN_W * scale) / 2, (height - DESIGN_H * scale) / 2)

    const { core, lane, effects, last } = this
    const time = core ? Math.min(this.transport.time, this.end) : 0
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
    if (state) this.don?.update(state, video)
    if (core && lane && effects && last) lane.draw(last, effects, time, this.clock, core.info.replay)
    this.plate?.frame(core ? Math.max(time - core.info.begin, 0) : 0, video)
    // The ending runs in real seconds, as the game's does, whatever the rate.
    if (core) this.ending?.draw((time - core.info.end) / this.transport.rate)
    this.rank?.draw(this.clock)
  }

  /**
   * The picture onto the canvas. With the hands it is made twice where the cabinet's screen is in
   * sight: the lane alone, which the screen shows (read off the canvas at once, while it still
   * holds it), then the picture with the hands in it.
   */
  private render(): void {
    const { app, hands, core } = this
    if (hands && core && hands.view.visible) {
      const { x, y } = this.scene.position
      const scale = this.scene.scale.x
      this.handsLayer.position.set(x, y)
      this.handsLayer.scale.set(scale)
      let screen: HTMLCanvasElement | null = null
      this.scene.visible = true
      if (hands.hands.showsScreen) {
        this.handsLayer.visible = false
        app.renderer.render(app.stage)
        this.handsLayer.visible = true
        screen = app.canvas
      }
      hands.draw(Math.min(this.transport.time, this.end), scale * this.ratio(), screen)
      // Under the hands filling the picture nothing of the scene is seen.
      this.scene.visible = !hands.fills
    } else this.scene.visible = true
    app.renderer.render(app.stage)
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
    this.plate?.destroy()
    this.hands?.destroy()
    this.sized?.disconnect()
    // the picture's box, which `create` put into the host
    const frame = this.app.canvas.parentElement
    this.app.destroy({ removeView: true }, { children: true })
    frame?.remove()
  }
}
