// The controls over the picture, as a video site has them: the progress bar, play and pause,
// the time, the speed, the settings, fullscreen; the keys and the gestures on the picture; making
// a video of the play. All of it is ordinary HTML over the canvas; the player draws nothing of it.

import type { HandsMode, HandsView, Player } from '../engine/player'
import type { Words } from './strings'

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2]
const STORE = 'OTViewPlayer.v1'
/** Seconds a horizontal drag across the whole picture moves the play by. */
const DRAG_SPAN = 60
const HOLD_MS = 450
const IDLE_MS = 2600

export type Settings = {
  /** How many times as far apart the notes are drawn. */
  spread: number
  volume: number
  muted: boolean
  music: number
  hitSounds: boolean
  hitVolume: number
  /** Milliseconds the chart and its sounds are behind the song. */
  offset: number
  stage: boolean
  don: boolean
  /** How a recorded play's virtual hands are shown, and from where. */
  hands: HandsMode
  handsView: HandsView
  stats: boolean
  autoplay: boolean
  guideSeen: boolean
  /** Frames a second of an exported video. */
  videoFps: number
}

/** The order the hands' button goes through. */
const HANDS_MODES: HandsMode[] = ['corner', 'full', 'off']

/** The frame rates a video can be made at. */
const VIDEO_FPS = [30, 60, 120]

const defaults: Settings = {
  spread: 1,
  volume: 1,
  muted: false,
  music: 1,
  hitSounds: true,
  hitVolume: 0.8,
  offset: 0,
  stage: true,
  don: true,
  hands: 'corner',
  handsView: 'player',
  stats: false,
  autoplay: false,
  guideSeen: false,
  videoFps: 60,
}

export function readSettings(): Settings {
  try {
    const stored = JSON.parse(localStorage.getItem(STORE) ?? '{}') as Partial<Settings>
    return { ...defaults, ...stored }
  } catch {
    return { ...defaults }
  }
}

function writeSettings(settings: Settings): void {
  try {
    localStorage.setItem(STORE, JSON.stringify(settings))
  } catch {
    // A page that may not keep anything still plays.
  }
}

const icons = {
  play: 'M8 5.2v13.6a.8.8 0 0 0 1.2.7l11-6.8a.8.8 0 0 0 0-1.4l-11-6.8a.8.8 0 0 0-1.2.7z',
  pause: 'M7 5h3.2a.8.8 0 0 1 .8.8v12.4a.8.8 0 0 1-.8.8H7a.8.8 0 0 1-.8-.8V5.8A.8.8 0 0 1 7 5zm6.8 0H17a.8.8 0 0 1 .8.8v12.4a.8.8 0 0 1-.8.8h-3.2a.8.8 0 0 1-.8-.8V5.8a.8.8 0 0 1 .8-.8z',
  restart: 'M12 5a7 7 0 1 1-6.7 9h2.1A5 5 0 1 0 12 7c-1.4 0-2.6.6-3.5 1.5L11 11H5V5l2.1 2.1A7 7 0 0 1 12 5z',
  volume: 'M4 9.5v5h3.5L12 19V5L7.5 9.5H4zm11.5 2.5a4 4 0 0 0-2-3.5v7a4 4 0 0 0 2-3.5zm-2-7.6v2.1a6 6 0 0 1 0 11v2.1a8 8 0 0 0 0-15.2z',
  muted: 'M4 9.5v5h3.5L12 19V5L7.5 9.5H4zm15.3-.4-1.4-1.4L15.5 10l-2.4-2.3-1.4 1.4 2.4 2.4-2.4 2.4 1.4 1.4 2.4-2.4 2.4 2.4 1.4-1.4-2.4-2.4 2.4-2.4z',
  settings: 'M3 6h10v2H3zM17 6h4v2h-4zM13 4h2v6h-2zM3 11h4v2H3zM11 11h10v2H11zM7 9h2v6H7zM3 16h12v2H3zM19 16h2v2h-2zM15 14h2v6h-2z',
  // Two sticks over a drum.
  hands: 'M4.2 3.2 11 8.6l-1.1 1.5-6.9-5.3zm15.6 0L13 8.6l1.1 1.5 6.9-5.3zM12 10.5c4.6 0 8 1.5 8 3.6v2.8c0 2.2-3.4 3.9-8 3.9s-8-1.7-8-3.9v-2.8c0-2.1 3.4-3.6 8-3.6zm0 1.8c-3.6 0-6 1-6 1.8s2.4 1.8 6 1.8 6-1 6-1.8-2.4-1.8-6-1.8z',
  fullscreen: 'M5 5h5v2H7v3H5V5zm9 0h5v5h-2V7h-3V5zM5 14h2v3h3v2H5v-5zm12 0h2v5h-5v-2h3v-3z',
  shrink: 'M8 5h2v5H5V8h3V5zm6 0h2v3h3v2h-5V5zM5 14h5v5H8v-3H5v-2zm9 0h5v2h-3v3h-2v-5z',
}

