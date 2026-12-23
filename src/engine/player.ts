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
import { Core, Kind, type ChartInfo, type ChartNote, type Frame, type Judged, type OutsidePlay, type Press, type Result, type Side } from './core'
import { DonActor, type Don, type DonState } from './don'
import { Effects } from './effects'
import { Ending, RankBadge, crownOf, endingHeard, type Crown } from './finale'
import { HandsFigure, type CameraMove, type Hands, type HandsMode, type HandsView } from './hands'
import { DESIGN_H, DESIGN_W, FALLBACK, type Fonts, LANE_TOP, Lane } from './lane'
import { LyricsFigure } from './lyrics/figure'
import { readLyrics } from './lyrics/read'
import { mergeTracks, type LyricTrack } from './lyrics/track'
import { MovieFigure, type Movie } from './movie'
import { PictureFigure } from './picture'
import { Painter } from './painter'
import { type Download, Downloads, type Progress, type RemoteFile } from './downloads'
import { PlateFigure, type Nameplate } from './plate'
import { Skin, comboVoice, sounds } from './skin'
import { fireworks } from './skin-files'
import { Transport, type Volumes } from './transport'
import { VideoWriter, type Video } from './video'

export { handsViews } from './hands'
export type { CameraMove, HandPress, Hands, HandsMode, HandsView } from './hands'
export { nameplateFrame } from './plate'
export type { Nameplate } from './plate'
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
   * Makes the virtual hands (`createHands` of `otview/hands`): asked when a recorded play is
   * first to be shown with them (setHands), and again for another person (setPerson). They are the
   * player's from then on, and go with it. Without it there are none. What it is given fetches a
   * file along with the player's own, and is the person who strikes; null is the package's own.
   */
  hands?: (download: Download, person: RemoteFile | null) => Promise<Hands>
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
/** The lane framed alone: the design's rows it cannot do without (the gauge to the lane's foot), and where they end. */
const LANE_ROWS = 360
const LANE_FOOT = 560
/** How long a video waits for what is still arriving (the stage, the Don, fonts, sounds) before it starts without it. */
const VIDEO_WAIT_MS = 15000

