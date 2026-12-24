// A video file made of the player's canvas, frame by frame, and the play's sound: encoded by the
// browser (WebCodecs) and put into a file by mediabunny, which is only fetched when a video is
// made. Of what the browser can encode, the first of: MP4 with H.264 and AAC (which plays nearly
// everywhere), WebM with VP9 or VP8 and Opus, MP4 with H.264 and Opus.

import type { AudioCodec, VideoCodec } from 'mediabunny'

/** A video made by Player.exportVideo. */
export type Video = {
  blob: Blob
  /** Its MIME type, and the file name extension that goes with it ('.mp4', '.webm'). */
  type: string
  extension: string
  /** Seconds. */
  duration: number
}

type Choice = { container: 'mp4' | 'webm'; video: VideoCodec[]; audio: AudioCodec[] }

const choices: Choice[] = [
  { container: 'mp4', video: ['avc'], audio: ['aac'] },
  { container: 'webm', video: ['vp9', 'vp8'], audio: ['opus'] },
  { container: 'mp4', video: ['avc'], audio: ['opus'] },
]
/** Without sound, any container that has a video codec. */
const silent: Choice[] = [
  { container: 'mp4', video: ['avc', 'vp9', 'av1'], audio: [] },
  { container: 'webm', video: ['vp9', 'vp8', 'av1'], audio: [] },
]

/** The picture's bitrate, in bits per pixel of every frame. */
const BITS_PER_PIXEL = 0.08
/** Sound is handed to the encoder this many seconds ahead of the picture, a piece at a time. */
const AUDIO_PIECE = 1

export class VideoWriter {
  private constructor(
    private readonly output: import('mediabunny').Output,
    private readonly target: import('mediabunny').BufferTarget,
    private readonly picture: import('mediabunny').CanvasSource,
    private readonly sound: import('mediabunny').AudioBufferSource | null,
    private readonly audio: AudioBuffer | null,
    private readonly container: 'mp4' | 'webm',
  ) {}

  /** Whether this browser has what it takes (WebCodecs). */
  static get supported(): boolean {
    return typeof VideoEncoder === 'function'
  }

  /**
   * A video of `canvas` as it is drawn (width × height pixels, which it must keep), `fps` frames a
   * second, and `audio` (null: none) from its start. Throws 'VIDEO_UNSUPPORTED' if the browser
   * cannot encode one.
   */
  static async open(canvas: HTMLCanvasElement, width: number, height: number, fps: number, audio: AudioBuffer | null): Promise<VideoWriter> {
    if (!VideoWriter.supported) throw new Error('VIDEO_UNSUPPORTED')
    const media = await import('mediabunny')
    const channels = audio?.numberOfChannels ?? 2
    const sampleRate = audio?.sampleRate ?? 48000
    let found: { choice: Choice; video: VideoCodec; audio: AudioCodec | null } | null = null
    for (const choice of audio ? [...choices, ...silent] : silent) {
      const video = await media.getFirstEncodableVideoCodec(choice.video, { width, height })
      if (!video) continue
      const sound = choice.audio.length ? await media.getFirstEncodableAudioCodec(choice.audio, { numberOfChannels: channels, sampleRate }) : null
      if (choice.audio.length && !sound) continue
      found = { choice, video, audio: sound }
      break
    }
    if (!found) throw new Error('VIDEO_UNSUPPORTED')
    const target = new media.BufferTarget()
    const format = found.choice.container === 'mp4' ? new media.Mp4OutputFormat({ fastStart: 'in-memory' }) : new media.WebMOutputFormat()
    const output = new media.Output({ format, target })
    // About 10 Mbit/s at 1080p60: what a video site asks for. (mediabunny's QUALITY_HIGH came to three times that.)
    const bitrate = Math.max(2_000_000, Math.round(width * height * fps * BITS_PER_PIXEL))
    // The export is a batch job, so let the browser pick the GPU encoder when it has one; a page
    // with a hardware encoder should not spend the whole export in software.
    const picture = new media.CanvasSource(canvas, {
      codec: found.video,
      bitrate,
      keyFrameInterval: 2,
      hardwareAcceleration: 'prefer-hardware',
    })
    output.addVideoTrack(picture, { frameRate: fps })
    let sound: import('mediabunny').AudioBufferSource | null = null
    if (audio && found.audio) {
      sound = new media.AudioBufferSource({ codec: found.audio, bitrate: 192_000 })
      output.addAudioTrack(sound)
    }
    await output.start()
    return new VideoWriter(output, target, picture, sound, sound ? audio : null, found.choice.container)
  }

  private soundUntil = 0

  /** The canvas as it is now is the frame at `time` (seconds from the video's start). */
  async frame(time: number, duration: number): Promise<void> {
    // Captured before anything is awaited: the canvas is read as Pixi left it.
    const added = this.picture.add(time, duration)
    await this.soundTo(time + AUDIO_PIECE)
    await added
  }

  /** The video, once every frame is in. */
  async finish(duration: number): Promise<Video> {
    await this.soundTo(Infinity)
    await this.output.finalize()
    const bytes = this.target.buffer
    if (!bytes) throw new Error('VIDEO_EMPTY')
    const type = this.container === 'mp4' ? 'video/mp4' : 'video/webm'
    return { blob: new Blob([bytes], { type }), type, extension: `.${this.container}`, duration }
  }

  /** Stops making it; nothing is kept. */
  async cancel(): Promise<void> {
    try {
      await this.output.cancel()
    } catch {
      // already finished or broken
    }
  }

  /** Hands the encoder the sound up to `time` seconds, in pieces. */
  private async soundTo(time: number): Promise<void> {
    const { audio, sound } = this
    if (!audio || !sound) return
    const end = Math.min(time, audio.duration)
    while (this.soundUntil < end) {
      const from = Math.round(this.soundUntil * audio.sampleRate)
      const to = Math.min(Math.round((this.soundUntil + AUDIO_PIECE) * audio.sampleRate), audio.length)
      if (to <= from) break
      const piece = new AudioBuffer({ length: to - from, numberOfChannels: audio.numberOfChannels, sampleRate: audio.sampleRate })
      for (let channel = 0; channel < audio.numberOfChannels; channel++) {
        piece.copyToChannel(audio.getChannelData(channel).subarray(from, to), channel)
      }
      this.soundUntil = to / audio.sampleRate
      await sound.add(piece)
    }
  }
}
