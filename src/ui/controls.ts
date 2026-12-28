// The controls over the picture, as a video site has them: the progress bar, play and pause,
// the time, the speed, the settings, fullscreen; the keys and the gestures on the picture; making
// a video of the play. All of it is ordinary HTML over the canvas; the player draws nothing of it.

import type { Result } from '../engine/core'
import type { Fonts } from '../engine/lettering'
import { handsViews, type HandsMode, type HandsView, type Player } from '../engine/player'
import { canListFonts, fontsOf, keepFont, keptFont, readFont, systemFonts, type OwnFont } from './font'
import type { Words } from './strings'

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2]
const STORE = 'OTViewPlayer.v1'
/** Seconds a horizontal drag across the whole picture moves the play by. */
const DRAG_SPAN = 60
const HOLD_MS = 450
const IDLE_MS = 2600
/** Two taps of a finger this close together are one double tap. */
const DOUBLE_TAP_MS = 300
/** The free camera's speed, in metres a second, and how much Shift and C change it. */
const CAMERA_SPEED = 1.8
const CAMERA_FAST = 3
const CAMERA_SLOW = 0.3
/** The keys held to move it. None is used with Ctrl or Cmd: those are the browser's (Ctrl+W closes the page). */
const CAMERA_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyE', 'KeyQ', 'KeyC', 'ShiftLeft', 'ShiftRight']
/** What a drag of one CSS pixel turns it by, in radians, and widens its view by, in degrees. */
const CAMERA_TURN = 0.005
const CAMERA_ZOOM = 0.15
/** R twice this close together puts it back where its view is from. */
const CAMERA_HOME_MS = 500
/** How long its keys are shown over the picture. */
const CAMERA_HINT_MS = 6000
/** A player smaller than this (CSS pixels) has no room for its menus: they open over the page. */
const ROOM = { width: 480, height: 360 }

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
  /** The mouse and the keys move the hands' camera. */
  freeCamera: boolean
  stats: boolean
  autoplay: boolean
  guideSeen: boolean
  /** Frames a second of an exported video. */
  videoFps: number
  /** The lines of an exported video (its height). */
  videoLines: number
  /** What the player writes in: '' the page's fonts, 'file' the kept font file's, 'system:<family>' one the system has. */
  font: string
  /** The name of the font file that is kept, '' if none is. */
  fontFile: string
}

/** The order the hands' button goes through. */
const HANDS_MODES: HandsMode[] = ['corner', 'full', 'off']

/** The frame rates a video can be made at. */
const VIDEO_FPS = [30, 60, 120]
/** The sizes a video can be made at, by their lines; all are 16:9. */
const VIDEO_LINES = [720, 1080, 1440, 2160]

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
  freeCamera: false,
  stats: false,
  autoplay: false,
  guideSeen: false,
  videoFps: 60,
  videoLines: 1080,
  font: '',
  fontFile: '',
}

const SYSTEM = 'system:'