function svg(path: string): string {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', html = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (html) node.innerHTML = html
  return node
}

/** Keeps a drag's events coming to where it began; a pointer the browser no longer knows is let be. */
function capture(node: HTMLElement, event: PointerEvent): void {
  try {
    node.setPointerCapture(event.pointerId)
  } catch {
    // The drag still works while the pointer stays over the element.
  }
}

/** m:ss of a chart time; the lead-in before the song reads 0:00. */
export function clockText(seconds: number): string {
  const whole = Math.max(Math.floor(seconds), 0)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

export type ControlsOptions = {
  /**
   * Where the keyboard shortcuts are heard. 'page' (the default): anywhere on the page, for a page
   * that is only the player. 'player': only while the player has the focus (it takes it when it
   * is clicked) or fills the screen, for a player among other things on a page, whose keys are
   * that page's.
   */
  keys?: 'page' | 'player'
}

export class Controls {
  readonly settings: Settings
  /** Ends what listens outside the player's own element (destroy). */
  private readonly gone = new AbortController()
  private readonly watcher = new ResizeObserver(() => this.player?.redraw())
  private player: Player | null = null
  private readonly shield = el('div', 'otp-shield')
  private readonly center = el('div', 'otp-center')
  private readonly note = el('div', 'otp-note')
  private readonly toast = el('div', 'otp-toast')
  private readonly stats = el('div', 'otp-stats')
  private readonly result = el('div', 'otp-result')
  private readonly bar = el('div', 'otp-bar')
  private readonly progress = el('div', 'otp-progress')
  private readonly track = el('div', 'otp-track')
  private readonly fill = el('div', 'otp-fill')
  private readonly thumb = el('div', 'otp-thumb')
  private readonly tip = el('div', 'otp-tip')
  private readonly playButton = el('button')
  private readonly time = el('div', 'otp-time')
  private readonly volumeButton = el('button')
  private readonly volumeSlider = el('input')
  private readonly rateButton = el('button', 'otp-rate')
  private readonly handsButton = el('button')
  private readonly fullButton = el('button')
  private readonly menu = el('div', 'otp-menu')
  private readonly panel = el('div', 'otp-panel')
  private readonly guide = el('div', 'otp-guide otp-veil')
  private readonly exporter = el('div', 'otp-export otp-veil')
  private readonly exportBar = el('div', 'otp-export-fill')
  private readonly exportText = el('p', 'otp-export-text')
  /** The video's frame rate, chosen before it is made; the meter shows while it is. */
  private readonly exportChoice = el('div', 'otp-field otp-export-fps')
  private readonly exportMeter = el('div', 'otp-export-bar')
  private readonly exportStart = el('button', 'otp-primary')
  /** Stops the video being made. */
  private exportStop: AbortController | null = null
  private raf = 0
  private idleTimer = 0
  private toastTimer = 0
  private shownTime = ''
  private shownStats = 0
  /** The rate to go back to when a held 2× ends. */
  private heldFrom: number | null = null
  private scrubbing = false
  private resumeAfterWheel = 0
  private wheelWasPlaying = false
  private routeField: HTMLElement | null = null
  /** What is about the hands: shown for a recorded play. */
  private handsFields: HTMLElement[] = []
  private readonly handsSelect = el('select')

  constructor(
    private readonly root: HTMLElement,
    private readonly words: Words,
    private readonly options: ControlsOptions = {},
  ) {
    this.settings = readSettings()
    root.classList.add('otp', 'otp-loading')
    root.tabIndex = 0
    this.build()
    this.listen()
  }

  private build(): void {
    const w = this.words
    this.center.append(el('div', 'otp-big', svg(icons.play)), el('div', 'otp-spinner'), this.note)
    this.stats.hidden = true
    this.result.hidden = true
    this.menu.hidden = true
    this.panel.hidden = true
    this.guide.hidden = true

    this.track.setAttribute('aria-hidden', 'true')
    this.progress.append(this.track, this.fill, this.thumb, this.tip)
    this.progress.setAttribute('role', 'slider')
    this.progress.tabIndex = 0

    const button = (node: HTMLButtonElement, icon: string, label: string) => {
      node.innerHTML = svg(icon)
      node.title = label
      node.setAttribute('aria-label', label)
      return node
    }
    const restart = button(el('button'), icons.restart, w.restart)
    restart.addEventListener('click', () => this.restart())
    button(this.playButton, icons.play, w.play)
    this.playButton.addEventListener('click', () => this.player?.toggle())

    const volume = el('div', 'otp-volume')
    button(this.volumeButton, icons.volume, w.volume)
    this.volumeButton.addEventListener('click', () => this.setMuted(!this.settings.muted))
    Object.assign(this.volumeSlider, { type: 'range', min: '0', max: '1', step: '0.05', value: String(this.settings.volume) })
    this.volumeSlider.setAttribute('aria-label', w.volume)
    this.volumeSlider.addEventListener('input', () => this.setVolume(Number(this.volumeSlider.value)))
    volume.append(this.volumeButton, this.volumeSlider)

    this.rateButton.textContent = '1×'
    this.rateButton.title = w.speed
    this.rateButton.addEventListener('click', () => this.toggle(this.menu))
    for (const speed of SPEEDS) {
      const item = el('button', '', `${speed}×`)
      item.setAttribute('role', 'menuitemradio')
      item.dataset.speed = String(speed)
      item.addEventListener('click', () => {
        this.player?.setRate(speed)
        this.menu.hidden = true
      })
      this.menu.append(item)
    }
    const settings = button(el('button'), icons.settings, w.settings)
    settings.addEventListener('click', () => this.toggle(this.panel))
    button(this.handsButton, icons.hands, w.hands)
    this.handsButton.hidden = true
    this.handsButton.addEventListener('click', () => {
      const s = this.settings
      s.hands = HANDS_MODES[(HANDS_MODES.indexOf(s.hands) + 1) % HANDS_MODES.length]
      this.apply()
      this.flash(`${w.hands} · ${this.handsWord(s.hands)}`)
    })
    button(this.fullButton, icons.fullscreen, w.fullscreen)
    this.fullButton.addEventListener('click', () => this.fullscreen())

    const row = el('div', 'otp-row')
    row.append(this.playButton, restart, this.time, el('div', 'otp-spacer'), volume, this.rateButton, this.handsButton, settings, this.fullButton)
    this.bar.append(this.progress, row)
    this.buildPanel()
    this.buildGuide()
    this.buildExport()
    this.root.append(this.shield, this.center, this.result, this.toast, this.stats, this.bar, this.menu, this.panel, this.guide, this.exporter)
  }

  private buildPanel(): void {
    const w = this.words
    const s = this.settings
    this.panel.append(el('h2', '', w.settings))
    const field = (label: string, control: HTMLElement, hint = '', readout?: HTMLElement) => {
      const row = el('div', 'otp-field')
      const name = el('label', '', label)
      row.append(name, readout ?? control)
      if (readout) row.append(control)
      if (hint) row.append(el('small', '', hint))
      this.panel.append(row)
      return row
    }
    const slider = (min: number, max: number, step: number, value: number) => {
      const input = el('input')
      Object.assign(input, { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value) })
      return input
    }
    const toggle = (key: 'hitSounds' | 'stage' | 'don' | 'stats' | 'autoplay', label: string) => {
      const input = el('input', 'otp-switch')
      input.type = 'checkbox'
      input.checked = s[key]
      input.setAttribute('aria-label', label)
      input.addEventListener('change', () => {
        s[key] = input.checked
        this.apply()
      })
      return field(label, input)
    }

    const spreadOut = el('output', '', s.spread.toFixed(1))
    const spread = slider(0.5, 4, 0.1, s.spread)
    spread.addEventListener('input', () => {
      s.spread = Number(spread.value)
      spreadOut.textContent = s.spread.toFixed(1)
      this.apply()
    })
    field(w.scroll, spread, '', spreadOut)

    const route = el('select')
    for (const [value, label] of [
      [-1, w.routeAuto],
      [0, w.routeNormal],
      [1, w.routeExpert],
      [2, w.routeMaster],
    ] as const) {
      const option = el('option', '', label)
      option.value = String(value)
      route.append(option)
    }
    route.addEventListener('change', () => this.player?.setRoute(Number(route.value)))
    this.routeField = field(w.route, route)
    this.routeField.hidden = true

    const musicOut = el('output', '', `${Math.round(s.music * 100)}%`)
    const music = slider(0, 1, 0.05, s.music)
    music.addEventListener('input', () => {
      s.music = Number(music.value)
      musicOut.textContent = `${Math.round(s.music * 100)}%`
      this.apply()
    })
    field(w.music, music, '', musicOut)

    toggle('hitSounds', w.hitSound)
    const hitOut = el('output', '', `${Math.round(s.hitVolume * 100)}%`)
    const hit = slider(0, 1, 0.05, s.hitVolume)
    hit.addEventListener('input', () => {
      s.hitVolume = Number(hit.value)
      hitOut.textContent = `${Math.round(s.hitVolume * 100)}%`
      this.apply()
    })
    field(`${w.hitSound} · ${w.volume}`, hit, '', hitOut)

    const offset = el('input')
    Object.assign(offset, { type: 'number', step: '5', value: String(s.offset) })
    offset.setAttribute('aria-label', w.offset)
    const reset = el('button', 'otp-link', w.reset)
    const setOffset = (value: number) => {
      s.offset = Number.isFinite(value) ? Math.min(Math.max(Math.round(value), -2000), 2000) : 0
      offset.value = String(s.offset)
      this.apply()
    }
    offset.addEventListener('change', () => setOffset(Number(offset.value)))
    reset.addEventListener('click', () => setOffset(0))
    const inline = el('div', 'otp-inline')
    inline.append(offset, el('span', '', 'ms'), reset)
    field(w.offset, inline, w.offsetHint)

    toggle('stage', w.stage)
    toggle('don', w.don)
    const choice = (select: HTMLSelectElement, label: string, values: readonly (readonly [string, string])[], chosen: string, choose: (value: string) => void) => {
      for (const [value, name] of values) {
        const option = el('option', '', name)
        option.value = value
        select.append(option)
      }
      select.value = chosen
      select.setAttribute('aria-label', label)
      select.addEventListener('change', () => {
        choose(select.value)
        this.apply()
      })
      const row = field(label, select)
      row.hidden = true
      this.handsFields.push(row)
    }
    choice(this.handsSelect, w.hands, (['off', 'corner', 'full'] as const).map((mode) => [mode, this.handsWord(mode)]), s.hands, (mode) => (s.hands = mode as HandsMode))
    choice(
      el('select'),
      w.handsView,
      [
        ['player', w.viewPlayer],
        ['shoulder', w.viewShoulder],
        ['side', w.viewSide],
        ['cabinet', w.viewCabinet],
      ],
      s.handsView,
      (view) => (s.handsView = view as HandsView),
    )
    toggle('stats', w.stats)
    toggle('autoplay', w.autoplay)
    const help = el('button', 'otp-link', w.help)
    help.addEventListener('click', () => {
      this.panel.hidden = true
      this.guide.hidden = false
    })
    const last = el('div', 'otp-field otp-links')
    last.append(help)
    // Where the browser has WebCodecs (Player.canExportVideo; the player is not here yet).
    if (typeof VideoEncoder === 'function') {
      const video = el('button', 'otp-link', w.exportVideo)
      video.addEventListener('click', () => {
        this.panel.hidden = true
        this.openExport()
      })
      last.append(video)
    }
    this.panel.append(last)
  }

  private handsWord(mode: HandsMode): string {
    const w = this.words
    return mode === 'off' ? w.handsOff : mode === 'corner' ? w.handsCorner : w.handsFull
  }

  private buildExport(): void {
    const w = this.words
    this.exporter.hidden = true
    const card = el('div', 'otp-card')
    card.setAttribute('role', 'dialog')
    card.setAttribute('aria-label', w.exportVideo)
    const meter = this.exportMeter
    meter.setAttribute('role', 'progressbar')
    meter.setAttribute('aria-valuemin', '0')
    meter.setAttribute('aria-valuemax', '100')
    meter.append(this.exportBar)
    // The frame rate: a row of choices, the one set pressed.
    const rates = el('div', 'otp-export-rates')
    rates.setAttribute('role', 'radiogroup')
    rates.setAttribute('aria-label', w.exportFps)
    for (const fps of VIDEO_FPS) {
      const choice = el('button', '', `${fps}`)
      choice.setAttribute('role', 'radio')
      choice.dataset.fps = String(fps)
      choice.addEventListener('click', () => {
        this.settings.videoFps = fps
        writeSettings(this.settings)
        this.showFps()
      })
      rates.append(choice)
    }
    this.exportChoice.append(el('span', '', w.exportFps), rates)
    this.exportStart.textContent = w.exportStart
    this.exportStart.addEventListener('click', () => void this.exportVideo())
    const footer = el('footer')
    const cancel = el('button', 'otp-link', w.exportCancel)
    cancel.addEventListener('click', () => {
      if (this.exportStop) this.exportStop.abort()
      else this.closeExport()
    })
    footer.append(this.exportText, cancel, this.exportStart)
    card.append(el('h2', '', w.exportVideo), el('p', 'otp-export-hint', w.exportHint), this.exportChoice, meter, footer)
    this.exporter.append(card)
  }

  private showFps(): void {
    const chosen = VIDEO_FPS.includes(this.settings.videoFps) ? this.settings.videoFps : 60
    for (const choice of this.exportChoice.querySelectorAll<HTMLButtonElement>('[data-fps]')) {
      choice.setAttribute('aria-checked', String(Number(choice.dataset.fps) === chosen))
    }
  }

  /** The export's dialog, open on the choice of frame rate. */
  private openExport(): void {
    if (!this.player?.state.info || this.exportStop) return
    this.showFps()
    this.exportChoice.hidden = this.exportStart.hidden = false
    this.exportMeter.hidden = true
    this.exportText.textContent = ''
    this.exporter.hidden = false
    this.exportStart.focus()
  }

  private closeExport(): void {
    this.exporter.hidden = true
    this.root.focus()
  }

  /** Makes a video of the play at the frame rate chosen and hands it to the browser to save. */
  private async exportVideo(): Promise<void> {
    const player = this.player
    const info = player?.state.info
    if (!player || !info || this.exportStop) return
    const w = this.words
    const stop = new AbortController()
    this.exportStop = stop
    const meter = this.exportMeter
    const show = (done: number | null) => {
      const percent = done === null ? 0 : Math.floor(done * 100)
      this.exportBar.style.width = `${percent}%`
      meter.setAttribute('aria-valuenow', String(percent))
      this.exportText.textContent = done === null ? w.exportPreparing : `${percent}%`
    }
    show(null)
    this.exportChoice.hidden = this.exportStart.hidden = true
    meter.hidden = false
    this.exporter.hidden = false
    const fps = VIDEO_FPS.includes(this.settings.videoFps) ? this.settings.videoFps : 60
    try {
      const video = await player.exportVideo({ signal: stop.signal, onProgress: show, fps })
      const name = `${(info.title || 'chart').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || 'chart'}${video.extension}`
      const url = URL.createObjectURL(video.blob)
      const link = el('a')
      link.href = url
      link.download = name
      link.click()
      // The browser has begun saving it by now; the address is let go of a while later.
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (error) {
      if (!stop.signal.aborted) {
        console.warn('The video could not be made.', error)
        this.flash(error instanceof Error && error.message === 'VIDEO_UNSUPPORTED' ? w.exportUnsupported : w.exportFailed)
      }
    } finally {
      this.exportStop = null
      this.closeExport()
    }
  }

  private buildGuide(): void {
    const w = this.words
    const card = el('div', 'otp-card')
    card.setAttribute('role', 'dialog')
    card.setAttribute('aria-label', w.guide)
    const list = el('dl')
    for (const [what, does] of [
      [w.guideClick, w.guideClickDo],
      [w.guideWheel, w.guideWheelDo],
      [w.guideArrows, w.guideArrowsDo],
      [w.guideHold, w.guideHoldDo],
      [w.guideBar, w.guideBarDo],
      [w.guideFull, w.guideFullDo],
      [w.guideVolume, w.guideVolumeDo],
    ]) {
      list.append(el('dt', '', what), el('dd', '', does))
    }
    const footer = el('footer')
    const keep = el('label')
    const check = el('input')
    check.type = 'checkbox'
    check.checked = this.settings.guideSeen
    keep.append(check, document.createTextNode(w.dontShow))
    const begin = el('button', 'otp-primary', w.begin)
    begin.addEventListener('click', () => {
      this.settings.guideSeen = check.checked
      writeSettings(this.settings)
      this.guide.hidden = true
      this.root.focus()
    })
    footer.append(keep, begin)
    card.append(el('h2', '', w.guide), list, footer)
    this.guide.append(card)
  }

  /**
   * Takes the controls out of the page: what they put into the element, and what they listen to
   * outside it. The player is its owner's to destroy.
   */
  destroy(): void {
    this.exportStop?.abort()
    this.gone.abort()
    this.watcher.disconnect()
    cancelAnimationFrame(this.raf)
    window.clearTimeout(this.toastTimer)
    window.clearTimeout(this.idleTimer)
    window.clearTimeout(this.resumeAfterWheel)
    this.player = null
    for (const part of [this.shield, this.center, this.result, this.toast, this.stats, this.bar, this.menu, this.panel, this.guide, this.exporter]) part.remove()
    this.root.classList.remove('otp', 'otp-loading', 'otp-playing', 'otp-idle')
  }

  /** Whether a key pressed on `target` is the player's to act on. */
  private hears(target: EventTarget | null): boolean {
    if (this.options.keys !== 'player') return true
    return document.fullscreenElement === this.root || (target instanceof Node && this.root.contains(target))
  }

  /** The player is there: the controls act on it from now on. */
  attach(player: Player): void {
    this.player = player
    player.onChange(() => this.sync())
    this.apply()
    this.sync()
    cancelAnimationFrame(this.raf)
    this.raf = requestAnimationFrame(this.frame)
  }

  /** A chart was opened: its marks on the bar, and the guide the first time. */
  opened(): void {
    const player = this.player
    const state = player?.state
    if (!player || !state?.info) return
    this.root.classList.remove('otp-loading')
    this.setNote('')
    this.track.replaceChildren()
    const span = player.end - player.begin
    for (const [from, to] of state.result?.gogos ?? []) {
      const mark = el('div', 'otp-mark')
      mark.style.left = `${((from - player.begin) / span) * 100}%`
      mark.style.width = `${((Math.min(to, player.end) - from) / span) * 100}%`
      this.track.append(mark)
    }
    if (this.routeField) this.routeField.hidden = !state.info.branches || state.info.replay
    if (!this.settings.guideSeen) this.guide.hidden = false
    this.apply()
    this.sync()
  }

  setLoading(loading: boolean): void {
    this.root.classList.toggle('otp-loading', loading)
  }

  /** A line under the middle of the picture; empty takes it away. */
  setNote(text: string): void {
    this.note.textContent = text
  }

  private flash(text: string, hold = false): void {
    this.toast.textContent = text
    this.toast.classList.add('on')
    window.clearTimeout(this.toastTimer)
    if (!hold) this.toastTimer = window.setTimeout(() => this.toast.classList.remove('on'), 900)
  }

  /** The settings as they stand go to the player, and are kept. */
  private apply(): void {
    const s = this.settings
    const player = this.player
    writeSettings(s)
    this.stats.hidden = !s.stats
    this.volumeSlider.value = String(s.muted ? 0 : s.volume)
    this.handsSelect.value = s.hands
    this.handsButton.setAttribute('aria-pressed', String(s.hands !== 'off'))
    this.volumeButton.innerHTML = svg(s.muted || s.volume === 0 ? icons.muted : icons.volume)
    if (!player) return
    player.setSpread(s.spread)
    player.setVolumes({ master: s.muted ? 0 : s.volume, music: s.music, effects: s.hitVolume }, s.hitSounds)
    player.setLead(s.offset)
    player.setVisible('stage', s.stage)
    player.setVisible('don', s.don)
    player.setHands(s.hands, s.handsView)
  }

  private setVolume(volume: number): void {
    this.settings.volume = Math.min(Math.max(volume, 0), 1)
    this.settings.muted = false
    this.apply()
    this.flash(`${this.words.volume} ${Math.round(this.settings.volume * 100)}%`)
  }

  private setMuted(muted: boolean): void {
    this.settings.muted = muted
    this.apply()
  }

  private restart(): void {
    const player = this.player
    if (!player) return
    player.seek(player.begin)
    void player.start()
  }

  private toggle(popup: HTMLElement): void {
    const open = popup.hidden
    this.menu.hidden = true
    this.panel.hidden = true
    popup.hidden = !open
  }

  private fullscreen(): void {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void this.root.requestFullscreen?.().catch(() => undefined)
  }

  /** What changes rarely: the buttons' faces, the result. */
  private sync(): void {
    const w = this.words
    const state = this.player?.state
    if (!state) return
    this.root.classList.toggle('otp-playing', state.playing)
    this.playButton.innerHTML = svg(state.playing ? icons.pause : icons.play)
    const label = state.playing ? w.pause : w.play
    this.playButton.title = label
    this.playButton.setAttribute('aria-label', label)
    this.rateButton.textContent = `${state.rate}×`
    for (const item of this.menu.querySelectorAll('button')) {
      item.setAttribute('aria-checked', String(Number(item.dataset.speed) === state.rate))
    }
    if (state.blocked && !state.playing) this.setNote(w.blocked)
    else if (this.note.textContent === w.blocked) this.setNote('')
    this.handsButton.hidden = !state.hands
    for (const row of this.handsFields) row.hidden = !state.hands
    const full = document.fullscreenElement !== null
    this.fullButton.innerHTML = svg(full ? icons.shrink : icons.fullscreen)
    this.fullButton.title = full ? w.exitFullscreen : w.fullscreen

    const result = state.result
    this.result.hidden = !(state.ended && result)
    if (state.ended && result) {
      const cell = (value: string | number, name: string) => `<div><b>${value}</b><span>${name}</span></div>`
      let cells =
        cell(result.clear ? w.clear : w.failed, `${Math.round(result.gauge * 100)}%`) +
        cell(result.score, w.score) +
        cell(result.good, w.good) +
        cell(result.ok, w.ok) +
        cell(result.bad, w.bad) +
        cell(result.rolls, w.rolls) +
        cell(result.maxCombo, w.maxCombo)
      if (state.info?.replay && result.meanMs !== null) {
        cells += cell(`${result.meanMs >= 0 ? '+' : ''}${result.meanMs.toFixed(1)}ms`, `${w.mean} · ${w.early} ${result.early} / ${w.late} ${result.late}`)
      }
      this.result.innerHTML = cells
    }
    this.wake()
  }

  /** What changes every frame: the bar and the time, written straight into the page. */
  private readonly frame = (): void => {
    this.raf = requestAnimationFrame(this.frame)
    const player = this.player
    if (!player) return
    const [begin, end] = [player.begin, player.end]
    const time = player.time
    if (!this.scrubbing) this.place(end > begin ? (time - begin) / (end - begin) : 0)
    const text = `${clockText(time)} <span>/ ${clockText(end)}</span>`
    if (text !== this.shownTime) {
      this.shownTime = text
      this.time.innerHTML = text
      this.progress.setAttribute('aria-valuetext', clockText(time))
    }
    if (this.settings.stats && performance.now() - this.shownStats > 250) {
      this.shownStats = performance.now()
      const { fps, frameMs } = player.numbers
      const play = player.play
      this.stats.textContent =
        `${fps.toFixed(0)} fps  ${frameMs.toFixed(1)} ms\n` +
        `t ${time.toFixed(3)}  ×${player.state.rate}\n` +
        (play ? `${play.good}/${play.ok}/${play.bad}  combo ${play.combo}  ${play.bpm.toFixed(0)} bpm` : '')
    }
  }

  private place(fraction: number): void {
    const percent = `${Math.min(Math.max(fraction, 0), 1) * 100}%`
    this.fill.style.width = percent
    this.thumb.style.left = percent
  }

  /** The controls show, and hide again after a while of nothing while it plays. */
  private wake(): void {
    this.root.classList.remove('otp-idle')
    window.clearTimeout(this.idleTimer)
    this.idleTimer = window.setTimeout(() => {
      const open = !this.menu.hidden || !this.panel.hidden || !this.guide.hidden || !this.exporter.hidden
      if (this.player?.state.playing && !open && !this.scrubbing) this.root.classList.add('otp-idle')
    }, IDLE_MS)
  }

  private hold(on: boolean): void {
    const player = this.player
    if (!player) return
    if (on && this.heldFrom === null && player.state.playing) {
      this.heldFrom = player.state.rate
      player.setRate(2)
      this.flash(this.words.twice, true)
    } else if (!on && this.heldFrom !== null) {
      player.setRate(this.heldFrom)
      this.heldFrom = null
      this.toast.classList.remove('on')
    }
  }

  private nudge(seconds: number): void {
    const player = this.player
    if (!player) return
    player.seek(player.time + seconds)
    this.flash(`${seconds > 0 ? '+' : '−'}${Math.abs(seconds)}s`)
  }

  /** To the bar line before or after where the play stands. */
  private measure(step: number): void {
    const player = this.player
    if (!player) return
    const lines = player.measures()
    const time = player.time
    let to: number | undefined
    if (step > 0) to = lines.find((line) => line > time + 0.001)
    else for (const line of lines) if (line < time - 0.001) to = line
    if (to !== undefined) player.seek(to)
  }

  private listen(): void {
    const root = this.root
    for (const type of ['pointermove', 'pointerdown', 'keydown'] as const) root.addEventListener(type, () => this.wake())
    document.addEventListener(
      'fullscreenchange',
      () => {
        this.sync()
        this.player?.redraw()
      },
      { signal: this.gone.signal },
    )
    this.watcher.observe(root)
    this.listenProgress()
    this.listenPicture()
    this.listenKeys()
    // A click outside an open menu closes it.
    root.addEventListener('pointerdown', (event) => {
      const target = event.target as Node
      if (this.bar.contains(target)) return
      if (!this.menu.contains(target)) this.menu.hidden = true
      if (!this.panel.contains(target)) this.panel.hidden = true
    })
  }

  private listenProgress(): void {
    const at = (event: PointerEvent) => {
      const box = this.progress.getBoundingClientRect()
      return Math.min(Math.max((event.clientX - box.left) / box.width, 0), 1)
    }
    const timeAt = (fraction: number) => {
      const player = this.player
      return player ? player.begin + (player.end - player.begin) * fraction : 0
    }
    const hover = (event: PointerEvent) => {
      const fraction = at(event)
      this.tip.style.left = `${fraction * 100}%`
      this.tip.textContent = clockText(timeAt(fraction))
      return fraction
    }
    this.progress.addEventListener('pointerdown', (event) => {
      if (!this.player) return
      capture(this.progress, event)
      this.scrubbing = true
      this.progress.classList.add('drag')
      const fraction = hover(event)
      this.place(fraction)
      this.player.seek(timeAt(fraction))
    })
    this.progress.addEventListener('pointermove', (event) => {
      const fraction = hover(event)
      if (!this.scrubbing) return
      this.place(fraction)
      this.player?.seek(timeAt(fraction))
    })
    const release = () => {
      this.scrubbing = false
      this.progress.classList.remove('drag')
    }
    this.progress.addEventListener('pointerup', release)
    this.progress.addEventListener('pointercancel', release)
  }

  /** The picture: a click plays and pauses, twice is fullscreen, a drag or the wheel seeks, a hold is 2×. */
  private listenPicture(): void {
    const shield = this.shield
    let down: { x: number; time: number; id: number; wasPlaying: boolean } | null = null
    let dragging = false
    let held = false
    let holdTimer = 0
    shield.addEventListener('pointerdown', (event) => {
      const player = this.player
      if (!player || event.button !== 0) return
      capture(shield, event)
      down = { x: event.clientX, time: player.time, id: event.pointerId, wasPlaying: player.state.playing }
      dragging = held = false
      holdTimer = window.setTimeout(() => {
        if (!down || dragging) return
        held = true
        this.hold(true)
      }, HOLD_MS)
    })
    shield.addEventListener('pointermove', (event) => {
      const player = this.player
      if (!down || !player || event.pointerId !== down.id || held) return
      const moved = event.clientX - down.x
      if (!dragging && Math.abs(moved) < 10) return
      if (!dragging) {
        dragging = true
        this.scrubbing = true
        window.clearTimeout(holdTimer)
        player.pause()
      }
      const to = down.time + (moved / shield.clientWidth) * DRAG_SPAN
      player.scrub(to)
      this.place((Math.min(Math.max(to, player.begin), player.end) - player.begin) / (player.end - player.begin))
      this.flash(clockText(player.time), true)
    })
    const up = (event: PointerEvent) => {
      const player = this.player
      if (!down || !player || event.pointerId !== down.id) return
      window.clearTimeout(holdTimer)
      const was = down
      down = null
      if (held) this.hold(false)
      else if (dragging) {
        this.scrubbing = false
        this.toast.classList.remove('on')
        if (was.wasPlaying) void player.start()
      } else if (event.type === 'pointerup') {
        if (!this.menu.hidden || !this.panel.hidden) {
          this.menu.hidden = this.panel.hidden = true
        } else player.toggle()
      }
      dragging = held = false
    }
    shield.addEventListener('pointerup', up)
    shield.addEventListener('pointercancel', up)
    shield.addEventListener('dblclick', () => this.fullscreen())
    shield.addEventListener('contextmenu', (event) => event.preventDefault())
    // A sideways swipe of the trackpad seeks anywhere; the wheel itself only in fullscreen,
    // where the page behind has nothing to scroll.
    shield.addEventListener(
      'wheel',
      (event) => {
        const player = this.player
        if (!player) return
        const sideways = Math.abs(event.deltaX) > Math.abs(event.deltaY)
        if (!sideways && !document.fullscreenElement && window.parent !== window) return
        event.preventDefault()
        const delta = (sideways ? event.deltaX : event.deltaY) * (event.deltaMode === 1 ? 16 : 1)
        if (!this.resumeAfterWheel) {
          this.wheelWasPlaying = player.state.playing
          player.pause()
        }
        player.scrub(player.time + delta * 0.01)
        this.flash(clockText(player.time), true)
        window.clearTimeout(this.resumeAfterWheel)
        this.resumeAfterWheel = window.setTimeout(() => {
          this.resumeAfterWheel = 0
          this.toast.classList.remove('on')
          if (this.wheelWasPlaying) void player.start()
        }, 320)
      },
      { passive: false },
    )
  }

  private listenKeys(): void {
    let rightTimer = 0
    let rightHeld = false
    const outside = { signal: this.gone.signal }
    const typing = (target: HTMLElement) => target.matches?.('input, select, textarea') || target.isContentEditable
    window.addEventListener('keydown', (event) => {
      const player = this.player
      const target = event.target as HTMLElement
      if (!player || event.metaKey || event.ctrlKey || event.altKey || !this.hears(target)) return
      if (typing(target) && event.key !== 'Escape') return
      if (!this.guide.hidden) return
      let used = true
      switch (event.key) {
        case ' ':
        case 'k':
        case 'K':
          if (target.tagName === 'BUTTON' && event.key === ' ') return
          if (!event.repeat) player.toggle()
          break
        case 'ArrowLeft':
          this.nudge(-5)
          break
        case 'ArrowRight':
          if (event.repeat) break
          rightHeld = false
          rightTimer = window.setTimeout(() => {
            rightHeld = true
            this.hold(true)
          }, HOLD_MS)
          break
        case 'ArrowUp':
          this.setVolume(this.settings.volume + 0.1)
          break
        case 'ArrowDown':
          this.setVolume(this.settings.volume - 0.1)
          break
        case 'm':
        case 'M':
          this.setMuted(!this.settings.muted)
          break
        case 'f':
        case 'F':
          this.fullscreen()
          break
        case ',':
          player.pause()
          this.measure(-1)
          break
        case '.':
          player.pause()
          this.measure(1)
          break
        case 'Home':
        case '0':
          player.seek(player.begin)
          break
        case 'Escape':
          this.menu.hidden = this.panel.hidden = true
          if (!this.exportStop && !this.exporter.hidden) this.closeExport()
          break
        default:
          used = false
      }
      if (used) {
        event.preventDefault()
        this.wake()
      }
    }, outside)
    window.addEventListener(
      'keyup',
      (event) => {
        if (event.key !== 'ArrowRight') return
        // (a hold that began in the player ends wherever the key comes up)
        const held = rightHeld
        window.clearTimeout(rightTimer)
        rightHeld = false
        if (held) this.hold(false)
        else if (this.player && this.guide.hidden && this.hears(event.target) && !typing(event.target as HTMLElement)) this.nudge(5)
      },
      outside,
    )
    window.addEventListener(
      'blur',
      () => {
        window.clearTimeout(rightTimer)
        if (rightHeld) this.hold(false)
        rightHeld = false
      },
      outside,
    )
  }
}
