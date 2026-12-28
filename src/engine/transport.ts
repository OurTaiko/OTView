// The player's one clock, and everything heard. The song is a single buffer source (fading out
// under the ending); the drum, the pops, the combo's voice and the ending's sounds are known before the play starts (the core plays it through
// once), so they are put on the audio clock a little ahead of time rather than fired by frames.
// What is drawn asks `time`, which follows the audio that is leaving the speakers. Only `tick`, once
// a frame, moves it (the game's SongClock.Update): everything in a frame, the judging and the drawing,
// is of the same moment.
//
// Pausing remembers where; going on, seeking and changing the rate are all the same thing: stop
// what sounds, set the place, start again from there.
//
// Each sound has one voice, as the game's (AudioBus.OneShot rewinds the sample rather
// than start another): a don cuts off the don before it, so a fast run of them never piles up past full scale.
// Two who play share it (voiceOf): struck at once by both, a don is as loud as one.
// The cut is sudden, as the game's: BASSmix would ramp a rewound sample in, but skips that when the
// sound begins below -42 dB, which every sound of the skin does, and it never ramps the old one out.
//
// The presses of a play the page judges itself are not known ahead: they are heard at once
// (strike), and the time of one is the event's own reading of the page's clock, laid on the
// audio's (timeAt).
//
// Muted (a test run, or no audio at all), nothing is heard and the clock is the page's own.

import type { Sound } from './core'
import type { Seat } from './seat'
import { decodeOgg, isOgg } from './decode'

/** How far ahead of the clock sounds are handed to the audio thread, and how often. */
const AHEAD = 0.25
const EVERY = 50
/** What starting takes: the song and the first sounds begin this long after the call. */
const START_AFTER = 0.06

/** Stops a sound at `at` (audio time), where the next of its kind starts. */
function cut(voice: AudioBufferSourceNode, at: number): void {
  try {
    voice.stop(at)
  } catch {
    // Already stopped.
  }
}

/** The sounds from this number on are a seat's own: its ending's, and its combo called out. */
const OWN = 4
/**
 * What sings a sound, one at a time. The drum and the pops are the same sounds from the same
 * place for every seat (the game's PlayScene.hitAudio), so whoever is later cuts the other off;
 * each lane's ending has a source of its own, and each seat is called out by another voice.
 */
type Voice = `${Seat | 'all'}:${number}`
const voiceOf = ({ sound, seat = 1 }: Pick<Sound, 'sound' | 'seat'>): Voice => `${sound < OWN ? 'all' : seat}:${sound}`

export type Volumes = { master: number; music: number; effects: number }

export class Transport {
  private context: AudioContext | null = null
  private master: GainNode | null = null
  private musicGain: GainNode | null = null
  private effectsGain: GainNode | null = null
  private music: AudioBuffer | null = null
  private musicNode: AudioBufferSourceNode | null = null
  private musicFade: GainNode | null = null
  /** The chart times the song fades out between (under the ending), linearly; null for none. */
  private fade: [number, number] | null = null
  private sounds: Sound[] = []
  private readonly buffers = new Map<Voice, AudioBuffer>()
  private scheduled: { node: AudioBufferSourceNode; voice: Voice; at: number }[] = []
  /** What each voice sang last, which the next of it cuts off. */
  private readonly voices = new Map<Voice, AudioBufferSourceNode>()
  private next = 0
  private timer: number | null = null

  private running = false
  /** Where the play is while it stands still. */
  private place = 0
  /** While running: the audio (or page) clock's reading that chart time `place` is at. */
  private anchor = 0
  /** The clock shown, which follows the audio's a little each tick; before `place` until what was started is heard. */
  private shown = 0
  /** The page's clock at the last tick, in seconds. */
  private shownAt = 0
  private speed = 1
  private lead = 0
  private volumes: Volumes = { master: 1, music: 1, effects: 1 }
  private effectsOn = true

