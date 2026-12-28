// The player without its buttons: a chart (and perhaps a recorded play of it) shown at whatever
// time the transport says, on one canvas. It knows nothing of the page around it; the controls
// in ../ui call what is public here.
//
// Back to front, as the game sorts them: the stage, the Don, the lane with the notes and the
// numbers, the ending over the lane, the nameplate, the Don again while it holds a balloon, the
// kusudama, what the game's HUD has over all of these (the balloon and its counter, the notes
// flying to the gauge, the points added), the score rank's badge, and the lyrics. A chart's
// own background, its movie or its picture, is under the stage and takes the place of all of it or of some.
//
// Two may play together (Chart.second): each seat then has all of its own (seat-view.ts), 2P's
// lane under 1P's, and one song, one clock and one kusudama are for both.
//
// Over all of it, in a corner or instead of it, a recorded play's virtual hands (hands.ts).
//
// A play runs on past its end (the core's, END_AFTER after its last note) for as long as the
// ending of its crown takes, the song fading out under it, as the game's play scene does.
//
// For an editor: another chart can take the place of the one shown without the play noticing
// (replace), and a play the page judges itself can be shown instead of the chart playing itself
// (showPlay). The player plays nothing by hand: it takes no presses and has no rules for them.
//
// A video of the play (exportVideo) is the same picture drawn frame by frame at the video's
// times rather than the screen's, and the same sounds mixed without being played.

import { Application, Container } from 'pixi.js'
import type { TaikoChart } from 'tjaparser/chart'
import type { Judged as PlayJudged } from '../play'
import { Backdrop } from './backdrop'
import { folderStage, publishedStage, type StageSource } from './stage-files'
import { Core, Kind, type ChartInfo, type Frame, type Judged, type OutsidePlay, type Press, type Result, type Second, type Side } from './core'
import { DonActor, type Don, type DonState } from './don'
import { crownOf, endingHeard, type Crown } from './finale'
import { HandsFigure, type CameraMove, type Hands, type HandsMode, type HandsView, type People } from './hands'
import { KusudamaFigure } from './kusudama'
import { DESIGN_H, DESIGN_W, framings, layouts } from './layout'
import { FALLBACK, type Fonts } from './lettering'
import { LyricsFigure } from './lyrics/figure'
import { readLyrics } from './lyrics/read'
import { mergeTracks, type LyricTrack } from './lyrics/track'
import { MovieFigure, type Movie } from './movie'
import { PictureFigure } from './picture'
import { Painter } from './painter'
import { type Download, Downloads, type Progress, type RemoteFile } from './downloads'
import { PlateFigure, nameplateFrames, type Nameplate } from './plate'
import { densityOf, pixelsOf } from './resolution'
import type { Seat } from './seat'
import { SeatView } from './seat-view'
import { Skin, comboVoice, sounds } from './skin'
import { fireworks, secondPictures } from './skin-files'
import { Titles } from './titles'
import { Transport, type Volumes } from './transport'
import { VideoWriter, type Video } from './video'

export { handsViews } from './hands'
export type { CameraMove, HandPress, Hands, HandsMode, HandsView, People } from './hands'
export { nameplateFrame, nameplateFrames } from './plate'
export type { Nameplate, NameplateFrame } from './plate'
export type { Movie } from './movie'
export { lyricExtensions } from './lyrics/read'
export type { Video } from './video'
export type { Download, Progress, RemoteFile } from './downloads'

export type PlayerOptions = {
  /**
   * Where the skin is fetched from (the package's `skin` folder, served as `${assets}skin/`), and
   * the stage too unless distributionRoot says where that is; ends with a slash.
   */
  assets: string
  /** The page's fonts for what is written over the lane; without them a plain sans-serif. */
  fonts?: Fonts
  /**
   * 1P's nameplate, drawn by the page (see Nameplate). It can also be given, changed or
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
   * The Don beside 1P's lane, made and dressed by the page (see Don). It can also be given, changed
   * or taken away later with setDon; without one the lane is shown without a Don.
   */
  don?: Don | null
  /**
   * Makes the virtual hands (`createHands` of `otview/hands`): asked when a recorded play is
   * first to be shown with them (setHands), and again for another person (setPerson). They are the
   * player's from then on, and go with it. Without it there are none. What it is given fetches a
   * file along with the player's own, and is the person who strikes, or of two who play together
   * 1P's and 2P's; null is the package's own.
   */
  hands?: (download: Download, person: People) => Promise<Hands>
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
  /**
   * That block itself, where the page has read it already (`parse` of `tjaparser`, or an
   * editor's analysis, which may have read on past errors): the text is not read again then. It is
   * only read. Not with a `replay`.
   */
  read?: TaikoChart
  /** A recorded play of it, as the game writes them (JSON). */
  replay?: string | null
  /**
   * Another who plays along, on 2P's lane under this one (then 1P's), as two do in the game: the
   * same text and song, a course and a recorded play of their own. Without a `replay` the chart
   * plays itself there. The two are judged together: they share a kusudama, and hold hands
   * where both have a partner note.
   */
  second?: Second
  /**
   * The record is of a remote match (远程双人: two players, each on a machine of their own). Every
   * kusudama is then shown as an ordinary balloon, as they saw it, and a `second` shares nothing
   * with this one and holds no hands. What either comes to is the same without it. To be said of
   * such a record whether it is shown alone or with the other's.
   */
  remote?: boolean
  /**
   * The backdrop it asks for by name (its SCENEPRESET), of those the stage's catalog has. Left out,
   * or a name the catalog does not have, the stage's parts are drawn at random.
   */
  scene?: string
  /**
   * The files that come with it, for the player to fetch (ChartFiles), {} if there are none. Left
   * out, the page gives what it has itself (setMusic, setBackdrop, setLyrics). Only `open` takes them.
   */
  files?: ChartFiles
}

/**
 * A chart's own files by where they are. They are all fetched as soon as the chart is opened,
 * along with the skin and the stage, and each is used once it is there.
 */
export type ChartFiles = {
  music?: RemoteFile | null
  /** BGMOVIE. It begins at the chart's MOVIEOFFSET; the stage, which it takes the place of, is not fetched. */
  movie?: RemoteFile | null
  /** BGIMAGE. Only fetched where there is no movie to show. */
  picture?: RemoteFile | null
  /** Each with a name, whose extension says how it is read (`lyricExtensions`); text in UTF-8. */
  lyrics?: readonly (RemoteFile & { name: string })[] | null
}

/** A lyric file: its name, whose extension says how it is read (`lyricExtensions`), and its text. */
export type LyricsFile = { name: string; text: string }

/**
 * A chart's own background, of which one is shown, as in the game: the movie (BGMOVIE), in the
 * place of the whole stage; else the picture (BGIMAGE), in the place of the stage's header and
 * scene, the dancers, the footer and the crowd over it; else the stage.
 */
export type ChartBackdrop = {
  movie?: Movie | null
  /** A PNG, a JPEG or a WebP. */
  picture?: Blob | null
}

/** The drum's two sounds, each an audio file's bytes (kept as they are: a copy is read). */
export type HitSounds = { don: ArrayBuffer; ka: ArrayBuffer }