export function readSettings(): Settings {
  try {
    const stored = JSON.parse(localStorage.getItem(STORE) ?? '{}') as Partial<Settings>
    // What is stored may be of a version with other views.
    if (stored.handsView && !handsViews.includes(stored.handsView)) delete stored.handsView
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
  close: 'M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19 5 17.6l5.6-5.6L5 6.4z',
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

const megabytes = (bytes: number): string => (bytes / 1e6).toFixed(1)

/** m:ss of a chart time; the lead-in before the song reads 0:00. */
export function clockText(seconds: number): string {
  const whole = Math.max(Math.floor(seconds), 0)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

export type ControlsOptions = {
  /** Settings to open with in place of the viewer's own, such as an address asks for. */
  settings?: Partial<Settings>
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
  private readonly watcher = new ResizeObserver(() => {
    this.settle()
    this.player?.redraw()
  })
  private player: Player | null = null
  private readonly shield = el('div', 'otp-shield')
  private readonly center = el('div', 'otp-center')
  private readonly big = el('button', 'otp-big')
  private readonly note = el('div', 'otp-note')
  /** How far the player's downloads have come: a line along the top, and in words until it plays. */
  private readonly download = el('div', 'otp-download')
  private readonly downloadLine = el('div', 'otp-download-line')
  private readonly downloadText = el('div', 'otp-download-text')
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
  /** The same volume in the settings, for a player too narrow to have it on the bar. */
  private readonly volumeField = el('input')
  private readonly volumeOut = el('output')
  private readonly rateButton = el('button', 'otp-rate')
  private readonly handsButton = el('button')
  private readonly fullButton = el('button')
  private readonly menu = el('dialog', 'otp-menu')
  private readonly panel = el('dialog', 'otp-panel')
  private readonly guide = el('dialog', 'otp-guide otp-veil')
  private readonly guideList = el('dl')
  private readonly exporter = el('dialog', 'otp-export otp-veil')
  private readonly dialogs = [this.menu, this.panel, this.guide, this.exporter]
  private readonly exportBar = el('div', 'otp-export-fill')
  private readonly exportText = el('p', 'otp-export-text')
  /** The video's frame rate, chosen before it is made; the meter shows while it is. */
  private readonly exportChoice = el('div', 'otp-export-choices')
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
  /** Fills the window by itself, where the browser gives no element the screen (iPhone). */
  private filled = false
  /** The page's own scrolling, put back when the window is given back. */
  private pageOverflow = ''
  /** Has played since the chart was opened: until then a tap anywhere plays. */
  private begun = false
  /** Keeps the phone's screen on while the play runs or a video is made. */
  private awake: WakeLockSentinel | null = null
  private waking = false
  private resumeAfterWheel = 0
  private wheelWasPlaying = false
  private routeField: HTMLElement | null = null
  /** What is about the hands: shown for a recorded play. */
  private handsFields: HTMLElement[] = []
  /** Whom the hands' view is of: only where two play. The player keeps it, not the settings: it goes with the play. */
  private readonly seatSelect = el('select')
  private seatField: HTMLElement | null = null
  private readonly handsSelect = el('select')
  /** The free camera's keys that are down, and when they last moved it. */
  private readonly cameraKeys = new Set<string>()
  private cameraMoved = 0
  /** When R last turned it back. */
  private cameraAimed = -Infinity
  /** Its keys have been shown since it was turned on. */
  private cameraTold: boolean
  private readonly fontSelect = el('select')
  private readonly fontNote = el('small')
  /** The system's families, once the browser has said them. */
  private families: string[] = []
  /** The font file's font, once it is read. */
  private ownFont: OwnFont | null = null
  /** The chosen font, null for the page's. */
  private fonts: Fonts | null = null
  /** Counts the choices: only the latest is shown. */
  private fontAsked = 0

  constructor(
    private readonly root: HTMLElement,
    private readonly words: Words,
    private readonly options: ControlsOptions = {},
  ) {
    this.settings = { ...readSettings(), ...options.settings }
    this.cameraTold = this.settings.freeCamera
    root.classList.add('otp', 'otp-loading')
    root.classList.toggle('otp-touch', matchMedia('(pointer: coarse)').matches)
    root.tabIndex = 0
    this.build()
    this.listen()
    void this.useFont()
  }

  private build(): void {
    const w = this.words
    // A mouse's clicks go through it to the picture; a finger presses it. The bar's button is the
    // one for the keyboard and for screen readers.
    this.big.innerHTML = svg(icons.play)
    this.big.tabIndex = -1
    this.big.setAttribute('aria-hidden', 'true')
    this.big.addEventListener('click', () => this.player?.toggle())
    this.download.setAttribute('role', 'progressbar')
    this.download.setAttribute('aria-label', w.loading)
    this.download.append(this.downloadLine, this.downloadText)
    this.center.append(this.big, el('div', 'otp-spinner'), this.note)
    this.stats.hidden = true
    this.result.hidden = true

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
    const restart = button(el('button', 'otp-restart'), icons.restart, w.restart)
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
    this.menu.setAttribute('aria-label', w.speed)
    this.menu.append(el('h2', '', w.speed))
    for (const speed of SPEEDS) {
      const item = el('button', '', `${speed}×`)
      item.setAttribute('role', 'menuitemradio')
      item.dataset.speed = String(speed)
      item.addEventListener('click', () => {
        this.player?.setRate(speed)
        this.menu.close()
      })
      this.menu.append(item)
    }
    const settings = button(el('button'), icons.settings, w.settings)
    settings.addEventListener('click', () => this.toggle(this.panel))
    this.handsButton.className = 'otp-hands'
    button(this.handsButton, icons.hands, w.hands)
    this.handsButton.hidden = true
    this.handsButton.addEventListener('click', () => {
      const s = this.settings
      s.hands = HANDS_MODES[(HANDS_MODES.indexOf(s.hands) + 1) % HANDS_MODES.length]
      this.apply()
      this.flash(`${w.hands} · ${this.handsWord(s.hands)}`)
    })
    button(this.fullButton, icons.fullscreen, w.fullscreen)
    this.fullButton.addEventListener('click', () => void this.fullscreen())

    const row = el('div', 'otp-row')
    row.append(this.playButton, restart, this.time, el('div', 'otp-spacer'), volume, this.rateButton, this.handsButton, settings, this.fullButton)
    this.bar.append(this.progress, row)
    this.buildPanel()
    this.buildGuide()
    this.buildExport()
    for (const dialog of this.dialogs) {
      dialog.addEventListener('close', () => this.wake())
      dialog.addEventListener('cancel', (event) => {
        if (dialog === this.exporter && this.exportStop) event.preventDefault()
      })
    }
    // The settings say the free camera's keys, but have to close before they are used.
    this.panel.addEventListener('close', () => {
      if (this.cameraFree && !this.cameraTold) this.flash(w.freeCameraHint, CAMERA_HINT_MS)
      this.cameraTold = this.cameraFree
    })
    for (const popup of [this.menu, this.panel]) {
      const close = button(el('button', 'otp-close'), icons.close, w.close)
      close.addEventListener('click', () => popup.close())
      popup.prepend(close)
      // Over the page: a press beside it, on the page behind, closes it.
      popup.addEventListener('click', (event) => {
        if (event.target !== popup) return
        const box = popup.getBoundingClientRect()
        const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom
        if (!inside) popup.close()
      })
    }
    this.root.append(this.shield, this.center, this.download, this.result, this.toast, this.stats, this.bar, this.menu, this.panel, this.guide, this.exporter)
  }

  private buildPanel(): void {
    const w = this.words
    const s = this.settings
    this.panel.setAttribute('aria-label', w.settings)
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
    const toggle = (key: 'hitSounds' | 'stage' | 'don' | 'stats' | 'autoplay' | 'freeCamera', label: string, hint = '') => {
      const input = el('input', 'otp-switch')
      input.type = 'checkbox'
      input.checked = s[key]
      input.setAttribute('aria-label', label)
      input.addEventListener('change', () => {
        s[key] = input.checked
        this.apply()
      })
      return field(label, input, hint)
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

    Object.assign(this.volumeField, { type: 'range', min: '0', max: '1', step: '0.05' })
    this.volumeField.setAttribute('aria-label', w.volume)
    this.volumeField.addEventListener('input', () => this.setVolume(Number(this.volumeField.value)))
    field(w.volume, this.volumeField, '', this.volumeOut).classList.add('otp-narrow')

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
    field(w.font, this.fontSelect).append(this.buildFont(), this.fontNote)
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
        ['behind', w.viewBehind],
        ['face', w.viewFace],
        ['profile', w.viewProfile],
        ['hands', w.viewHands],
      ],
      s.handsView,
      (view) => (s.handsView = view as HandsView),
    )
    for (const [value, name] of [
      ['1', w.seatOne],
      ['2', w.seatTwo],
    ]) {
      const option = el('option', '', name)
      option.value = value
      this.seatSelect.append(option)
    }
    this.seatSelect.setAttribute('aria-label', w.handsSeat)
    this.seatSelect.addEventListener('change', () => this.player?.setHandsSeat(this.seatSelect.value === '2' ? 2 : 1))
    this.seatField = field(w.handsSeat, this.seatSelect)
    this.seatField.hidden = true
    // It takes a mouse: a finger's gestures stay what they are.
    if (matchMedia('(any-pointer: fine)').matches) {
      const row = toggle('freeCamera', w.freeCamera, w.freeCameraHint)
      row.hidden = true
      this.handsFields.push(row)
    }
    toggle('stats', w.stats)
    toggle('autoplay', w.autoplay)
    const help = el('button', 'otp-link', w.help)
    help.addEventListener('click', () => {
      this.panel.close()
      this.openGuide()
    })
    const last = el('div', 'otp-field otp-links')
    last.append(help)
    // Where the browser has WebCodecs (Player.canExportVideo; the player is not here yet).
    if (typeof VideoEncoder === 'function') {
      const video = el('button', 'otp-link', w.exportVideo)
      video.addEventListener('click', () => {
        this.panel.close()
        this.openExport()
      })
      last.append(video)
    }
    this.panel.append(last)
  }

  /** The font's list of choices, and the buttons that add to it. */
  private buildFont(): HTMLElement {
    const w = this.words
    const s = this.settings
    this.fontNote.setAttribute('aria-live', 'polite')
    this.fontNote.textContent = w.fontHint
    this.fontSelect.setAttribute('aria-label', w.font)
    this.fontSelect.addEventListener('change', () => {
      s.font = this.fontSelect.value
      writeSettings(s)
      this.fontNote.textContent = w.fontHint
      void this.useFont()
    })
    this.listFonts()

    const links = el('div', 'otp-links otp-font')
    if (canListFonts()) {
      const list = el('button', 'otp-link', w.fontList)
      list.addEventListener('click', async () => {
        this.families = await systemFonts()
        this.listFonts()
        const any = this.families.length > 0
        list.hidden = any
        this.fontNote.textContent = any ? w.fontListed : w.fontRefused
        if (any) this.fontSelect.focus()
      })
      links.append(list)
    }
    const input = el('input')
    input.type = 'file'
    input.accept = '.ttf,.otf,.woff,.woff2'
    input.addEventListener('change', () => {
      const file = input.files?.[0]
      // The same file can be chosen again.
      input.value = ''
      if (file) void this.takeFont(file)
    })
    const choose = el('button', 'otp-link', w.fontChoose)
    choose.addEventListener('click', () => input.click())
    links.append(choose)
    return links
  }

  /** The page's font, the font file that is kept, the system's: what can be chosen now. */
  private listFonts(): void {
    const { font, fontFile } = this.settings
    const option = (value: string, name: string) => {
      const node = el('option')
      node.value = value
      node.textContent = name
      return node
    }
    this.fontSelect.replaceChildren(option('', this.words.fontDefault))
    if (fontFile) this.fontSelect.append(option('file', fontFile))
    // The chosen one is there without asking the browser for all of them.
    const chosen = font.startsWith(SYSTEM) ? font.slice(SYSTEM.length) : ''
    const families = chosen && !this.families.includes(chosen) ? [chosen, ...this.families] : this.families
    if (families.length > 0) {
      const group = el('optgroup')
      group.label = this.words.fontSystem
      group.append(...families.map((family) => option(SYSTEM + family, family)))
      this.fontSelect.append(group)
    }
    this.fontSelect.value = font
  }

  /** Has the player write in the chosen font, read first if it is the kept file's. */
  private async useFont(): Promise<void> {
    const asked = ++this.fontAsked
    const s = this.settings
    if (s.font === 'file' && !this.ownFont) {
      const own = await keptFont()
        .then((data) => (data ? readFont(data) : null))
        .catch(() => null)
      if (asked !== this.fontAsked) {
        if (own) document.fonts.delete(own.face)
        return
      }
      this.ownFont = own
      if (!own) {
        // The browser has let go of it.
        s.font = s.fontFile = ''
        writeSettings(s)
        this.listFonts()
        this.fontNote.textContent = this.words.fontLost
      }
    }
    if (s.font === 'file' && this.ownFont) this.fonts = fontsOf(this.ownFont.family)
    else this.fonts = s.font.startsWith(SYSTEM) ? fontsOf(s.font.slice(SYSTEM.length)) : null
    this.player?.setFonts(this.fonts)
  }

  /** A font file was chosen: it is written in at once, and kept for the next visit. */
  private async takeFont(file: File): Promise<void> {
    const asked = ++this.fontAsked
    const w = this.words
    const s = this.settings
    const data = await file.arrayBuffer().catch(() => null)
    const own = data && (await readFont(data).catch(() => null))
    if (asked !== this.fontAsked) {
      if (own) document.fonts.delete(own.face)
      return
    }
    if (!data || !own) {
      this.fontNote.textContent = w.fontUnreadable
      return this.useFont()
    }
    const before = this.ownFont
    this.ownFont = own
    s.font = 'file'
    s.fontFile = file.name
    writeSettings(s)
    this.listFonts()
    await this.useFont()
    if (before) document.fonts.delete(before.face)
    const kept = await keepFont(data).then(
      () => true,
      () => false,
    )
    this.fontNote.textContent = kept ? w.fontHint : w.fontNotKept
  }

  private handsWord(mode: HandsMode): string {
    const w = this.words
    return mode === 'off' ? w.handsOff : mode === 'corner' ? w.handsCorner : w.handsFull
  }

  private buildExport(): void {
    const w = this.words
    const card = el('div', 'otp-card')
    card.setAttribute('role', 'dialog')
    card.setAttribute('aria-label', w.exportVideo)
    const meter = this.exportMeter
    meter.setAttribute('role', 'progressbar')
    meter.setAttribute('aria-valuemin', '0')
    meter.setAttribute('aria-valuemax', '100')
    meter.append(this.exportBar)
    // A row of choices each, the one set pressed.
    const choose = (key: 'videoLines' | 'videoFps', label: string, values: readonly number[], named: (value: number) => string) => {
      const group = el('div', 'otp-export-options')
      group.setAttribute('role', 'radiogroup')
      group.setAttribute('aria-label', label)
      for (const value of values) {
        const choice = el('button', '', named(value))
        choice.setAttribute('role', 'radio')
        choice.dataset[key] = String(value)
        choice.addEventListener('click', () => {
          this.settings[key] = value
          writeSettings(this.settings)
          this.showExportChoices()
        })
        group.append(choice)
      }
      const row = el('div', 'otp-field otp-export-choice')
      row.append(el('span', '', label), group)
      this.exportChoice.append(row)
    }
    choose('videoLines', w.exportSize, VIDEO_LINES, (lines) => (lines === 2160 ? '4K' : `${lines}p`))
    choose('videoFps', w.exportFps, VIDEO_FPS, String)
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

  /** What a video is made at: as chosen, where that can still be chosen. */
  private get videoChosen(): { videoLines: number; videoFps: number } {
    const { videoLines, videoFps } = this.settings
    return {
      videoLines: VIDEO_LINES.includes(videoLines) ? videoLines : defaults.videoLines,
      videoFps: VIDEO_FPS.includes(videoFps) ? videoFps : defaults.videoFps,
    }
  }

  private showExportChoices(): void {
    for (const [key, chosen] of Object.entries(this.videoChosen)) {
      for (const choice of this.exportChoice.querySelectorAll<HTMLButtonElement>('button')) {
        if (key in choice.dataset) choice.setAttribute('aria-checked', String(Number(choice.dataset[key]) === chosen))
      }
    }
  }

  /** The export's dialog, open on the choice of size and frame rate. */
  private openExport(): void {
    if (!this.player?.state.info || this.exportStop) return
    this.showExportChoices()
    this.exportChoice.hidden = this.exportStart.hidden = false
    this.exportMeter.hidden = true
    this.exportText.textContent = ''
    this.open(this.exporter)
    this.exportStart.focus()
  }

  private closeExport(): void {
    this.exporter.close()
    this.root.focus()
  }

  /** Makes a video of the play at the size and frame rate chosen and hands it to the browser to save. */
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
    this.open(this.exporter)
    void this.keepAwake()
    const { videoLines: height, videoFps: fps } = this.videoChosen
    try {
      const video = await player.exportVideo({ signal: stop.signal, onProgress: show, width: (height * 16) / 9, height, fps })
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
        const refused = error instanceof Error && error.message === 'VIDEO_UNSUPPORTED'
        this.flash(!refused ? w.exportFailed : height > VIDEO_LINES[0] ? w.exportTooLarge : w.exportUnsupported)
      }
    } finally {
      this.exportStop = null
      void this.keepAwake()
      this.closeExport()
    }
  }

  private buildGuide(): void {
    const w = this.words
    const card = el('div', 'otp-card')
    card.setAttribute('role', 'dialog')
    card.setAttribute('aria-label', w.guide)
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
      this.guide.close()
      this.root.focus()
    })
    footer.append(keep, begin)
    card.append(el('h2', '', w.guide), this.guideList, footer)
    this.guide.append(card)
  }

  /** The guide, in the words of what the player is worked with: fingers, or a mouse and keys. */
  private openGuide(): void {
    const w = this.words
    const lines = this.touch
      ? [
          [w.guideTap, w.guideTapDo],
          [w.guideTapSides, w.guideTapSidesDo],
          [w.guideTapMiddle, w.guideClickDo],
          [w.guideSwipe, w.guideWheelDo],
          [w.guidePress, w.guideHoldDo],
          [w.guideBar, w.guideBarDo],
        ]
      : [
          [w.guideClick, w.guideClickDo],
          [w.guideWheel, w.guideWheelDo],
          [w.guideArrows, w.guideArrowsDo],
          [w.guideHold, w.guideHoldDo],
          [w.guideBar, w.guideBarDo],
          [w.guideFull, w.guideFullDo],
          [w.guideVolume, w.guideVolumeDo],
          ...(this.player?.state.hands ? [[w.guideCamera, w.freeCameraHint]] : []),
        ]
    this.guideList.replaceChildren(...lines.flatMap(([what, does]) => [el('dt', '', what), el('dd', '', does)]))
    this.open(this.guide)
  }

  /**
   * Takes the controls out of the page: what they put into the element, and what they listen to
   * outside it. The player is its owner's to destroy.
   */
  destroy(): void {
    this.exportStop?.abort()
    this.fillWindow(false)
    this.gone.abort()
    this.watcher.disconnect()
    cancelAnimationFrame(this.raf)
    window.clearTimeout(this.toastTimer)
    window.clearTimeout(this.idleTimer)
    window.clearTimeout(this.resumeAfterWheel)
    this.player = null
    this.fontAsked++
    if (this.ownFont) document.fonts.delete(this.ownFont.face)
    void this.keepAwake()
    for (const part of [this.shield, this.center, this.download, this.result, this.toast, this.stats, this.bar, this.menu, this.panel, this.guide, this.exporter]) part.remove()
    this.root.classList.remove('otp', 'otp-loading', 'otp-playing', 'otp-idle', 'otp-ended', 'otp-touch', 'otp-moving')
  }

  /** Whether a key pressed on `target` is the player's to act on. */
  private hears(target: EventTarget | null): boolean {
    if (this.options.keys !== 'player') return true
    return this.full || (target instanceof Node && this.root.contains(target))
  }

  /** The player is there: the controls act on it from now on. */
  attach(player: Player): void {
    this.player = player
    if (this.fonts) player.setFonts(this.fonts)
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
    this.begun = false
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
    // (A recorded play keeps the route it had.)
    if (this.routeField) this.routeField.hidden = ![state.info, state.second?.info].some((info) => info?.branches && !info.replay)
    // Not over the page around a small player: nobody asked for it there. The settings have it.
    if (!this.settings.guideSeen && !this.small) this.openGuide()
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

  /** A word at the picture's top, for so many milliseconds; Infinity until the next one or until it is taken away. */
  private flash(text: string, shown = 900): void {
    this.toast.textContent = text
    this.toast.classList.add('on')
    window.clearTimeout(this.toastTimer)
    if (shown < Infinity) this.toastTimer = window.setTimeout(() => this.toast.classList.remove('on'), shown)
  }

  /** The settings as they stand go to the player, and are kept. */
  private apply(): void {
    const s = this.settings
    const player = this.player
    writeSettings(s)
    this.stats.hidden = !s.stats
    this.volumeSlider.value = this.volumeField.value = String(s.muted ? 0 : s.volume)
    this.volumeOut.textContent = `${Math.round((s.muted ? 0 : s.volume) * 100)}%`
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
    player.setFreeCamera(s.freeCamera)
  }

  /** The hands are shown, and their camera is the mouse's and the keys' to move. */
  private get cameraFree(): boolean {
    return this.settings.freeCamera && this.settings.hands !== 'off' && (this.player?.state.hands ?? false)
  }

  /** Moves the free camera by the keys that are down. */
  private flyCamera(player: Player, now: number): void {
    // (a page that was away for a while does not jump)
    const seconds = Math.min((now - this.cameraMoved) / 1000, 0.05)
    this.cameraMoved = now
    const keys = this.cameraKeys
    if (keys.size === 0) return
    if (!this.cameraFree) return keys.clear()
    const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'))
    const right = Number(keys.has('KeyD')) - Number(keys.has('KeyA'))
    const up = Number(keys.has('KeyE')) - Number(keys.has('KeyQ'))
    const ways = Math.hypot(forward, right, up)
    if (ways === 0) return
    const fast = keys.has('ShiftLeft') || keys.has('ShiftRight')
    const speed = CAMERA_SPEED * (fast ? CAMERA_FAST : keys.has('KeyC') ? CAMERA_SLOW : 1)
    const step = (speed * seconds) / ways
    player.moveCamera({ forward: forward * step, right: right * step, up: up * step })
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

  /** The fingers are what the player is worked with, as far as the last press tells. */
  private get touch(): boolean {
    return this.root.classList.contains('otp-touch')
  }

  /** The player has the whole screen, or the whole window. */
  private get full(): boolean {
    return this.filled || document.fullscreenElement === this.root
  }

  /** On its side: it fills the window of a phone held upright (style.css turns it). */
  private get turned(): boolean {
    return this.filled && matchMedia('(orientation: portrait) and (pointer: coarse)').matches
  }

  /** No room inside the player for a menu. */
  private get small(): boolean {
    return !this.full && (this.root.clientWidth < ROOM.width || this.root.clientHeight < ROOM.height)
  }

  /** Opens a dialog in the player, or as a sheet over the page where the player is too small. */
  private open(dialog: HTMLDialogElement): void {
    if (dialog.open) return
    const sheet = this.small
    dialog.classList.toggle('otp-sheet', sheet)
    if (sheet) dialog.showModal()
    // (not show(), which would take the focus from the button that opened it)
    else dialog.open = true
  }

  /** The player has another size: what is open goes where it now belongs. */
  private settle(): void {
    for (const dialog of this.dialogs) {
      if (!dialog.open || dialog.classList.contains('otp-sheet') === this.small) continue
      dialog.close()
      this.open(dialog)
    }
  }

  private toggle(popup: HTMLDialogElement): void {
    const closed = !popup.open
    this.closePopups()
    if (closed) this.open(popup)
  }

  private closePopups(): void {
    for (const popup of [this.menu, this.panel]) if (popup.open) popup.close()
  }

  private async fullscreen(): Promise<void> {
    if (document.fullscreenElement) return document.exitFullscreen()
    if (this.filled) return this.fillWindow(false)
    try {
      await this.root.requestFullscreen()
    } catch {
      // Not given to an element here (iPhone), or refused: the window has to do.
      return this.fillWindow(true)
    }
    // A phone turns the picture, whichever way it is held; elsewhere this is refused.
    const orientation = screen.orientation as (ScreenOrientation & { lock?: (to: string) => Promise<void> }) | undefined
    await orientation?.lock?.('landscape').catch(() => undefined)
  }

  /** Over the whole window, above everything on the page, or back in its place. */
  private fillWindow(on: boolean): void {
    if (this.filled === on) return
    const { root } = this
    const page = document.documentElement
    this.closePopups()
    this.filled = on
    root.classList.toggle('otp-filled', on)
    if (on) {
      this.pageOverflow = page.style.overflow
      page.style.overflow = 'hidden'
      // The top layer: no box around the player clips it or holds it below another.
      if (typeof root.showPopover === 'function') {
        root.popover = 'manual'
        root.showPopover()
      }
    } else {
      page.style.overflow = this.pageOverflow
      root.removeAttribute('popover')
    }
    this.sync()
    this.player?.redraw()
  }

  /** The screen stays on while the play runs or a video is made: nobody touches it then. */
  private async keepAwake(): Promise<void> {
    const wanted = () => (this.player?.state.playing ?? false) || this.exportStop !== null
    if (!wanted()) {
      void this.awake?.release()
      this.awake = null
      return
    }
    if (this.awake || this.waking || !navigator.wakeLock || document.hidden) return
    this.waking = true
    try {
      const lock = await navigator.wakeLock.request('screen')
      this.awake = lock
      // The browser lets go of it when the page is hidden.
      lock.addEventListener('release', () => {
        if (this.awake === lock) this.awake = null
      })
    } catch {
      // Refused (a low battery, say): the screen does as it always does.
    } finally {
      this.waking = false
    }
    if (!wanted()) void this.keepAwake()
  }

  /** What changes rarely: the buttons' faces, the result. */
  private sync(): void {
    const w = this.words
    const state = this.player?.state
    if (!state) return
    this.root.classList.toggle('otp-playing', state.playing)
    this.root.classList.toggle('otp-ended', state.ended)
    if (state.playing) this.begun = true
    void this.keepAwake()
    this.playButton.innerHTML = this.big.innerHTML = svg(state.playing ? icons.pause : icons.play)
    const label = state.playing ? w.pause : w.play
    this.playButton.title = label
    this.playButton.setAttribute('aria-label', label)
    this.rateButton.textContent = `${state.rate}×`
    for (const item of this.menu.querySelectorAll('button')) {
      item.setAttribute('aria-checked', String(Number(item.dataset.speed) === state.rate))
    }
    if (state.blocked && !state.playing) this.setNote(w.blocked)
    else if (state.missing.includes('music')) this.setNote(w.noAudio)
    else if (this.note.textContent === w.blocked || this.note.textContent === w.noAudio) this.setNote('')
    this.handsButton.hidden = !state.hands
    for (const row of this.handsFields) row.hidden = !state.hands
    if (this.seatField) this.seatField.hidden = !(state.hands && state.second)
    this.seatSelect.value = String(state.handsSeat)
    const full = this.full
    this.fullButton.innerHTML = svg(full ? icons.shrink : icons.fullscreen)
    this.fullButton.title = full ? w.exitFullscreen : w.fullscreen
    this.fullButton.setAttribute('aria-label', this.fullButton.title)

    this.result.hidden = !(state.ended && state.result)
    if (state.ended) {
      const { info, second } = state
      this.result.replaceChildren(...[{ info, result: state.result }, ...(second ? [second] : [])].map(({ info, result }, i) => this.resultRow(result, info?.replay ?? false, second ? [w.seatOne, w.seatTwo][i] : null)))
    }
    this.wake()
  }

  /** What a play came to, in a row; `seat`: whose it is, of two. */
  private resultRow(result: Result | null, replay: boolean, seat: string | null): HTMLElement {
    const w = this.words
    const row = el('div', 'otp-result-row')
    if (seat !== null) row.append(el('strong', '', seat))
    if (result) {
      const cell = (value: string | number, name: string) => `<div><b>${value}</b><span>${name}</span></div>`
      let cells =
        cell(result.clear ? w.clear : w.failed, `${Math.round(result.gauge * 100)}%`) +
        cell(result.score, w.score) +
        cell(result.good, w.good) +
        cell(result.ok, w.ok) +
        cell(result.bad, w.bad) +
        cell(result.rolls, w.rolls) +
        cell(result.maxCombo, w.maxCombo)
      if (replay && result.meanMs !== null) {
        cells += cell(`${result.meanMs >= 0 ? '+' : ''}${result.meanMs.toFixed(1)}ms`, `${w.mean} · ${w.early} ${result.early} / ${w.late} ${result.late}`)
      }
      row.insertAdjacentHTML('beforeend', cells)
    }
    return row
  }

  /** What changes every frame: the bar and the time, written straight into the page. */
  private readonly frame = (now: number): void => {
    this.raf = requestAnimationFrame(this.frame)
    const player = this.player
    if (!player) return
    this.flyCamera(player, now)
    this.showDownloads(player)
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

  private showDownloads(player: Player): void {
    const { progress } = player
    this.download.classList.toggle('on', progress !== null)
    if (!progress) return
    const done = progress.total > 0 ? progress.loaded / progress.total : 0
    this.downloadLine.style.transform = `scaleX(${done})`
    const text = `${this.words.loading} ${megabytes(progress.loaded)} / ${megabytes(progress.total)} MB`
    if (text === this.downloadText.textContent) return
    this.downloadText.textContent = text
    this.download.setAttribute('aria-valuenow', String(Math.round(done * 100)))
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
      const open = this.dialogs.some((dialog) => dialog.open)
      if (this.player?.state.playing && !open && !this.scrubbing) this.root.classList.add('otp-idle')
    }, IDLE_MS)
  }

  private hold(on: boolean): void {
    const player = this.player
    if (!player) return
    if (on && this.heldFrom === null && player.state.playing) {
      this.heldFrom = player.state.rate
      player.setRate(2)
      this.flash(this.words.twice, Infinity)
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
    root.addEventListener('pointerdown', (event) => root.classList.toggle('otp-touch', event.pointerType === 'touch'), { capture: true })
    document.addEventListener('visibilitychange', () => void this.keepAwake(), { signal: this.gone.signal })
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
      for (const popup of [this.menu, this.panel]) if (popup.open && !popup.contains(target)) popup.close()
    })
  }

  private listenProgress(): void {
    const at = (event: PointerEvent) => {
      const box = this.progress.getBoundingClientRect()
      const along = this.turned ? (event.clientY - box.top) / box.height : (event.clientX - box.left) / box.width
      return Math.min(Math.max(along, 0), 1)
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

  /**
   * The picture: a drag or the wheel seeks, a hold is 2×. A click plays and pauses, twice is
   * fullscreen. A finger's tap shows and hides the controls instead, as there is no pointer to
   * wake them with; twice seeks at the sides, and plays and pauses in the middle.
   * With the free camera a mouse's drag turns it, and the right button's widens its view; the rest stays.
   */
  private listenPicture(): void {
    const shield = this.shield
    /** Where the free camera's drag last was. */
    type Point = { x: number; y: number }
    type Down = { x: number; time: number; id: number; wasPlaying: boolean; wasIdle: boolean; closes: boolean; camera: Point | null; button: number }
    let down: Down | null = null
    let tappedAt = -Infinity
    /** Where along the picture's width the pointer is. */
    const along = (event: PointerEvent) => {
      const box = shield.getBoundingClientRect()
      return this.turned ? event.clientY - box.top : event.clientX - box.left
    }
    const tap = (event: PointerEvent, was: Down) => {
      const player = this.player
      if (!player) return
      if (!this.begun || player.state.blocked) return player.toggle()
      if (event.timeStamp - tappedAt < DOUBLE_TAP_MS) {
        tappedAt = -Infinity
        const side = along(event) / shield.clientWidth
        if (side < 1 / 3) this.nudge(-5)
        else if (side > 2 / 3) this.nudge(5)
        else player.toggle()
        return
      }
      tappedAt = event.timeStamp
      // (the press itself has shown them)
      if (!was.wasIdle) this.root.classList.add('otp-idle')
    }
    let dragging = false
    let held = false
    let holdTimer = 0
    shield.addEventListener('pointerdown', (event) => {
      const player = this.player
      // (one finger at a time)
      const camera = this.cameraFree && event.pointerType !== 'touch'
      if (!player || down || !(event.button === 0 || (camera && event.button === 2))) return
      capture(shield, event)
      down = {
        x: along(event),
        time: player.time,
        id: event.pointerId,
        wasPlaying: player.state.playing,
        wasIdle: this.root.classList.contains('otp-idle'),
        closes: this.menu.open || this.panel.open,
        camera: camera ? { x: event.clientX, y: event.clientY } : null,
        button: event.button,
      }
      dragging = held = false
      // (a hand that rests before it turns the camera is not a hold)
      if (camera) return
      holdTimer = window.setTimeout(() => {
        if (!down || dragging) return
        held = true
        this.hold(true)
      }, HOLD_MS)
    })
    shield.addEventListener('pointermove', (event) => {
      const player = this.player
      if (!down || !player || event.pointerId !== down.id || held) return
      if (down.camera) {
        const [x, y] = [event.clientX - down.camera.x, event.clientY - down.camera.y]
        if (!dragging && Math.hypot(x, y) < 4) return
        dragging = true
        down.camera = { x: event.clientX, y: event.clientY }
        player.moveCamera(down.button === 0 ? { yaw: -x * CAMERA_TURN, pitch: -y * CAMERA_TURN } : { zoom: y * CAMERA_ZOOM })
        return
      }
      const moved = along(event) - down.x
      if (!dragging && Math.abs(moved) < 10) return
      if (!dragging) {
        dragging = true
        this.scrubbing = true
        this.root.classList.add('otp-moving')
        window.clearTimeout(holdTimer)
        player.pause()
      }
      const to = down.time + (moved / shield.clientWidth) * DRAG_SPAN
      player.scrub(to)
      this.place((Math.min(Math.max(to, player.begin), player.end) - player.begin) / (player.end - player.begin))
      this.flash(clockText(player.time), Infinity)
    })
    const up = (event: PointerEvent) => {
      const player = this.player
      if (!down || !player || event.pointerId !== down.id) return
      window.clearTimeout(holdTimer)
      const was = down
      down = null
      this.root.classList.remove('otp-moving')
      if (was.camera && (dragging || was.button !== 0)) return
      if (held) this.hold(false)
      else if (dragging) {
        this.scrubbing = false
        this.toast.classList.remove('on')
        if (was.wasPlaying) void player.start()
      } else if (event.type === 'pointerup') {
        // A press that closed a menu does only that.
        if (was.closes) return
        if (event.pointerType === 'touch') tap(event, was)
        else player.toggle()
      }
      dragging = held = false
    }
    shield.addEventListener('pointerup', up)
    shield.addEventListener('pointercancel', up)
    shield.addEventListener('dblclick', () => {
      if (!this.touch) void this.fullscreen()
    })
    shield.addEventListener('contextmenu', (event) => event.preventDefault())
    // A sideways swipe of the trackpad seeks anywhere; the wheel itself only in fullscreen,
    // where the page behind has nothing to scroll.
    shield.addEventListener(
      'wheel',
      (event) => {
        const player = this.player
        if (!player) return
        const sideways = Math.abs(event.deltaX) > Math.abs(event.deltaY)
        if (!sideways && !this.full && window.parent !== window) return
        event.preventDefault()
        const delta = (sideways ? event.deltaX : event.deltaY) * (event.deltaMode === 1 ? 16 : 1)
        if (!this.resumeAfterWheel) {
          this.wheelWasPlaying = player.state.playing
          player.pause()
        }
        player.scrub(player.time + delta * 0.01)
        this.flash(clockText(player.time), Infinity)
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
      // While Cmd is down macOS does not say that a letter comes up: the camera would never stop.
      if (event.metaKey || event.ctrlKey || event.altKey) this.cameraKeys.clear()
      if (!player || event.metaKey || event.ctrlKey || event.altKey || !this.hears(target)) return
      if (typing(target) && event.key !== 'Escape') return
      if (this.guide.open) return
      if (this.cameraFree && this.cameraKey(player, event)) return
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
          void this.fullscreen()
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
          if (this.menu.open || this.panel.open) this.closePopups()
          else if (this.exporter.open) {
            if (!this.exportStop) this.closeExport()
          } else this.fillWindow(false)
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
        this.cameraKeys.delete(event.code)
        if (event.key !== 'ArrowRight') return
        // (a hold that began in the player ends wherever the key comes up)
        const held = rightHeld
        window.clearTimeout(rightTimer)
        rightHeld = false
        if (held) this.hold(false)
        else if (this.player && !this.guide.open && this.hears(event.target) && !typing(event.target as HTMLElement)) this.nudge(5)
      },
      outside,
    )
    window.addEventListener(
      'blur',
      () => {
        window.clearTimeout(rightTimer)
        if (rightHeld) this.hold(false)
        rightHeld = false
        this.cameraKeys.clear()
      },
      outside,
    )
  }

  /** A key of the free camera's went down: whether it was one. */
  private cameraKey(player: Player, event: KeyboardEvent): boolean {
    if (event.code === 'KeyR') {
      // (held down it repeats: that is one press)
      if (!event.repeat) {
        const twice = event.timeStamp - this.cameraAimed < CAMERA_HOME_MS
        this.cameraAimed = twice ? -Infinity : event.timeStamp
        if (twice) player.resetCamera()
        else player.aimCamera()
      }
    } else if (CAMERA_KEYS.includes(event.code)) this.cameraKeys.add(event.code)
    else return false
    event.preventDefault()
    return true
  }
}