/** A scrub this far ahead at most is played through, in steps this long (chart seconds). */
const SCRUB_THROUGH = 2
const SCRUB_STEP = 1 / 60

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
  /** What the stage is fetched for: an older fetch that ends later is not shown. */
  private stageAsked = 0
  private stageFrom: StageSource | null = null
  /** The stage is not seen: what the chart is to have is fetched when it is. */
  private stageDue = false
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
  /** Who is to strike, and a stop for the hands of whoever was before. */
  private person: RemoteFile | null = null
  private handsOf = new AbortController()
  private handsMode: HandsMode = 'off'
  private handsView: HandsView = 'player'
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
    this.behind.addChild(this.chartLayer)
    this.scene.addChild(this.base.view, this.behind, this.shade.view, this.middle, this.endingLayer, this.plateLayer, this.front, this.rankLayer, this.lyricsLayer)
    app.stage.addChild(this.scene, this.handsLayer)
  }

  /** Puts a canvas into `host` (which it fills) and begins to fetch the skin. */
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
    const downloads = new Downloads()
    const player = new Player(app, downloads, new Skin(options.assets, downloads.get), options)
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

  /** Fetches the backdrop a chart asks for, or draws one at random. */
  private drawStage(scene: string): void {
    const { assets, stage = true, distributionRoot } = this.options
    this.asksFor = scene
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
    this.staging = Backdrop.load(source, undefined, scene).then(
      (backdrop) => {
        if (this.destroyed || asked !== this.stageAsked) return backdrop.destroy()
        this.backdrop?.destroy()
        this.backdrop = backdrop
        this.behind.addChildAt(backdrop.view, 1)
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
    if (!this.destroyed && this.asksFor === scene && !this.stageDue && (found || had)) this.drawStage(scene)
  }

  /** Whether any of the stage is seen: a movie has the place of all of it. */
  private get stageSeen(): boolean {
    return this.stageVisible && !this.movie && !this.movieDue
  }

  private showStage(): void {
    if (this.stageSeen && this.stageDue) this.drawStage(this.asksFor)
    if (this.backdrop) {
      this.backdrop.view.visible = this.stageSeen
      this.backdrop.covered = this.picture !== null
    }
    this.dirty = true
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

  /**
   * Writes what is over the lane in other fonts than the page gave at first (options.fonts), or in
   * those again with null. It shows at once, or as soon as the font is there.
   */
  setFonts(fonts: Fonts | null): void {
    if (this.destroyed) return
    this.fonts = fonts ?? this.options.fonts ?? {}
    this.lane?.setFonts(this.fonts)
    if (this.lyrics) {
      this.lyrics.setFont(this.fonts.lyrics)
      void this.lyrics.fontsLoaded().then(() => this.redraw())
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
      missing: this.missing,
      hands: this.options.hands !== undefined && (this.core?.info.replay ?? false),
      result: this.result,
    }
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
    const core = await Core.open({ ...chart, route: this.route })
    // Everything is asked for now, whatever is there first.
    const use = this.fetchFiles(chart)
    const files = this.filesOf
    this.drawStage(chart.scene ?? '')
    await this.skin.ready
    if (this.destroyed || files !== this.filesOf) {
      core.dispose()
      throw new DOMException('Another chart was opened, or the player is gone.', 'AbortError')
    }
    this.transport.pause()
    this.core?.dispose()
    this.lane?.destroy()
    this.core = core
    this.lane = new Lane(this.skin, core.info, this.fonts)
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
    this.arriving = use()
    return core.info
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
   * it cannot read, and leaves everything as it is. The first chart is opened with it as well. It
   * takes the page's own play away.
   */
  async replace(chart: Chart): Promise<ChartInfo> {
    if (this.exporting) throw new Error('VIDEO_BUSY')
    const core = await Core.open({ ...chart, route: this.route })
    if (this.outside) this.showPlay(null, this.transport.time)
    const { core: was, lane, effects } = this
    if (!was || !lane || !effects || this.destroyed) {
      core.dispose()
      return this.open(chart)
    }
    core.take(was)
    // To where the frames had come: what is due from there on is shown as it is judged.
    const at = this.transport.playing ? was.at : this.transport.time
    core.seek(at)
    const before = was.info.notes
    was.dispose()
    this.core = core
    lane.take(core.info)
    const frame = core.frame(at)
    this.last = frame
    effects.rebase(frame, (index) => {
      const { kind, time } = before[index]
      const now = core.info.notes.findIndex((note) => note.kind === kind && Math.abs(note.time - time) < 1e-6)
      return now < 0 ? null : now
    })
    this.rank?.rebase(core.info.kiwami, frame.score)
    this.listen()
    this.cheered &&= at >= core.info.end
    this.ended &&= at >= this.end
    if ((chart.scene ?? '') !== this.asksFor) void this.changeStage(chart.scene ?? '')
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
    if (this.result?.gogos.length) this.skin.want(fireworks)
    // The ending of the crown the whole play comes to, its sound and voice at the play's end.
    const crown = this.result ? crownOf(this.result) : 'fail'
    this.setEnding(crown)
    const ending = endingHeard(crown)
    heard.push({ time: core.info.end, sound: ENDING_SOUND })
    if (ending.voice) heard.push({ time: core.info.end, sound: ENDING_VOICE })
    heard.sort((a, b) => a.time - b.time)
    this.transport.setSounds(heard)
    this.transport.setFade(core.info.end, this.end)
    if (!this.transport.audible) return
    const files = new Map<number, string>([
      [2, sounds.balloon],
      [3, sounds.kusudama],
      [ENDING_SOUND, ending.sound],
    ])
    if (!this.drum) files.set(0, sounds.don).set(1, sounds.ka)
    if (ending.voice) files.set(ENDING_VOICE, ending.voice)
    for (const { sound } of heard) {
      const voice = sound >= 1000 ? comboVoice(sound - 1000) : null
      if (voice) files.set(sound, voice)
    }
    this.hearing = Promise.all([...files].map(([sound, file]) => this.loadSound(sound, file)))
  }

  /** The ending of a crown, fetched now, behind everything else, so that it is there by the end. */
  private setEnding(crown: Crown | null): void {
    if (this.ending?.crown === crown) return
    this.ending?.destroy()
    this.ending = null
    if (!crown) return
    this.ending = new Ending(this.skin, crown)
    this.endingLayer.addChild(this.ending.view)
    void this.ending.want()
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

  private async loadSound(sound: number, file: string): Promise<void> {
    const buffer = await this.soundOf(file)
    if (buffer && !(this.drum && sound < 2)) this.transport.setBuffer(sound, buffer)
  }

  /**
   * The drum's own sounds in place of the skin's, or null for the skin's again. False if the
   * browser cannot read them as audio (the sounds stay as they were), or nothing is heard at all.
   */
  async setHitSounds(hits: HitSounds | null): Promise<boolean> {
    if (!hits) {
      this.drum = null
      await Promise.all([this.loadSound(0, sounds.don), this.loadSound(1, sounds.ka)])
      return true
    }
    const [don, ka] = await Promise.all([this.transport.decode(hits.don.slice(0)), this.transport.decode(hits.ka.slice(0))])
    if (!don || !ka) return false
    this.drum = [don, ka]
    this.transport.setBuffer(0, don)
    this.transport.setBuffer(1, ka)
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
    this.transport.move(this.transport.time, rate)
    if (this.core) this.transport.setFade(this.core.info.end, this.end)
    this.changed()
  }

  /**
   * A fixed route for a chart with branches (0–2), or -1 for its own conditions. A recorded play
   * keeps its own, and so does the page's.
   */
  setRoute(route: number): void {
    if (this.exporting) return
    this.route = route
    const core = this.core
    if (!core || core.info.replay || this.outside) return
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

  /** How much of the picture is shown (Framing). A video always has all of it. */
  setFraming(framing: Framing): void {
    this.framing = framing
    this.shapeBox()
    this.dirty = true
  }

  /** The picture's box has the shape of what is in it: a video being made is always the whole. */
  private shapeBox(): void {
    this.app.canvas.parentElement?.classList.toggle('otp-lane', this.framing === 'lane' && !this.exporting)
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
      this.lyrics = new LyricsFigure(mergeTracks(tracks), this.fonts.lyrics, FALLBACK, this.ratio)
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
      if (this.don) this.don.back.visible = this.don.front.visible = shown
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
   * Null: the chart plays itself again. False if it cannot be shown: there is no chart, or a
   * recorded play is, or a video is being made.
   */
  showPlay(play: OutsidePlay | null, time: number): boolean {
    const { core } = this
    if (!core || this.exporting || (play && core.info.replay)) return false
    this.transport.pause()
    this.ended = false
    if (play) {
      this.fetchEndings()
      // (It may come to a GOGO of a branch the chart playing itself does not.)
      this.skin.want(fireworks)
      core.show(play)
      // What it comes to is not known yet.
      this.result = null
      this.setEnding(null)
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
    const { core, effects, transport } = this
    if (!core?.outside || !effects) return
    transport.strike(press.ka ? 1 : 0)
    effects.press(press, this.clock)
    const combo = this.last?.combo ?? 0
    const told = core.told(judged)
    const frame = core.frame(core.at)
    this.show(core, effects, told, frame, core.at)
    for (const event of told) {
      const { kind, hits } = core.info.notes[event.note]
      if (event.judgment === 3 && event.hits === hits && (kind === Kind.Balloon || kind === Kind.Kusudama)) transport.strike(kind === Kind.Kusudama ? 3 : 2)
    }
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
  private finish(core: Core): void {
    core.advance(core.info.end)
    const result = core.standing()
    this.result = result
    const crown = crownOf(result)
    this.setEnding(crown)
    this.transport.setFade(core.info.end, this.end)
    const { sound, voice } = endingHeard(crown)
    for (const [number, file] of [[ENDING_SOUND, sound] as const, ...(voice ? [[ENDING_VOICE, voice] as const] : [])]) {
      void this.loadSound(number, file).then(() => {
        if (this.result === result && this.transport.playing) this.transport.strike(number)
      })
    }
    this.changed()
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

  /**
   * Who strikes in the virtual hands: the address of a model (the package's hands/README.md), or
   * null for the package's own person. Whoever it is stays from chart to chart, as the Don does.
   * Hands of another person are other hands: made again, at once where they are shown.
   */
  setPerson(person: RemoteFile | null): void {
    if (this.destroyed) return
    const who = (file: RemoteFile | null) => file && (file.sha256 ?? file.urls.join('\n'))
    if (who(person) === who(this.person)) return
    this.person = person
    this.handsOf.abort()
    this.handsOf = new AbortController()
    this.handsMade = null
    this.hands?.destroy()
    this.hands = null
    this.placeHands()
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
    const { core } = this
    const mode = core?.info.replay ? this.handsMode : 'off'
    this.hands?.setMode(mode, this.handsView)
    if (mode !== 'off') this.handsMade ??= this.makeHands()
    this.dirty = true
  }

  private async makeHands(): Promise<void> {
    if (!this.options.hands) return
    const { signal } = this.handsOf
    const download: Download = (file, options) => this.downloads.get(file, { ...options, signal })
    try {
      const hands = await this.options.hands(download, this.person)
      if (this.destroyed || signal.aborted) return hands.dispose()
      this.hands = new HandsFigure(hands)
      this.handsLayer.addChild(this.hands.view)
      if (this.core) hands.play(this.core.presses())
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
      const audio = await this.transport.render(from, to, rate, options.sounds)
      stopped()
      // The canvas is the video's size while it is made; on the page it still fills its box.
      ;(app as unknown as { resizeTo: HTMLElement | null }).resizeTo = null
      app.renderer.resize(width, height, 1)
      app.canvas.style.width = app.canvas.style.height = '100%'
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
        if (box) {
          app.renderer.resize(box.clientWidth, box.clientHeight, resolution)
          ;(app as unknown as { resizeTo: HTMLElement | null }).resizeTo = box
        }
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
    if (this.lane) waits.push(this.lane.fontsLoaded())
    if (this.lyrics) waits.push(this.lyrics.fontsLoaded())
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
    if (core.outside && !this.result && this.transport.time >= core.info.end) this.finish(core)
    const end = this.end
    const over = this.transport.time >= end
    const time = Math.min(this.transport.time, end)
    const { judged, presses } = core.advance(time)
    const frame = core.frame(time)
    for (const press of presses) effects.press(press, this.clock)
    this.show(core, effects, judged, frame, time)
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

  /** What was judged starts what it starts. */
  private show(core: Core, effects: Effects, judged: readonly Judged[], frame: Frame, time: number): void {
    this.last = frame
    const now = this.clock
    const state = this.donState()
    for (const event of judged) {
      const note: ChartNote = core.info.notes[event.note]
      effects.judge(event, note, frame, time, now, core.auto)
      if (event.judgment !== 3) this.backdrop?.judged(event.judgment === 2, frame.bpm)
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
  }

  /** `video`: a frame of a video, for which everything is drawn as it is now, whatever the page's clock. */
  private draw(video = false): void {
    const { width, height } = this.app.screen
    // Framed on the lane, the rows that are left out are those under it first, then those above.
    const rows = this.framing === 'lane' && !video ? Math.min(Math.max((DESIGN_W * height) / Math.max(width, 1), LANE_ROWS), DESIGN_H) : DESIGN_H
    const scale = Math.min(width / DESIGN_W, height / rows)
    this.scene.scale.set(scale)
    this.scene.position.set((width - DESIGN_W * scale) / 2, (height - rows * scale) / 2 - Math.max(LANE_FOOT - rows, 0) * scale)

    const { core, lane, effects, last } = this
    const time = core ? Math.min(this.transport.time, this.end) : 0
    this.base.begin()
    this.base.fill(0, 0, DESIGN_W, DESIGN_H, this.movieDue ? 0x000000 : (this.background ?? RED))
    this.base.end()
    let shade = 1
    this.movie?.follow(time, this.transport.playing, this.transport.rate)
    if (this.backdrop && !this.movie) {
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
    if (core && lane && effects && last) {
      lane.background = this.movie?.laneOpacity ?? 1
      lane.draw(last, effects, time, this.clock, core.info.replay || core.outside !== null)
    }
    this.plate?.frame(core ? Math.max(time - core.info.begin, 0) : 0, video)
    // The ending runs in real seconds, as the game's does, whatever the rate.
    if (core) this.ending?.draw((time - core.info.end) / this.transport.rate)
    this.rank?.draw(this.clock)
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
    this.filesOf?.abort()
    this.downloads.stop()
    cancelAnimationFrame(this.raf)
    this.transport.destroy()
    this.core?.dispose()
    this.backdrop?.destroy()
    this.movie?.destroy()
    this.picture?.destroy()
    this.lyrics?.destroy()
    this.don?.destroy()
    this.plate?.destroy()
    this.hands?.destroy()
    this.sized?.disconnect()
    // the picture's box, which `create` put into the host
    const frame = this.app.canvas.parentElement
    this.app.destroy({ removeView: true }, { children: true })
    this.skin.destroy()
    frame?.remove()
  }
}