/**
 * How much of the picture is shown: all of it, or the lane across the whole width of the host,
 * with as much above and below it as the host's shape has room for.
 */
export type Framing = 'whole' | 'lane'

/** What the controls show; `time` is asked for every frame instead. Of two who play together, `info` and `result` are 1P's. */
export type PlayerState = {
  info: ChartInfo | null
  /** 2P's, of two who play together; null for one. */
  second: { info: ChartInfo; result: Result | null } | null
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
  /** Whom the hands' view is of, where two play (setHandsSeat). */
  handsSeat: Seat
  /** Of the chart's `files`, those that could not be had or used; the music too where it has none. */
  missing: readonly (keyof ChartFiles)[]
  /**
   * What the whole play comes to (known from the start: the chart plays itself, or the play was
   * recorded); of the page's own play (showPlay), null until its last note is over.
   */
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
  /** Whether the drum and the play's other sounds are in it; as they are heard now if left out. */
  sounds?: boolean
  /** How far it has come, 0–1, after each frame. */
  onProgress?: (done: number) => void
  /** Stops making it: exportVideo then rejects with an AbortError. */
  signal?: AbortSignal
}

const RED = 0xa52c24
/** The sounds of the ending (in core's Sound numbers, after those of the play): its own, and its voice. */
const ENDING_SOUND = 4
const ENDING_VOICE = 5
/** Every crown's ending may be that of the page's own play. */
const CROWNS: readonly Crown[] = ['fail', 'clear', 'fullCombo', 'donderful']
/** How long a video waits for what is still arriving (the stage, the Don, fonts, sounds) before it starts without it. */
const VIDEO_WAIT_MS = 15000

/** A scrub this far ahead at most is played through, in steps this long (chart seconds). */
const SCRUB_THROUGH = 2
const SCRUB_STEP = 1 / 60

/** A chart read for the play; `current` throws, and lets go of it, once another was asked for after it. */
type ChartRead = { core: Core; current: () => void }

export class Player {
  /**
   * Settled once the skin is there, or cannot be had. Nothing needs to wait for it: a chart opened
   * before is shown when it is (and `open` rejects if it is not to be had).
   */
  readonly ready: Promise<void>
  private readonly scene = new Container()
  private readonly base = new Painter()
  private readonly shade = new Painter()
  private readonly behind = new Container()
  /** The lanes, and the titles over them. */
  private readonly middle = new Container()
  private readonly plateLayer = new Container()
  private readonly front = new Container()
  private readonly endingLayer = new Container()
  private readonly rankLayer = new Container()
  private readonly lyricsLayer = new Container()
  /** The chart's own background, its movie or its picture: under the stage. */
  private readonly chartLayer = new Container()
  /** Beside the scene, not in it: the scene is what the cabinet's screen shows. */
  private readonly handsLayer = new Container()
  private readonly transport: Transport
  private stageVisible = true
  private backdrop: Backdrop | null = null
  /** The Dons and the nameplates the page gave: 2P's are only shown, and only drawn, where two play. */
  private readonly dons = new Map<Seat, DonActor>()
  private readonly plates = new Map<Seat, PlateFigure>()
  private donShown = true
  private core: Core | null = null
  /** The charts asked for so far (open, replace), and the last of them that could be read: that one is to be shown. */
  private chartsAsked = 0
  private chartDue = 0
  /** The seats that play, 1P's first; none before a chart is opened. */
  private views: SeatView[] = []
  private titles: Titles | null = null
  private readonly kusudama: KusudamaFigure
  private route = -1
  private ended = false
  private blocked = false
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
  /** The stage and the sounds while they are fetched: a video waits for them. */
  private staging: Promise<unknown> | null = null
  private hearing: Promise<unknown> | null = null
  /** What the stage is fetched for: an older fetch that ends later is not shown. */
  private stageAsked = 0
  private stageFrom: StageSource | null = null
  /** The stage is not seen: what the chart is to have is fetched when it is. */
  private stageDue = false
  /** The stage is that of a play of two. */
  private stageForTwo = false
  /** The backdrop the chart asks for, and whether the one shown is it. */
  private asksFor = ''
  private sceneFound = false
  private lyrics: LyricsFigure | null = null
  /** What is written over the lane is written in these: the page's (options.fonts), or setFonts's. */
  private fonts: Fonts
  private movie: MovieFigure | null = null
  private picture: PictureFigure | null = null
  private backdropAsked = 0
  /** The files of the chart that is there, while they are fetched: stopped with it. */
  private filesOf: AbortController | null = null
  private arriving: Promise<unknown> | null = null
  private missing: (keyof ChartFiles)[] = []
  /** The chart's movie is being fetched: its place is kept, the stage is not shown for it. */
  private movieDue = false
  /** The skin's sounds by their files, decoded once. */
  private readonly heard = new Map<string, Promise<AudioBuffer | null>>()
  /** The page's own drum. */
  private drum: [AudioBuffer, AudioBuffer] | null = null
  private framing: Framing = 'whole'
  private background: number | null = null
  /** A video is being made: the screen's frames are not drawn. */
  private exporting = false
  private hands: HandsFigure | null = null
  /** The hands while they are made (and after); null until they are first wanted, or if that failed. */
  private handsMade: Promise<void> | null = null
  /** Who is to strike in each seat, and a stop for the hands of whoever was before. */
  private readonly persons = new Map<Seat, RemoteFile | null>()
  private handsOf = new AbortController()
  /** The hands made, or being made, have a person in 2P's seat too. */
  private handsForTwo = false
  private handsMode: HandsMode = 'off'
  private handsView: HandsView = 'player'
  private handsSeat: Seat = 1
  private freeCamera = false

  private constructor(
    private readonly app: Application,
    private readonly downloads: Downloads,
    private readonly skin: Skin,
    private readonly options: PlayerOptions,
  ) {
    this.ready = skin.ready
    this.fonts = options.fonts ?? {}
    this.transport = new Transport(options.mute ?? false)
    this.kusudama = new KusudamaFigure(skin)
    this.arrange()
    app.stage.addChild(this.scene, this.handsLayer)
  }

  /**
   * Lays the picture's layers over each other, back to front. Two lanes are laid as the game has
   * them: the dark over a header under the Dons, and the kusudama over everything of the play.
   * 2P's sign of another level is hidden under 1P's cover there.
   * With one lane the dark is over its Don, the ball under what the HUD has over it and that sign
   * over the cover's edge, as this player has always drawn them; the game does not.
   */
  private arrange(): void {
    const { views, behind, middle, front } = this
    const two = views.length > 1
    const place = (layer: Container, parts: (Container | null | undefined)[]) => {
      layer.removeChildren()
      for (const part of parts) if (part) layer.addChild(part)
    }
    const dons = ([1, 2] as const).filter((seat) => seat === 1 || two).map((seat) => this.dons.get(seat))
    const plates = ([1, 2] as const).filter((seat) => seat === 1 || two).map((seat) => this.plates.get(seat))
    place(behind, [this.chartLayer, this.backdrop?.view, two ? this.shade.view : null, ...dons.map((don) => don?.back)])
    const lanes = views.map(({ lane }) => lane)
    // 1P's hands are over 2P's where they meet.
    const notes = lanes.map((lane) => lane.notes).reverse()
    place(middle, [...lanes.flatMap((lane) => (two ? [lane.low, lane.level] : [lane.low])), ...notes, ...lanes.map((lane) => lane.words), ...lanes.map((lane) => lane.high), ...(two ? [] : lanes.map((lane) => lane.level)), this.titles?.view])
    place(this.endingLayer, views.map((view) => view.endingPlace))
    place(this.plateLayer, plates.map((plate) => plate?.view))
    place(front, [...dons.map((don) => don?.front), two ? null : this.kusudama.view, ...views.map(({ lane }) => lane.over)])
    place(this.rankLayer, views.map(({ rank }) => rank.view))
    place(this.scene, [
      this.base.view,
      behind,
      two ? null : this.shade.view,
      middle,
      this.endingLayer,
      this.plateLayer,
      front,
      this.rankLayer,
      two ? this.kusudama.view : null,
      this.lyricsLayer,
    ])
    this.dirty = true
  }