  /** `mute`: no audio at all (a test run). */
  constructor(private readonly mute: boolean) {
    if (mute || typeof AudioContext === 'undefined') return
    // As a video is heard: an iPhone's silent switch mutes a page's sounds, not what it plays.
    const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession
    if (session) session.type = 'playback'
    this.context = new AudioContext({ latencyHint: 'interactive' })
    this.master = this.context.createGain()
    this.musicGain = this.context.createGain()
    this.effectsGain = this.context.createGain()
    this.musicGain.connect(this.master)
    this.effectsGain.connect(this.master)
    this.master.connect(this.context.destination)
  }

  get audible(): boolean {
    return this.context !== null
  }

  get playing(): boolean {
    return this.running
  }

  get rate(): number {
    return this.speed
  }

  /** Decodes a fetched file; null muted or if it is not audio the browser reads. */
  async decode(bytes: ArrayBuffer): Promise<AudioBuffer | null> {
    if (!this.context) return null
    // (decodeAudioData takes the bytes away, whether it reads them or not)
    const ogg = isOgg(bytes) ? bytes.slice(0) : null
    try {
      return await this.context.decodeAudioData(bytes)
    } catch {
      return ogg ? decodeOgg(ogg).catch(() => null) : null
    }
  }

  /** The song; chart time 0 is its start. Heard from the next start on. */
  setMusic(buffer: AudioBuffer | null): void {
    this.music = buffer
    if (this.running) this.move(this.tick())
  }

  get musicLength(): number {
    return this.music?.duration ?? 0
  }

  /** What the play makes heard, in order of time. */
  setSounds(sounds: Sound[]): void {
    this.sounds = sounds
    if (!this.running || !this.context) return
    // The song plays on: only what was handed over and has not begun yet is taken back.
    const now = this.context.currentTime
    for (const planned of this.scheduled.filter(({ at }) => at > now)) {
      planned.node.onended = null
      planned.node.stop()
      planned.node.disconnect()
      if (this.voices.get(planned.voice) === planned.node) this.voices.delete(planned.voice)
    }
    this.scheduled = this.scheduled.filter(({ at }) => at <= now)
    this.next = this.firstFrom(this.place + (now - this.anchor) * this.speed)
    this.schedule()
  }

  /** What the sound of a number is; `seat` matters to those that are a seat's own. */
  setBuffer(sound: number, buffer: AudioBuffer, seat: Seat = 1): void {
    this.buffers.set(voiceOf({ sound, seat }), buffer)
  }

  /** A sound now, as soon as the audio can have it: a press that was not known ahead. */
  strike(sound: number, seat: Seat = 1): void {
    const voice = voiceOf({ sound, seat })
    const buffer = this.buffers.get(voice)
    if (this.context && buffer) this.sing(this.context, voice, buffer, this.context.currentTime)
  }

  setVolumes(volumes: Partial<Volumes>, effectsOn = this.effectsOn): void {
    this.volumes = { ...this.volumes, ...volumes }
    this.effectsOn = effectsOn
    if (!this.master || !this.musicGain || !this.effectsGain) return
    this.master.gain.value = this.volumes.master
    this.musicGain.gain.value = this.volumes.music
    this.effectsGain.gain.value = effectsOn ? this.volumes.effects : 0
  }

  /** The song fades out from chart time `from` to `to` (the ending's), and is silent after. */
  setFade(from: number, to: number): void {
    this.fade = to > from ? [from, to] : null
    if (!this.running || !this.context || !this.musicFade) return
    const { gain } = this.musicFade
    const at = Math.max(this.context.currentTime, this.anchor)
    gain.cancelScheduledValues(0)
    if (this.fade) this.shapeFade(gain, at, this.place + (at - this.anchor) * this.speed, this.speed)
    else gain.setValueAtTime(1, at)
  }

  /**
   * The song's loudness (0–1) on `gain` from audio time `at`, at which the play is at chart time
   * `place` going at `speed`.
   */
  private shapeFade(gain: AudioParam, at: number, place: number, speed: number): void {
    const fade = this.fade
    if (!fade) return
    const [from, to] = fade
    const level = (time: number) => Math.min(Math.max(1 - (time - from) / (to - from), 0), 1)
    gain.setValueAtTime(level(place), at)
    if (place >= to) return
    const start = Math.max(from, place)
    gain.setValueAtTime(level(start), at + (start - place) / speed)
    gain.linearRampToValueAtTime(0, at + (to - place) / speed)
  }

