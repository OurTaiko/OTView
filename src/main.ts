// The page: a chart player that is given addresses and plays what is there, like a video
// player is given a video. It is one user of the package (index.ts), as a site's own page would
// be: it puts the player into an element and hands it a Don. Nothing here is specific to a site.
//
//   ?chart=<url of a .tja>           the chart
//   &audio=<url>                     its song; left out, the WAVE the chart names beside it
//   &course=Oni                      the course; left out, the hardest the file has
//   &replay=<url of a play record>   shows that play instead of the chart playing itself
//   &course2=Hard  &replay2=<url>    2P plays along on a second lane: either is enough (the course
//                                    is 1P's, or the chart plays itself, where one is left out)
//   &side=p1|p2|single  &side2=      the seat's block of a course written for two
//   &remote                          the play, or both, are of a remote match: every kusudama is shown as a balloon
//   &t=<seconds>                     where to start
//   &autoplay  &mute  &lang=ja|en|zh  &stage=0  &don=0
//   &distributionRoot=<distribution root, e.g. https://distrib.ourtaiko.org/>
//   &puchi=<id>  &costume=<id>  &head=<id>  &body=<id>   the Don's companion and clothes
//   &hands=off|corner|full  &view=<one of handsViews>    how the play is shown with hands
//   &person=<url of a .glb>          who plays (hands/README.md)
//   &room=<url of a .glb>  &roomAt=x,y,z  &roomWithout=<part>,<part>   what the cabinet stands in
//
// Opened without a chart it asks for files, which never leave the browser.

import { Controls, Core, Player, handsViews, wordsFor, type RemoteFile, type Seat, type Second, type Side, type Song } from './index'
import type { Room } from './hands'
import { gameFonts } from './page/fonts'

const query = new URLSearchParams(location.search)
const flag = (name: string) => query.has(name) && query.get(name) !== '0' && query.get(name) !== 'false'
const words = wordsFor(query.get('lang') ?? navigator.language)
document.documentElement.lang = query.get('lang') ?? navigator.language
const assets = new URL(import.meta.env.VITE_ASSETS ?? './assets/', location.href).href
const mute = flag('mute')

const root = document.getElementById('player') as HTMLElement
const hands = (['off', 'corner', 'full'] as const).find((mode) => mode === query.get('hands'))
const handsView = handsViews.find((view) => view === query.get('view'))
const controls = new Controls(root, words, { settings: { ...(hands && { hands }), ...(handsView && { handsView }) } })
/** An address in the query, from this page's own. */
const fileAt = (name: string): RemoteFile | null => {
  const url = query.get(name)
  return url ? { urls: [new URL(url, location.href).href] } : null
}

/** The room the query describes, if any. */
function roomAsked(): Room | null {
  const model = fileAt('room')
  if (!model) return null
  const [x = 0, y = 0, z = 0] = (query.get('roomAt') ?? '').split(',').map(Number)
  return { model, at: [x, y, z], without: query.get('roomWithout')?.split(',') }
}

/** A TJA file's text: UTF-8 if it is that, else Shift_JIS as old charts are. */
function decodeChart(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('shift_jis').decode(bytes)
  }
}

function hardest(song: Song): string {
  const wanted = query.get('course')
  if (wanted) return wanted
  // おに before 裏, then down.
  const order = [3, 4, 2, 1, 0]
  const found = order.map((difficulty) => song.courses.find((course) => course.difficulty === difficulty)).find(Boolean)
  return found?.course ?? 'Oni'
}

const sideOf = (name: string): Side | undefined => (['p1', 'p2', 'single'] as const).find((side) => side === query.get(name))

/** What the address says of 2P; null where nobody sits there. */
function secondOf(first: string, replay: string | null): Second | null {
  if (!query.has('course2') && !replay) return null
  return { course: query.get('course2') || first, side: sideOf('side2'), replay }
}

type Given = {
  chart: string
  /** 1P's record, and 2P's. */
  replay: string | null
  replay2?: string | null
  /** The song, by where it is, or as a file that was chosen. */
  music: RemoteFile | ArrayBuffer | null
}

async function show(player: Player, { chart: text, replay, replay2 = null, music }: Given): Promise<void> {
  controls.setLoading(true)
  const song = await Core.song(text)
  const chosen = music instanceof ArrayBuffer
  const course = hardest(song)
  const second = secondOf(course, replay2)
  if (second) seatTwo(player)
  const info = await player.open({ text, course, side: sideOf('side'), replay, second: second ?? undefined, remote: flag('remote'), files: chosen ? undefined : { music } })
  document.title = info.title ? `${info.title} · OTView` : 'OTView'
  controls.opened()
  const from = Number(query.get('t'))
  if (query.has('t') && Number.isFinite(from)) player.seek(from)
  if (chosen && player.audible && !(await player.setMusic(music))) controls.setNote(words.noAudio)
  if (flag('autoplay') || controls.settings.autoplay) void player.start()
}