  /** Puts a canvas into `host` (which it fills) and begins to fetch the skin. */
  static async create(host: HTMLElement, options: PlayerOptions): Promise<Player> {
    // The picture is 16:9 whatever the host's shape; what is left over stays black.
    const frame = document.createElement('div')
    frame.className = 'otp-frame'
    host.prepend(frame)
    const app = new Application()
    const [width, height] = pixelsOf(frame.clientWidth, frame.clientHeight, window.devicePixelRatio, false)
    await app.init({
      width,
      height,
      autoStart: false,
      antialias: false,
      // Everything is in the canvas's own pixels; the page's style stretches it over its box.
      resolution: 1,
      backgroundColor: 0x000000,
      preference: 'webgl',
      powerPreference: 'high-performance',
    })
    app.canvas.classList.add('otp-canvas')
    frame.append(app.canvas)
    const downloads = new Downloads()
    const player = new Player(app, downloads, new Skin(options.assets, downloads.get), options)
    player.furnish()
    // The page can give the player's box another size without the window changing its own (a side
    // bar folding away).
    if (typeof ResizeObserver === 'function') {
      player.sized = new ResizeObserver(() => {
        // At once: the canvas is emptied, and this frame is about to be shown.
        if (player.fit()) app.render()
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

  /** Fetches the backdrop a chart asks for, or draws one at random; `two`: that of a play of two. */
  private drawStage(scene: string, two: boolean): void {
    const { assets, stage = true, distributionRoot } = this.options
    this.asksFor = scene
    this.stageForTwo = two
    this.sceneFound = false
    this.stageDue = !this.stageSeen
    if (!stage || this.stageDue) return
    const roots = distributionRoot === undefined ? [] : typeof distributionRoot === 'string' ? [distributionRoot] : distributionRoot
    const source = (this.stageFrom ??= roots.length ? publishedStage(roots, this.downloads.get) : folderStage(`${assets}stage/`, this.downloads.get))
    const asked = ++this.stageAsked
    if (scene) {
      void source.knows(scene).then((found) => {
        if (asked === this.stageAsked) this.sceneFound = found
      })
    }
    this.staging = Backdrop.load(source, undefined, scene, two).then(
      (backdrop) => {
        if (this.destroyed || asked !== this.stageAsked) return backdrop.destroy()
        this.backdrop?.destroy()
        this.backdrop = backdrop
        this.arrange()
        this.showStage()
      },
      (error: unknown) => this.destroyed || console.warn('The stage could not be loaded.', error),
    )
  }

  /** The chart asks for another backdrop: fetched, unless neither name is one and the drawn one may stay. */
  private async changeStage(scene: string): Promise<void> {
    this.asksFor = scene
    if (this.stageDue) return
    const had = this.sceneFound
    const found = scene !== '' && (await this.stageFrom?.knows(scene)) === true
    if (!this.destroyed && this.asksFor === scene && !this.stageDue && (found || had)) this.drawStage(scene, this.stageForTwo)
  }

  /** Whether any of the stage is seen: a movie has the place of all of it. */
  private get stageSeen(): boolean {
    return this.stageVisible && !this.movie && !this.movieDue
  }

  private showStage(): void {
    if (this.stageSeen && this.stageDue) this.drawStage(this.asksFor, this.stageForTwo)
    if (this.backdrop) {
      this.backdrop.view.visible = this.stageSeen
      this.backdrop.covered = this.picture !== null
    }
    this.dirty = true
  }

  /**
   * The nameplate on a seat's lane, or null for none: drawn by the page (see Nameplate), shown where
   * the game has the plate (nameplateFrames). The one there before is let go of, not disposed: a
   * plate is its maker's. 2P's is kept, and not drawn, where one plays.
   */
  setNameplate(plate: Nameplate | null, seat: Seat = 1): void {
    if (this.destroyed) return
    this.plates.get(seat)?.destroy()
    this.plates.delete(seat)
    if (plate) this.plates.set(seat, new PlateFigure(plate, nameplateFrames[seat]))
    this.arrange()
  }

  /**
   * Writes what is over the lane in other fonts than the page gave at first (options.fonts), or in
   * those again with null. It shows at once, or as soon as the font is there.
   */
  setFonts(fonts: Fonts | null): void {
    if (this.destroyed) return
    this.fonts = fonts ?? this.options.fonts ?? {}
    this.titles?.setFonts(this.fonts)
    for (const { lane } of this.views) lane.setFonts(this.fonts)
    if (this.lyrics) {
      this.lyrics.setFont(this.fonts.lyrics)
      void this.lyrics.fontsLoaded().then(() => this.redraw())
    }
    this.dirty = true
  }

  /** The screen's pixels to a CSS pixel; a video has no screen. */
  private readonly density = (): number => (this.exporting ? 1 : densityOf(window.devicePixelRatio))

  /**
   * The Don to stand beside a seat's lane, or null for none. The one there before is let go of, not
   * disposed: a Don is its maker's. 2P's is kept, and not drawn, where one plays.
   */
  setDon(don: Don | null, seat: Seat = 1): void {
    if (this.destroyed) return
    this.dons.get(seat)?.destroy()
    this.dons.delete(seat)
    if (don) {
      const actor = new DonActor(don, this.density, layouts[seat])
      this.dons.set(seat, actor)
      actor.back.visible = actor.front.visible = this.donShown
      const view = this.views[seat - 1]
      const state = view && this.donState(view)
      if (state) actor.reset(state)
    }
    this.arrange()
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private changed(): void {
    for (const listener of this.listeners) listener()
  }

  get state(): PlayerState {
    const { core } = this
    const [first, second] = this.views
    return {
      info: core?.info ?? null,
      second: core && second ? { info: core.infoOf(2), result: second.result } : null,
      playing: this.transport.playing,
      ended: this.ended,
      exporting: this.exporting,
      rate: this.transport.rate,
      route: this.route,
      blocked: this.blocked,
      missing: this.missing,
      hands: this.options.hands !== undefined && this.recorded,
      handsSeat: this.handsSeat,
      result: first?.result ?? null,
    }
  }

  /** Somebody's play was recorded: there are hands to show. */
  private get recorded(): boolean {
    const { core } = this
    return core?.seats.some((seat) => core.infoOf(seat).replay) ?? false
  }

  /** Chart time now: seconds from the song's start, as a note's time, whatever the lead. */
  get time(): number {
    return this.transport.time
  }

  /** How far what is being fetched has come, all of it together; null when nothing is. Asked for as `time` is. */
  get progress(): Progress | null {
    return this.downloads.progress
  }

  get begin(): number {
    return this.core?.info.begin ?? 0
  }

  /** Where the play stops: after its end, its ending (at the rate it runs), the longer of two. */
  get end(): number {
    const core = this.core
    return core ? core.info.end + Math.max(0, ...this.views.map(({ ending }) => ending?.seconds ?? 0)) * this.transport.rate : 0
  }

  get audible(): boolean {
    return this.transport.audible
  }

  get numbers(): Stats {
    return this.stats
  }

  /** The last frame's play: score, combo and the rest. 1P's of two. */
  get play(): Frame | null {
    return this.playOf(1)
  }

  /** A seat's, null where nobody sits. */
  playOf(seat: Seat): Frame | null {
    return this.views[seat - 1]?.last ?? null
  }

  /** The bar lines' times on the route shown to a seat. */
  measures(seat: Seat = 1): number[] {
    return this.core?.seats.includes(seat) ? this.core.measures(seat) : []
  }

  /**
   * Shows a chart from its start, paused. Throws what the reader says if it cannot be read. Of
   * several charts asked for at once (here or with `replace`) the last one asked for that can be
   * read is shown; the others reject with an AbortError.
   */
  async open(chart: Chart): Promise<ChartInfo> {
    return this.present(chart, await this.read(chart))
  }

  /** Reads a chart that is to be shown: of all asked for, the last that can be read is. */
  private async read(chart: Chart): Promise<ChartRead> {
    const asked = ++this.chartsAsked
    const core = await Core.open({ ...chart, route: this.route })
    const current = () => {
      if (!this.destroyed && asked >= this.chartDue) return
      core.dispose()
      throw new DOMException('Another chart was opened, or the player is gone.', 'AbortError')
    }
    current()
    this.chartDue = asked
    return { core, current }
  }

  /** Waits for pictures a chart read cannot be shown without; what is shown stays as it is until then. */
  private async pictured({ core, current }: ChartRead, pictures: Promise<void>): Promise<void> {
    try {
      await pictures
    } catch (error) {
      core.dispose()
      throw error
    }
    current()
  }

  private async present(chart: Chart, read: ChartRead): Promise<ChartInfo> {
    const { core } = read
    // Before anything of the chart shown is taken away: without them it stays.
    if (core.seats.length > 1) await this.pictured(read, this.skin.need(secondPictures))
    const use = this.fetchFiles(chart)
    this.drawStage(chart.scene ?? '', core.seats.length > 1)
    // The first chart's files are asked for along with the skin, whatever is there first.
    if (!this.core) await this.pictured(read, this.skin.ready)
    this.transport.pause()
    this.core?.dispose()
    this.core = core
    for (const view of this.views) view.destroy()
    this.views = []
    this.titles?.destroy()
    this.titles = new Titles(core.info, this.fonts)
    this.seatAll(core)
    this.ended = false
    this.transport.setMusic(null)
    this.listen()
    this.settle(core.info.begin)
    this.backdrop?.restart()
    this.playHands()
    this.placeHands()
    this.changed()
    this.arriving = use()
    return core.info
  }

  /** Each seat of the play gets its place in the picture, or keeps it; who is no longer there leaves it. */
  private seatAll(core: Core): void {
    const { seats } = core
    for (const view of this.views.splice(seats.length)) view.destroy()
    for (const seat of seats.slice(this.views.length)) {
      const view = new SeatView(seat, this.skin, core.infoOf(seat), this.fonts, core.frame(core.at, seat))
      this.views.push(view)
      // Its Don may have been left in the middle of something when somebody last sat here.
      const state = this.donState(view)
      if (state) this.dons.get(seat)?.reset(state)
    }
    if (seats.some((seat) => core.infoOf(seat).notes.some((note) => note.kind === Kind.Kusudama))) this.kusudama.want()
    this.arrange()
    this.shapeBox()
  }

  /**
   * Begins fetching a chart's files, those of the chart before no longer; what is returned puts
   * each in its place as it comes, once the chart is shown. What cannot be had is left out and
   * told of (`missing`).
   */
  private fetchFiles({ text, files }: Chart): () => Promise<unknown> {
    this.filesOf?.abort()
    const stop = new AbortController()
    this.filesOf = stop
    this.missing = []
    this.movieDue = false
    if (!files) return async () => undefined
    const { signal } = stop
    const get = (file: RemoteFile, low = false) => {
      const bytes = this.downloads.get(file, { signal, low })
      // It may fail before anyone waits for it.
      bytes.catch(() => undefined)
      return bytes
    }
    const { movie, picture, lyrics } = files
    const music = files.music && this.audible ? get(files.music) : null
    const film = movie ? get(movie, true) : null
    const image = picture && !movie ? get(picture) : null
    const words = lyrics?.map(async ({ name, ...file }) => ({ name, text: new TextDecoder().decode(await get(file)) }))
    const allWords = words?.length ? Promise.all(words) : null
    allWords?.catch(() => undefined)
    this.movieDue = film !== null
    // (The stage follows, for this chart: not the one before's, now that its movie goes.)
    this.stageDue = false
    this.setLyrics(null)
    void this.setBackdrop(null)

    /** Whether it could be used; what comes after another chart was opened is nobody's. */
    const place = async <T>(kind: keyof ChartFiles, file: Promise<T>, put: (had: T) => Promise<boolean> | boolean) => {
      let used = false
      try {
        const had = await file
        used = signal.aborted || (await put(had))
      } catch (error) {
        if (!signal.aborted) console.warn(`The chart's ${kind} could not be had.`, error)
      }
      if (signal.aborted) return true
      if (!used) {
        this.missing = [...this.missing, kind]
        this.changed()
      }
      return used
    }
    const placePicture = (file: Promise<Uint8Array<ArrayBuffer>>) =>
      place('picture', file, async (bytes) => !(await this.setBackdrop({ picture: new Blob([bytes]) })).includes('picture'))
    return () =>
      Promise.all([
        music && place('music', music, async (bytes) => {
          const song = await this.transport.decode(bytes.buffer)
          if (song && !signal.aborted) this.transport.setMusic(song)
          return song !== null
        }),
        !files.music && this.audible && place('music', Promise.resolve(), () => false),
        allWords && place('lyrics', allWords, (had) => this.setLyrics(had).length === 0),
        image && placePicture(image),
        film && (async () => {
          const shown = await place('movie', film, async (bytes) => {
            const { movieOffset: offset } = await Core.song(text)
            return !(await this.setBackdrop({ movie: { file: new Blob([bytes]), offset } })).includes('movie')
          })
          if (signal.aborted) return
          this.movieDue = false
          this.showStage()
          if (!shown && picture) await placePicture(get(picture))
        })(),
      ])
  }

  /**
   * Another chart in the place of the one shown (the text an editor just changed, or another
   * course of it), the play going on as it was: the time, playing or not, the song, the stage, the
   * Don, the rate, the route and what is in the air. Rejects with what the reader says of a chart
   * it cannot read, and leaves everything as it is; with an AbortError if another chart was asked
   * for meanwhile (see `open`). The first chart is opened with it as well. It takes the page's own
   * play away.
   */
  async replace(chart: Chart): Promise<ChartInfo> {
    if (this.exporting) throw new Error('VIDEO_BUSY')
    const read = await this.read(chart)
    if (!this.core) return this.present(chart, read)
    const { core } = read
    if (core.seats.length > 1) await this.pictured(read, this.skin.need(secondPictures))
    if (this.outside) this.showPlay(null, this.transport.time)
    const { core: was, views } = this
    core.take(was)
    // To where the frames had come: what is due from there on is shown as it is judged.
    const at = this.transport.playing ? was.at : this.transport.time
    core.seek(at)
    const before = was.seats.map((seat) => was.infoOf(seat).notes)
    was.dispose()
    this.core = core
    this.titles?.take(core.info)
    this.seatAll(core)
    views.forEach((view, i) => {
      const { seat } = view
      const info = core.infoOf(seat)
      view.take(info, core.frame(at, seat), (index) => {
        const note = before[i]?.[index]
        const now = note ? info.notes.findIndex(({ kind, time }) => kind === note.kind && Math.abs(time - note.time) < 1e-6) : -1
        return now < 0 ? null : now
      })
      view.cheered &&= at >= core.info.end
    })
    this.kusudama.reset(core.ball(at))
    this.listen()
    this.ended &&= at >= this.end
    if (core.seats.length > 1 !== this.stageForTwo) this.drawStage(chart.scene ?? '', !this.stageForTwo)
    else if ((chart.scene ?? '') !== this.asksFor) void this.changeStage(chart.scene ?? '')
    this.playHands()
    this.placeHands()
    this.changed()
    return core.info
  }

  /** What the play will make heard goes to the transport, and the files of it are fetched. */
  private listen(): void {
    const core = this.core
    if (!core) return
    const heard = core.timeline()
    const files: [sound: number, seat: Seat, file: string][] = [[2, 1, sounds.balloon], [3, 1, sounds.kusudama]]
    if (!this.drum) files.push([0, 1, sounds.don], [1, 1, sounds.ka])
    for (const view of this.views) {
      const { seat } = view
      view.result = core.result(seat)
      if (view.result?.gogos.length) this.skin.want(fireworks)
      // The ending of the crown the whole play comes to, its sound and voice at the play's end.
      const crown = view.result ? crownOf(view.result) : 'fail'
      view.setEnding(crown)
      const ending = endingHeard(crown)
      heard.push({ time: core.info.end, sound: ENDING_SOUND, seat })
      files.push([ENDING_SOUND, seat, ending.sound])
      if (ending.voice) {
        heard.push({ time: core.info.end, sound: ENDING_VOICE, seat })
        files.push([ENDING_VOICE, seat, ending.voice])
      }
    }
    for (const { sound, seat = 1 } of heard) {
      const voice = sound >= 1000 ? comboVoice(sound - 1000, seat) : null
      if (voice) files.push([sound, seat, voice])
    }
    heard.sort((a, b) => a.time - b.time)
    this.transport.setSounds(heard)
    this.transport.setFade(core.info.end, this.end)
    if (this.drum) this.setDrum(this.drum)
    if (this.transport.audible) this.hearing = Promise.all(files.map((file) => this.loadSound(...file)))
  }

  /** One of the skin's sounds, fetched and decoded once; null if it cannot be had. */
  private soundOf(file: string): Promise<AudioBuffer | null> {
    let sound = this.heard.get(file)
    if (!sound) {
      sound = this.skin.sound(file)
        .then((bytes) => this.transport.decode(bytes.buffer))
        .catch(() => {
          // Asked for again the next time.
          this.heard.delete(file)
          return null
        })
      this.heard.set(file, sound)
    }
    return sound
  }

  private async loadSound(sound: number, seat: Seat, file: string): Promise<void> {
    const buffer = await this.soundOf(file)
    if (buffer && !(this.drum && sound < 2)) this.transport.setBuffer(sound, buffer, seat)
  }

  /** The page's own drum, for every seat. */
  private setDrum(drum: [AudioBuffer, AudioBuffer]): void {
    this.drum = drum
    drum.forEach((buffer, sound) => this.transport.setBuffer(sound, buffer))
  }

  /**
   * The drum's own sounds in place of the skin's, or null for the skin's again. False if the
   * browser cannot read them as audio (the sounds stay as they were), or nothing is heard at all.
   */
  async setHitSounds(hits: HitSounds | null): Promise<boolean> {
    if (!hits) {
      this.drum = null
      await Promise.all([this.loadSound(0, 1, sounds.don), this.loadSound(1, 1, sounds.ka)])
      return true
    }
    const [don, ka] = await Promise.all([this.transport.decode(hits.don.slice(0)), this.transport.decode(hits.ka.slice(0))])
    if (!don || !ka) return false
    this.setDrum([don, ka])
    return true
  }

  /**
   * The song: its file's bytes, or the sound itself where the page has decoded it already; null for
   * no song. False if the browser cannot read the bytes as audio (or nothing is heard at all).
   */
  async setMusic(song: ArrayBuffer | AudioBuffer | null): Promise<boolean> {
    if (!(song instanceof ArrayBuffer)) {
      this.transport.setMusic(song)
      return true
    }
    const buffer = await this.transport.decode(song)
    if (buffer) this.transport.setMusic(buffer)
    return buffer !== null
  }

  /** The play stands at a time with nothing moving. */
  private settle(time: number): void {
    const core = this.core
    if (!core) return
    core.seek(time)
    this.stand(core, time)
  }

  /** What is shown is the play as the core has it at a time, nothing in the air. */
  private stand(core: Core, time: number): void {
    this.transport.move(time)
    this.kusudama.reset(core.ball(time))
    for (const view of this.views) {
      view.stand(core.frame(time, view.seat))
      const state = this.donState(view)
      if (state) this.dons.get(view.seat)?.reset(state)
    }
    this.dirty = true
  }

  private donState({ seat, last: frame }: SeatView): DonState | null {
    const { core } = this
    if (!core) return null
    // The time and the beat are of the same moment, now: the frame is the last the play stepped
    // to, which a pause or a seek leaves a little behind.
    const time = Math.min(this.transport.time, this.end)
    return {
      time,
      beat: core.beatAt(time, seat),
      bpm: Math.abs(frame.bpm),
      gogo: frame.gogo,
      clear: frame.clear,
      full: frame.full,
      combo: frame.combo,
      ballBroken: typeof core.ball(time)?.brokenAt === 'number',
    }
  }

  async start(): Promise<void> {
    if (!this.core || this.transport.playing || this.exporting) return
    if (this.ended) {
      // Only the page can begin its own play again.
      if (this.outside) return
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
    // What was due since the last frame (long ago in a page that was hidden) is judged before it stands.
    this.advance()
    if (!this.transport.playing) return
    this.transport.pause()
    this.dirty = true
    this.changed()
  }

  toggle(): void {
    if (this.transport.playing) this.pause()
    else void this.start()
  }

  /** To a chart time: the play is there as if it had been played up to it. (Not in the page's own play: it goes on.) */
  seek(time: number): void {
    if (!this.core || this.exporting || this.outside) return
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
    if (!core || this.exporting || this.outside) return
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

  /** How fast the play runs; the song's pitch goes with it. The page's own play keeps the rate it was begun at. */
  setRate(rate: number): void {
    if (this.exporting || this.outside) return
    this.transport.move(this.transport.tick(), rate)
    if (this.core) this.transport.setFade(this.core.info.end, this.end)
    this.changed()
  }

  /**
   * A fixed route for a chart with branches (0–2), or -1 for its own conditions, of the seats
   * that play themselves. A recorded play keeps its own, and so does the page's.
   */
  setRoute(route: number): void {
    if (this.exporting) return
    this.route = route
    const core = this.core
    if (!core || this.outside || core.seats.every((seat) => core.infoOf(seat).replay)) return
    const time = this.transport.tick()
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

  /** How much of the picture is shown (Framing). A video always has all of it. */
  setFraming(framing: Framing): void {
    this.framing = framing
    this.shapeBox()
    this.dirty = true
  }

  /** The picture's box has the shape of what is in it: a video being made is always the whole. */
  private shapeBox(): void {
    const box = this.app.canvas.parentElement?.classList
    box?.toggle('otp-lane', this.framing === 'lane' && !this.exporting)
    box?.toggle('otp-two', this.views.length > 1)
  }

  /** The canvas gets the pixels its box is worth. True if they changed, which empties it. */
  private fit(): boolean {
    const { canvas, renderer } = this.app
    const box = canvas.parentElement
    if (!box || this.exporting) return false
    const [width, height] = pixelsOf(box.clientWidth, box.clientHeight, window.devicePixelRatio, this.hands?.fills ?? false)
    if (width === canvas.width && height === canvas.height) return false
    renderer.resize(width, height)
    this.dirty = true
    return true
  }

  /** The colour (0xRRGGBB) where no stage is, or null for the game's red. */
  setBackground(colour: number | null): void {
    this.background = colour
    this.dirty = true
  }

  /**
   * The song's lyrics, drawn over the picture (and so in a video) on the song's clock; null for
   * none. Several files are shown together. Returns the names of those that could not be used: of
   * a format it does not read, or without a line.
   */
  setLyrics(files: readonly LyricsFile[] | null): string[] {
    this.lyrics?.destroy()
    this.lyrics = null
    this.dirty = true
    const refused: string[] = []
    const tracks: LyricTrack[] = []
    for (const { name, text } of files ?? []) {
      const track = readLyrics(name, text)
      if (track && track.lines.length > 0) tracks.push(track)
      else refused.push(name)
    }
    if (tracks.length > 0) {
      this.lyrics = new LyricsFigure(mergeTracks(tracks), this.fonts.lyrics, FALLBACK)
      this.lyricsLayer.addChild(this.lyrics.view)
      void this.lyrics.fontsLoaded().then(() => this.redraw())
    }
    return refused
  }

  /**
   * The chart's own background (ChartBackdrop), or null for the stage alone. Resolves once it is
   * there, with what of it could not be used: a movie the browser does not play, a picture that is
   * none. The picture is only read where there is no movie to show.
   */
  async setBackdrop(backdrop: ChartBackdrop | null): Promise<(keyof ChartBackdrop)[]> {
    const asked = ++this.backdropAsked
    const refused: (keyof ChartBackdrop)[] = []
    const refuse = (kind: keyof ChartBackdrop) => () => {
      refused.push(kind)
      return null
    }
    const { movie: film, picture: image } = backdrop ?? {}
    const movie = film ? await MovieFigure.open(film, () => this.redraw()).catch(refuse('movie')) : null
    const picture = image && !movie ? await PictureFigure.open(image).catch(refuse('picture')) : null
    if (this.destroyed || asked !== this.backdropAsked) {
      movie?.destroy()
      picture?.destroy()
      return refused
    }
    this.movie?.destroy()
    this.picture?.destroy()
    this.movie = movie
    this.picture = picture
    const figure = movie ?? picture
    if (figure) this.chartLayer.addChild(figure.view)
    this.showStage()
    return refused
  }

  /** The stage or the Don shown or not. A stage that is not seen when the chart is opened is only fetched once it is. */
  setVisible(part: 'stage' | 'don', shown: boolean): void {
    if (part === 'stage') {
      this.stageVisible = shown
      this.showStage()
    }
    if (part === 'don') {
      this.donShown = shown
      for (const don of this.dons.values()) don.back.visible = don.front.visible = shown
    }
    this.dirty = true
  }

  /** The page's own play that is shown, or null. */
  get outside(): OutsidePlay | null {
    return this.core?.outside ?? null
  }

  /**
   * Shows a play the page judges itself, standing at a chart time, paused: from then on it is
   * brought on with the clock as the chart playing itself is, and `showPress` shows what is done to
   * it in between. When its last note is over its result is in the state and its ending is played.
   * Null: the chart plays itself again. False if it cannot be shown: there is no chart, or two
   * play it, or a recorded play is shown, or a video is being made.
   */
  showPlay(play: OutsidePlay | null, time: number): boolean {
    const { core } = this
    const [view] = this.views
    if (!core || !view || core.seats.length > 1 || this.exporting || (play && core.info.replay)) return false
    this.transport.pause()
    this.ended = false
    if (play) {
      this.fetchEndings()
      // (It may come to a GOGO of a branch the chart playing itself does not.)
      this.skin.want(fireworks)
      core.show(play)
      // What it comes to is not known yet.
      view.result = null
      view.setEnding(null)
      this.transport.setFade(0, 0)
      this.transport.setSounds(core.rest())
      this.stand(core, time)
    } else {
      core.retune(this.route, 1, time)
      this.listen()
      this.settle(time)
    }
    this.backdrop?.restart()
    this.changed()
    return true
  }

  /** Changes how the page's own play goes on (whether it plays itself), from now: what will be heard follows. */
  amendPlay(change: () => void): void {
    const { core } = this
    if (!core?.outside) return
    if (this.transport.playing) this.advance()
    change()
    this.transport.setSounds(core.rest())
    this.changed()
  }

  /** The chart time that was heard at an event's `timeStamp`, however long ago the last frame was drawn. */
  timeAt(stamp: number): number {
    return this.transport.timeAt(stamp)
  }

  /** Shows a press of the page's own play and what it judged there, and strikes the drum for it. */
  showPress(press: Press, judged: readonly PlayJudged[]): void {
    const { core, transport } = this
    const [view] = this.views
    if (!core?.outside || !view) return
    transport.strike(press.ka ? 1 : 0)
    view.effects.press(press, this.clock)
    const { combo } = view.last
    const told = core.told(judged)
    this.show(core, told, core.at)
    const frame = view.last
    for (const { popped, note } of told) if (popped) transport.strike(core.info.notes[note].kind === Kind.Kusudama ? 3 : 2)
    if (frame.combo !== combo && (frame.combo === 50 || (frame.combo > 0 && frame.combo % 100 === 0))) transport.strike(1000 + frame.combo)
    this.dirty = true
  }

  /** Whichever ending a play comes to is then heard on time. */
  private fetchEndings(): void {
    if (!this.transport.audible) return
    for (const crown of CROWNS) {
      const { sound, voice } = endingHeard(crown)
      void this.soundOf(sound)
      if (voice) void this.soundOf(voice)
    }
  }

  /** The last note of the page's own play is over: its result, and the ending of its crown. */
  private finish(core: Core, view: SeatView): void {
    core.advance(core.info.end)
    const result = core.standing()
    view.result = result
    const crown = crownOf(result)
    view.setEnding(crown)
    this.transport.setFade(core.info.end, this.end)
    const { sound, voice } = endingHeard(crown)
    for (const [number, file] of [[ENDING_SOUND, sound] as const, ...(voice ? [[ENDING_VOICE, voice] as const] : [])]) {
      void this.loadSound(number, view.seat, file).then(() => {
        if (view.result === result && this.transport.playing) this.transport.strike(number)
      })
    }
    this.changed()
  }

  /**
   * How a recorded play's virtual hands are shown: not at all, in the picture's corner, or as the
   * whole picture with the lane on the cabinet's screen; from where; and of two who play, whom it is
   * of. What is left out stays. A chart playing itself has none (nothing says which hand strikes).
   */
  setHands(mode: HandsMode, view: HandsView = this.handsView, seat: Seat = this.handsSeat): void {
    const other = seat !== this.handsSeat
    this.handsMode = mode
    this.handsView = view
    this.handsSeat = seat
    this.placeHands()
    if (other) this.changed()
  }

  /** Whom the hands' view is of where two play: 1P unless said, and whoever was said until it is said again. */
  setHandsSeat(seat: Seat): void {
    this.setHands(this.handsMode, this.handsView, seat)
  }

  /**
   * Who strikes in a seat's virtual hands: the address of a model (the package's hands/README.md),
   * or null for the package's own person. Whoever it is stays from chart to chart, as the Don does.
   * Hands of another person are other hands: made again, at once where they are shown. (2P's
   * is only had where two play.)
   */
  setPerson(person: RemoteFile | null, seat: Seat = 1): void {
    if (this.destroyed) return
    const who = (file: RemoteFile | null) => file && (file.sha256 ?? file.urls.join('\n'))
    if (who(person) === who(this.persons.get(seat) ?? null)) return
    this.persons.set(seat, person)
    if (seat === 2 && !this.handsForTwo) return
    this.dropHands()
    this.placeHands()
  }

  /** The hands there are, or are being made, are nobody's any more. */
  private dropHands(): void {
    this.handsOf.abort()
    this.handsOf = new AbortController()
    this.handsMade = null
    this.hands?.destroy()
    this.hands = null
  }

  /** Whether the hands' camera can be moved from its view's place (`moveCamera`). No longer: it goes back there. */
  setFreeCamera(on: boolean): void {
    if (on === this.freeCamera) return
    this.freeCamera = on
    if (on) return
    this.hands?.resetCamera()
    this.dirty = true
  }

  /** Moves the free camera from where it is. Another view, or showing the hands another way, begins from that view's place. */
  moveCamera(by: CameraMove): void {
    if (!this.freeCamera || this.exporting) return
    this.hands?.hands.moveCamera?.(by)
    this.dirty = true
  }

  /** Turns the free camera the way its view looks again, and as wide, from where it stands. */
  aimCamera(): void {
    if (!this.freeCamera || this.exporting) return
    this.hands?.hands.aimCamera?.()
    this.dirty = true
  }

  /** The free camera goes back to its view's own place, and stays free. */
  resetCamera(): void {
    if (!this.freeCamera || this.exporting) return
    this.hands?.resetCamera()
    this.dirty = true
  }

  private placeHands(): void {
    const two = this.views.length > 1
    const mode = this.recorded ? this.handsMode : 'off'
    // Hands made for one have nobody in the other seat; those made for two can do with one.
    if (two && !this.handsForTwo && mode !== 'off') this.dropHands()
    this.hands?.setMode(mode, this.handsView, two ? this.handsSeat : 1)
    if (mode !== 'off') this.handsMade ??= this.makeHands()
    this.fit()
    this.dirty = true
  }

  /** The hands act out the plays that were recorded. */
  private playHands(): void {
    const { core, hands } = this
    if (core) hands?.play(core.presses(1), core.seats.length > 1 ? core.presses(2) : null)
  }

  private async makeHands(): Promise<void> {
    if (!this.options.hands) return
    const two = this.views.length > 1
    this.handsForTwo = two
    const [first, second] = [this.persons.get(1) ?? null, this.persons.get(2) ?? null]
    const { signal } = this.handsOf
    const download: Download = (file, options) => this.downloads.get(file, { ...options, signal })
    try {
      const hands = await this.options.hands(download, two ? [first, second] : first)
      if (this.destroyed || signal.aborted) return hands.dispose()
      this.hands = new HandsFigure(hands)
      this.handsLayer.addChild(this.hands.view)
      this.playHands()
      this.placeHands()
    } catch (error) {
      if (!this.destroyed && !signal.aborted) console.warn('The virtual hands could not be loaded; the play goes on without them.', error)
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
   * A video of the whole play, from its beginning to its end at the rate it is set to,
   * as the picture shows it (the stage or the chart's own background, the Don, the nameplate and the lyrics as they
   * are set now, whatever the framing) and with what would be heard (the volumes and the offset as
   * set now, the drum in it or not as `sounds` says; nothing muted). It is drawn frame by frame,
   * not recorded: it takes as long as the machine takes, and every frame is there. Meanwhile the
   * canvas shows the frames being made and the play cannot be moved; afterwards it stands where it
   * stood, paused. Rejects with 'VIDEO_UNSUPPORTED' where the browser cannot encode a
   * video, with 'VIDEO_BUSY' while one is made already or the page's own play is shown, and with an AbortError
   * when `signal` stops it.
   */
  async exportVideo(options: VideoOptions = {}): Promise<Video> {
    const core = this.core
    if (!core) throw new Error('NOT_LOADED')
    if (this.exporting || this.outside) throw new Error('VIDEO_BUSY')
    const width = Math.max(2, Math.round((options.width ?? 1920) / 2) * 2)
    const height = Math.max(2, Math.round((options.height ?? 1080) / 2) * 2)
    const fps = options.fps ?? 60
    const { signal, onProgress } = options
    const rate = this.transport.rate
    const { begin: from, end: to } = this
    const stood = this.transport.time
    this.pause()
    this.exporting = true
    this.shapeBox()
    this.changed()
    const app = this.app
    let writer: VideoWriter | null = null
    // Stopped by the page, or the player has another chart now or is gone.
    const stopped = () => {
      if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new DOMException('The video was stopped.', 'AbortError')
      if (this.destroyed || this.core !== core) throw new DOMException('The video was stopped.', 'AbortError')
    }
    try {
      await this.readyForVideo(signal)
      stopped()
      const audio = await this.transport.render(from, to, rate, options.sounds)
      stopped()
      // The canvas is the video's size while it is made; on the page it still fills its box.
      app.renderer.resize(width, height)
      writer = await VideoWriter.open(app.canvas, width, height, fps, audio)
      this.ended = false
      this.settle(from)
      this.backdrop?.restart()
      const { movie } = this
      await movie?.startExact(from)
      const frames = Math.max(1, Math.ceil(((to - from) / rate) * fps))
      for (let i = 0; i <= frames; i++) {
        stopped()
        if (i > 0) {
          // The play's own clock is real seconds: a video's.
          this.clock += 1 / fps
          this.transport.move(Math.min(from + (i / fps) * rate, to))
          this.advance()
        }
        await movie?.show(this.transport.time)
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
      await this.movie?.endExact()
      if (!this.destroyed) {
        this.exporting = false
        this.shapeBox()
        this.fit()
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
    // The chart's own files are waited for as long as they come (one that does not is given up).
    const stopped = new Promise<void>((resolve) => (signal?.aborted ? resolve() : signal?.addEventListener('abort', () => resolve(), { once: true })))
    await Promise.race([this.arriving, stopped])
    const started = performance.now()
    const until = (check: () => boolean) =>
      new Promise<void>((resolve) => {
        const look = () => (check() || signal?.aborted || performance.now() - started > VIDEO_WAIT_MS ? resolve() : setTimeout(look, 100))
        look()
      })
    const waits: Promise<unknown>[] = [this.skin.wantedCame()]
    if (this.titles) waits.push(this.titles.fontsLoaded())
    for (const { seat, lane, rank, ending } of this.views) {
      waits.push(lane.fontsLoaded(), rank.want())
      if (ending) waits.push(ending.want())
      if (this.donShown) waits.push(until(() => this.dons.get(seat)?.ready ?? true))
      waits.push(until(() => this.plates.get(seat)?.ready ?? true))
    }
    if (this.lyrics) waits.push(this.lyrics.fontsLoaded())
    if (this.staging) waits.push(this.staging)
    if (this.hearing) waits.push(this.hearing)
    if (this.handsMade && this.recorded && this.handsMode !== 'off') waits.push(this.handsMade)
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

  /**
   * Brings the clock on to now and the play on to its time: what was judged on the way is shown. Until
   * the next, everything is of that one time.
   */
  private advance(): void {
    this.transport.tick()
    const { core, views } = this
    if (!core || !views.length) return
    if (core.outside && !views[0].result && this.transport.time >= core.info.end) this.finish(core, views[0])
    const end = this.end
    const over = this.transport.time >= end
    const time = Math.min(this.transport.time, end)
    const { judged, presses } = core.advance(time)
    for (const press of presses) views[(press.seat ?? 1) - 1]?.effects.press(press, this.clock)
    this.show(core, judged, time)
    // At the play's end, as the ending starts (DonLaneDriver.OnEnding).
    if (time >= core.info.end) {
      for (const view of views) {
        if (view.cheered) continue
        view.cheered = true
        const { clear, bad } = view.last
        const at = this.donState(view)
        if (at) this.dons.get(view.seat)?.ending(clear, clear && bad === 0, at)
      }
    }
    if (over) {
      // The play stands at its end, as a video does.
      this.transport.pause()
      this.transport.move(end)
      this.ended = true
      this.changed()
    }
  }

  /** What was judged starts what it starts. */
  private show(core: Core, judged: readonly Judged[], time: number): void {
    this.kusudama.follow(core.ball(time), time)
    for (const view of this.views) {
      const { seat, effects } = view
      const own = judged.filter((event) => event.seat === seat)
      const frame = core.frame(time, seat)
      view.show(core, own, frame, time, this.clock)
      const don = this.dons.get(seat)
      const state = don ? this.donState(view) : null
      const { notes } = core.infoOf(seat)
      for (const { note, judgment, missed, popped } of own) {
        const { kind, end } = notes[note]
        if (judgment !== 3 && seat === 1) this.backdrop?.judged(judgment === 2, frame.bpm)
        if (state) don?.judged({ judgment, missed, kind, popped, end }, state)
      }
      if (effects.rolled > 0) {
        effects.rolled = 0
        this.backdrop?.throw(seat)
      }
    }
  }

  /** `video`: a frame of a video, for which everything is drawn as it is now, whatever the page's clock. */
  private draw(video = false): void {
    const { width, height } = this.app.screen
    // Framed on the lane, the rows that are left out are those under it first, then those above.
    const framed = framings[this.views.length > 1 ? 2 : 1]
    const rows = this.framing === 'lane' && !video ? Math.min(Math.max((DESIGN_W * height) / Math.max(width, 1), framed.rows), DESIGN_H) : DESIGN_H
    const scale = Math.min(width / DESIGN_W, height / rows)
    this.scene.scale.set(scale)
    this.scene.position.set((width - DESIGN_W * scale) / 2, (height - rows * scale) / 2 - Math.max(framed.foot - rows, 0) * scale)

    const { core, views } = this
    const time = core ? Math.min(this.transport.time, this.end) : 0
    this.base.begin()
    this.base.fill(0, 0, DESIGN_W, DESIGN_H, this.movieDue ? 0x000000 : (this.background ?? RED))
    this.base.end()
    this.movie?.follow(time, this.transport.playing, this.transport.rate)
    this.shade.begin()
    if (this.backdrop && !this.movie) {
      const idle = { time, bpm: 120, clear: false, full: false, dark: false, gauge: 0 }
      const [first = idle, ...others] = views.map(({ last, effects }) => ({
        time,
        bpm: last.bpm,
        clear: last.clear,
        full: last.full,
        dark: effects.dark,
        gauge: last.gauge / last.clearLine,
      }))
      for (const { shade, area } of this.backdrop.draw(this.clock, [first, ...others])) {
        if (shade < 1) this.shade.fill(area.x, area.y, area.w, area.h, 0x000000, 1 - shade)
      }
    }
    this.shade.end()
    this.titles?.draw()
    for (const view of views) {
      const { seat, lane } = view
      const state = this.donState(view)
      if (state) this.dons.get(seat)?.update(state, video)
      if (core) {
        lane.background = this.movie?.laneOpacity ?? 1
        // The ending runs in real seconds, as the game's does, whatever the rate.
        view.draw(time, this.clock, core.infoOf(seat).replay || core.outside !== null, (time - core.info.end) / this.transport.rate)
      }
      this.plates.get(seat)?.frame(core ? Math.max(time - core.info.begin, 0) : 0, video)
    }
    this.kusudama.draw(time)
    this.lyrics?.draw(time)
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
      hands.draw(Math.min(this.transport.time, this.end), scale, screen, this.exporting)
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
    this.filesOf?.abort()
    this.downloads.stop()
    cancelAnimationFrame(this.raf)
    this.transport.destroy()
    this.core?.dispose()
    this.backdrop?.destroy()
    this.movie?.destroy()
    this.picture?.destroy()
    this.lyrics?.destroy()
    for (const figure of [...this.dons.values(), ...this.plates.values(), ...this.views]) figure.destroy()
    this.titles?.destroy()
    this.kusudama.destroy()
    this.hands?.destroy()
    this.sized?.disconnect()
    // the picture's box, which `create` put into the host
    const frame = this.app.canvas.parentElement
    this.app.destroy({ removeView: true }, { children: true })
    this.skin.destroy()
    frame?.remove()
  }
}