  /** Seconds the chart (and its sounds) are behind the song; positive delays the chart. */
  setLead(seconds: number): void {
    this.lead = seconds
    if (this.running) this.move(this.tick())
  }

  /** The chart time at a reading of the page's clock (an event's `timeStamp`, in ms), as the ear had it then. */
  timeAt(stamp: number): number {
    if (!this.running) return this.place
    return Math.max(this.shown + (Math.min(stamp, performance.now()) / 1000 - this.shownAt) * this.speed, this.place)
  }

  /** The reading of the clock sounds are scheduled on. */
  private clock(): number {
    return this.context ? this.context.currentTime : performance.now() / 1000
  }

  /** The reading of that clock for what is leaving the speakers now. */
  private heard(): number {
    if (!this.context) return performance.now() / 1000
    const stamp = this.context.getOutputTimestamp?.()
    if (stamp?.performanceTime && stamp.contextTime !== undefined && stamp.contextTime > 0) {
      return stamp.contextTime + (performance.now() - stamp.performanceTime) / 1000
    }
    return this.context.currentTime - (this.context.outputLatency || this.context.baseLatency || 0)
  }

  /** Chart time as of the last tick. */
  get time(): number {
    return this.running ? Math.max(this.shown, this.place) : this.place
  }

  /** Brings the chart time on to now, and gives it. */
  tick(): number {
    if (!this.running) return this.place
    const now = performance.now() / 1000
    const wanted = this.place + (this.heard() - this.anchor) * this.speed
    // Between two ticks the page's clock carries it; the audio's reading, which comes in
    // steps, only pulls it a little, and never back. Far apart (the tab slept), and until what was
    // started is heard, it is set.
    const carried = this.shown + (now - this.shownAt) * this.speed
    const off = wanted - carried
    if (Math.abs(off) > 0.05 || this.shown < this.place) this.shown = wanted
    else this.shown = Math.max(this.shown, carried + Math.sign(off) * Math.min(Math.abs(off) * 0.1, 0.002))
    this.shownAt = now
    return this.time
  }

  /**
   * Starts from where it stands. Resolves false if the browser will not let the page be heard
   * yet (no gesture so far): the play stays paused.
   */
  async play(): Promise<boolean> {
    if (this.running) return true
    if (this.context && this.context.state !== 'running') {
      try {
        await Promise.race([this.context.resume(), new Promise((resolve) => setTimeout(resolve, 400))])
      } catch {
        // Falls through to the check below.
      }
      // (Read again: `resume` changed it.)
      if ((this.context.state as AudioContextState) !== 'running') return false
    }
    this.start()
    return true
  }

  pause(): void {
    if (!this.running) return
    this.place = this.time
    this.running = false
    this.silence()
  }

  /** To a chart time, and optionally another rate; goes on playing if it was. */
  move(time: number, rate = this.speed): void {
    const running = this.running
    if (running) {
      this.running = false
      this.silence()
    }
    this.place = time
    this.speed = rate
    if (running) this.start()
  }

  private start(): void {
    this.running = true
    const after = this.context ? START_AFTER : 0
    this.anchor = this.clock() + after
    this.shown = this.place - after * this.speed
    this.shownAt = performance.now() / 1000
    if (this.context && this.music && this.musicGain) {
      // The song's place for chart time t is t + lead; before its start, it waits.
      const position = this.place + this.lead
      if (position < this.music.duration) {
        const node = this.context.createBufferSource()
        node.buffer = this.music
        node.playbackRate.value = this.speed
        const fade = this.context.createGain()
        this.shapeFade(fade.gain, this.anchor, this.place, this.speed)
        node.connect(fade)
        fade.connect(this.musicGain)
        this.musicFade = fade
        if (position >= 0) node.start(this.anchor, position)
        else node.start(this.anchor - position / this.speed, 0)
        this.musicNode = node
      }
    }
    this.next = this.firstFrom(this.place)
    this.schedule()
    if (this.context) this.timer = window.setInterval(() => this.schedule(), EVERY)
  }

  private firstFrom(time: number): number {
    let [low, high] = [0, this.sounds.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if (this.sounds[middle].time < time) low = middle + 1
      else high = middle
    }
    return low
  }