function failed(error: unknown): void {
  console.error(error)
  controls.setLoading(false)
  controls.setNote(`${words.failedToLoad}: ${error instanceof Error ? error.message : String(error)}`)
}

async function fetchBytes(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${response.status} ${url}`)
  return response.arrayBuffer()
}

async function fromAddresses(player: Player, chartUrl: string): Promise<void> {
  const base = new URL(chartUrl, location.href)
  const record = async (name: string) => {
    const url = query.get(name)
    if (!url) return null
    const response = await fetch(new URL(url, location.href))
    return response.ok ? response.text() : null
  }
  const [chartBytes, replay, replay2] = await Promise.all([fetchBytes(base.href), record('replay'), record('replay2')])
  const chart = decodeChart(chartBytes)
  const named = query.get('audio')
  const wave = named ?? (await Core.song(chart)).wave
  // The WAVE is a file beside the chart.
  const url = named ? new URL(named, location.href) : new URL(wave.split('/').map(encodeURIComponent).join('/'), base)
  await show(player, { chart, replay, replay2, music: wave ? { urls: [url.href] } : null })
}

/** Asks for a chart's files: chosen or dropped, read here and sent nowhere. */
function askForFiles(player: Player): void {
  controls.setLoading(false)
  const veil = document.createElement('div')
  veil.className = 'otp-open otp-veil'
  veil.innerHTML = `<div class="otp-card"><h2></h2><p></p><footer><span></span><button class="otp-primary"></button></footer></div>`
  ;(veil.querySelector('h2') as HTMLElement).textContent = words.open
  ;(veil.querySelector('p') as HTMLElement).textContent = words.openHint
  const choose = veil.querySelector('button') as HTMLButtonElement
  choose.textContent = words.choose
  const input = document.createElement('input')
  input.type = 'file'
  input.multiple = true
  input.accept = '.tja,.json,audio/*,.ogg,.mp3,.wav,.m4a'
  const take = async (files: File[]) => {
    const chart = files.find((file) => /\.tja$/i.test(file.name))
    if (!chart) return
    // Two records are 1P's and 2P's, by their names.
    const records = files.filter((file) => /\.json$/i.test(file.name)).sort((a, b) => a.name.localeCompare(b.name))
    const song = files.find((file) => file !== chart && !records.includes(file))
    veil.hidden = true
    await show(player, {
      chart: decodeChart(await chart.arrayBuffer()),
      music: song ? await song.arrayBuffer() : null,
      replay: records[0] ? await records[0].text() : null,
      replay2: records[1] ? await records[1].text() : null,
    }).catch(failed)
  }
  choose.addEventListener('click', () => input.click())
  input.addEventListener('change', () => void take([...(input.files ?? [])]))
  root.addEventListener('dragover', (event) => {
    event.preventDefault()
    veil.classList.add('over')
  })
  root.addEventListener('dragleave', () => veil.classList.remove('over'))
  root.addEventListener('drop', (event) => {
    event.preventDefault()
    veil.classList.remove('over')
    void take([...(event.dataTransfer?.files ?? [])])
  })
  root.append(veil)
}

/** A seat's Don; it arrives when it arrives, and the lane does not wait for it. */
function giveDon(player: Player, seat: Seat): void {
  if (query.has('don') && !flag('don')) return
  // 1P's look, by the catalog's ids; what is left out is the plain Don's.
  const parts = seat === 1 ? ['costume', 'head', 'body', 'puchi'] : []
  const look = Object.fromEntries(parts.flatMap((part) => (query.get(part) ? [[part, query.get(part) as string]] : [])))
  import('./page/don')
    .then(({ makeDon }) => makeDon(look, seat))
    .then(
      (don) => player.setDon(don, seat),
      (error: unknown) => console.warn('The Don could not be loaded.', error),
    )
}

let seated = false
/** 2P sits down, once. */
function seatTwo(player: Player): void {
  if (!seated) giveDon(player, 2)
  seated = true
}

async function main(): Promise<void> {
  const player = await Player.create(root, {
    assets,
    fonts: gameFonts(assets),
    mute,
    stage: !query.has('stage') || flag('stage'),
    distributionRoot: query.get('distributionRoot') ?? undefined,
    // Only fetched when a recorded play is shown with them.
    hands: async (download, person) => (await import('./hands')).createHands({ assets, download, person, room: roomAsked() }),
  })
  player.setPerson(fileAt('person'))
  controls.attach(player)
  giveDon(player, 1)
  // For whoever tests the page from its console.
  Object.assign(window, { player })
  const chart = query.get('chart')
  if (chart) await fromAddresses(player, chart)
  else askForFiles(player)
}

main().catch(failed)
