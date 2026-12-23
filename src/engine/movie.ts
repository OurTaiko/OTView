// A chart's background movie (BGMOVIE), in the place of the whole stage: black until it begins, then its
// frames filling the picture's height, the last one staying after its end (the game's
// BackgroundMovieView). It has no clock of its own: a video element, muted, is kept at the play's
// time, a little faster or slower when it is off by a little and set when it is off by more.
//
// A video made of the play needs the very frame of each of its times, sooner than an element can
// be set to it: there the file is decoded in order (mediabunny, WebCodecs), or, where the browser
// plays a file it will not decode that way, the element is set to each frame and waited for.

import { Container, ImageSource, Sprite, Texture } from 'pixi.js'
import { DESIGN_H, DESIGN_W } from './layout'

export type Movie = {
  file: Blob
  /** Seconds after the song's start that it begins (MOVIEOFFSET); 0 if left out. */
  offset?: number
  /** How much of the lane's background is left over it, 0–1; the game's 0.4 if left out. */
  laneOpacity?: number
}

/** Off by more than this many seconds it is set; by less it runs faster or slower until it is not. */
const FAR = 0.25
/** Standing still, it is set when it is off by this. */
const NEAR = 0.004
/** Before its end by this much, so that the last frame shows. */
const LAST = 0.001

type Frame = { canvas: HTMLCanvasElement | OffscreenCanvas; timestamp: number }

export class MovieFigure {
  readonly view = new Container()
  readonly laneOpacity: number
  private readonly offset: number
  private readonly source: ImageSource
  private readonly sprite: Sprite
  /** The frames in order while a video is made: the one shown, and the one after it. */
  private frames: AsyncIterator<Frame> | null = null
  private next: Frame | null = null
  private exact = false

  private constructor(
    private readonly movie: Movie,
    private readonly video: HTMLVideoElement,
    private readonly url: string,
    private readonly changed: () => void,
  ) {
    this.offset = movie.offset ?? 0
    this.laneOpacity = Math.min(Math.max(movie.laneOpacity ?? 0.4, 0), 1)
    const black = new Sprite(Texture.WHITE)
    black.tint = 0x000000
    black.setSize(DESIGN_W, DESIGN_H)
    this.source = new ImageSource({ resource: video, alphaMode: 'no-premultiply-alpha' })
    this.sprite = new Sprite(new Texture({ source: this.source }))
    this.sprite.scale.set(DESIGN_H / video.videoHeight)
    this.sprite.position.set((DESIGN_W - (video.videoWidth * DESIGN_H) / video.videoHeight) / 2, 0)
    this.view.addChild(black, this.sprite)
    video.addEventListener('seeked', this.arrived)
  }

  /** Reads a movie's file. Rejects with 'MOVIE_UNPLAYABLE' if the browser cannot play it. `changed`: a frame asked for has come. */
  static async open(movie: Movie, changed: () => void): Promise<MovieFigure> {
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.preload = 'auto'
    video.disableRemotePlayback = true
    const url = URL.createObjectURL(movie.file)
    try {
      await new Promise<void>((resolve, reject) => {
        const refuse = () => reject(new Error('MOVIE_UNPLAYABLE'))
        // A file whose sound alone can be played has no picture.
        video.onloadeddata = () => (video.videoWidth > 0 && video.videoHeight > 0 ? resolve() : refuse())
        video.onerror = refuse
        video.src = url
      })
    } catch (error) {
      release(video, url)
      throw error
    } finally {
      video.onloadeddata = video.onerror = null
    }
    return new MovieFigure(movie, video, url, changed)
  }

  private readonly arrived = (): void => {
    if (this.exact) return
    this.source.update()
    this.changed()
  }

  /** The movie's own time at a chart time, within it. */
  private at(time: number): number {
    return Math.min(Math.max(time - this.offset, 0), Math.max(this.video.duration - LAST, 0))
  }

  /** Once a frame: the movie at a chart time, of a play that runs at `rate` or stands. */
  follow(time: number, playing: boolean, rate: number): void {
    this.sprite.visible = time >= this.offset
    if (this.exact) return
    const { video } = this
    const wanted = this.at(time)
    const off = wanted - video.currentTime
    const runs = playing && time >= this.offset && time - this.offset < video.duration
    if (!runs) {
      if (!video.paused) video.pause()
      if (Math.abs(off) > NEAR && !video.seeking) video.currentTime = wanted
      return
    }
    if (video.seeking) return
    if (Math.abs(off) > FAR) video.currentTime = wanted
    video.playbackRate = Math.min(Math.max(rate * (1 + Math.min(Math.max(off, -FAR), FAR)), 0.0625), 16)
    // (Refused only when it is paused again before it has begun.)
    if (video.paused) video.play().catch(() => undefined)
    this.source.update()
  }

  /** From here on the frames are those of a video's times, asked for in order with `show`. */
  async startExact(from: number): Promise<void> {
    this.exact = true
    this.video.pause()
    const media = await import('mediabunny')
    try {
      const input = new media.Input({ source: new media.BlobSource(this.movie.file), formats: media.ALL_FORMATS })
      const track = await input.getPrimaryVideoTrack()
      if (!track || !(await track.canDecode())) return
      const { videoWidth: width, videoHeight: height } = this.video
      const sink = new media.CanvasSink(track, { width, height, fit: 'fill', poolSize: 3 })
      this.frames = sink.canvases(this.at(from))[Symbol.asyncIterator]()
      this.next = await this.pull()
      if (!this.next) this.frames = null
    } catch {
      // Not a file it reads: the element is set to each frame.
      this.frames = null
      this.next = null
    }
  }

  private async pull(): Promise<Frame | null> {
    const step = await this.frames?.next()
    return step && !step.done ? step.value : null
  }

  /** The frame of a chart time, there when this resolves. */
  async show(time: number): Promise<void> {
    if (time < this.offset) return
    const wanted = this.at(time)
    if (this.frames) {
      // Until one is due, the first there is (a file's first frame may be a little after its start).
      let shown = this.source.resource === this.video ? this.next : null
      while (this.next && this.next.timestamp <= wanted + 1e-6) {
        shown = this.next
        this.next = await this.pull()
      }
      if (shown) this.take(shown.canvas)
      return
    }
    const { video } = this
    if (Math.abs(video.currentTime - wanted) <= NEAR) return
    await new Promise<void>((resolve) => {
      video.addEventListener('seeked', () => resolve(), { once: true })
      video.addEventListener('error', () => resolve(), { once: true })
      video.currentTime = wanted
    })
    this.source.update()
  }

  private take(picture: HTMLCanvasElement | OffscreenCanvas | HTMLVideoElement): void {
    this.source.resource = picture
    this.source.update()
  }

  /** The video is made: the movie follows the play again. */
  async endExact(): Promise<void> {
    if (!this.exact) return
    const { frames } = this
    this.frames = null
    this.next = null
    this.exact = false
    this.take(this.video)
    this.changed()
    await frames?.return?.()
  }

  destroy(): void {
    void this.endExact()
    this.video.removeEventListener('seeked', this.arrived)
    this.view.destroy({ children: true, texture: false })
    this.source.destroy()
    release(this.video, this.url)
  }
}

/** Lets go of the file and of what decodes it. */
function release(video: HTMLVideoElement, url: string): void {
  video.pause()
  video.removeAttribute('src')
  video.load()
  URL.revokeObjectURL(url)
}