  /** Hands the audio thread the sounds due in the next stretch; one already late is left out. */
  private schedule(): void {
    const context = this.context
    if (!context || !this.effectsGain || !this.running) return
    const now = context.currentTime
    const until = this.place + (now + AHEAD - this.anchor) * this.speed
    while (this.next < this.sounds.length && this.sounds[this.next].time <= until) {
      const { time, ...sound } = this.sounds[this.next]
      this.next += 1
      const voice = voiceOf(sound)
      const buffer = this.buffers.get(voice)
      const when = this.anchor + (time - this.place) / this.speed
      if (!buffer || when < now) continue
      this.sing(context, voice, buffer, when)
    }
  }

  /** A sound at audio time `at`, cutting off the last of its voice. */
  private sing(context: AudioContext, voice: Voice, buffer: AudioBuffer, at: number): void {
    if (!this.effectsGain) return
    const node = context.createBufferSource()
    node.buffer = buffer
    node.connect(this.effectsGain)
    const before = this.voices.get(voice)
    if (before) cut(before, at)
    node.start(at)
    this.voices.set(voice, node)
    const planned = { node, voice, at }
    this.scheduled.push(planned)
    node.onended = () => {
      const index = this.scheduled.indexOf(planned)
      if (index >= 0) this.scheduled.splice(index, 1)
      if (this.voices.get(voice) === node) this.voices.delete(voice)
    }
  }

  /**
   * Everything heard from chart time `from` to `to` at `rate`, mixed as the speakers would have
   * it (the volumes and the lead as they are now, the drum on or off as said), without playing it:
   * a video's sound. Null with no audio at all.
   */
  async render(from: number, to: number, rate = 1, effectsOn = this.effectsOn, sampleRate = 48000): Promise<AudioBuffer | null> {
    if (!this.context || !(to > from) || !(rate > 0)) return null
    const length = Math.ceil(((to - from) / rate) * sampleRate)
    const offline = new OfflineAudioContext({ numberOfChannels: 2, length, sampleRate })
    const master = offline.createGain()
    const music = offline.createGain()
    const effects = offline.createGain()
    master.gain.value = this.volumes.master
    music.gain.value = this.volumes.music
    effects.gain.value = effectsOn ? this.volumes.effects : 0
    music.connect(master)
    effects.connect(master)
    master.connect(offline.destination)
    // As start() has it, with the play starting at `from` at the context's 0.
    if (this.music) {
      const position = from + this.lead
      if (position < this.music.duration) {
        const node = offline.createBufferSource()
        node.buffer = this.music
        node.playbackRate.value = rate
        const fade = offline.createGain()
        this.shapeFade(fade.gain, 0, from, rate)
        node.connect(fade)
        fade.connect(music)
        if (position >= 0) node.start(0, position)
        else node.start(-position / rate, 0)
      }
    }
    const voices = new Map<Voice, AudioBufferSourceNode>()
    for (let i = this.firstFrom(from); i < this.sounds.length && this.sounds[i].time < to; i++) {
      const { time, ...sound } = this.sounds[i]
      const voice = voiceOf(sound)
      const buffer = this.buffers.get(voice)
      if (!buffer) continue
      const node = offline.createBufferSource()
      node.buffer = buffer
      node.connect(effects)
      const when = (time - from) / rate
      const before = voices.get(voice)
      if (before) cut(before, when)
      node.start(when)
      voices.set(voice, node)
    }
    return offline.startRendering()
  }

  private silence(): void {
    if (this.timer !== null) window.clearInterval(this.timer)
    this.timer = null
    for (const node of [this.musicNode, ...this.scheduled.map(({ node }) => node)]) {
      if (!node) continue
      node.onended = null
      try {
        node.stop()
      } catch {
        // Never started.
      }
      node.disconnect()
    }
    this.musicFade?.disconnect()
    this.musicFade = null
    this.musicNode = null
    this.scheduled = []
    this.voices.clear()
  }

  destroy(): void {
    this.running = false
    this.silence()
    void this.context?.close()
    this.context = null
  }

  /** For the page's own tests: whether nothing is heard by design. */
  get muted(): boolean {
    return this.mute
  }
}
