// The page: a chart player that is given addresses and plays what is there, like a video
// player is given a video. It is one user of the package (index.ts), as a site's own page would
// be: it puts the player into an element and hands it a Don. Nothing here is specific to a site.
//
//   ?chart=<url of a .tja>           the chart
//   &audio=<url>                     its song; left out, the WAVE the chart names beside it
//   &course=Oni                      the course; left out, the hardest the file has
//   &replay=<url of a play record>   shows that play instead of the chart playing itself
//   &t=<seconds>                     where to start
//   &autoplay  &mute  &lang=ja|en|zh  &stage=0  &don=0
//   &distributionRoot=<distribution root, e.g. https://distrib.ourtaiko.org/>
//   &puchi=<id>  &costume=<id>  &head=<id>  &body=<id>   the Don's companion and clothes
//
// Opened without a chart it asks for files, which never leave the browser.

import { Controls, Core, Player, wordsFor, type Song } from './index'
import { gameFonts } from './page/fonts'

const query = new URLSearchParams(location.search)
const flag = (name: string) => query.has(name) && query.get(name) !== '0' && query.get(name) !== 'false'
const words = wordsFor(query.get('lang') ?? navigator.language)
document.documentElement.lang = query.get('lang') ?? navigator.language
const assets = new URL(import.meta.env.VITE_ASSETS ?? './assets/', location.href).href
const mute = flag('mute')

const root = document.getElementById('player') as HTMLElement
const controls = new Controls(root, words)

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

type Given = { chart: string; audio: Promise<ArrayBuffer | null>; replay: string | null }

async function show(player: Player, given: Given): Promise<void> {
  controls.setLoading(true)
  controls.setNote(words.loading)
  try {
    const song = await Core.song(given.chart)
    const info = await player.open({ text: given.chart, course: hardest(song), replay: given.replay })
    document.title = info.title ? `${info.title} · OTView` : 'OTView'
    controls.opened()
    const from = Number(query.get('t'))
    if (query.has('t') && Number.isFinite(from)) player.seek(from)
    // The chart is on screen; the song follows. It plays from wherever the play is by then.
    if (player.audible) {
      controls.setNote(words.loadingAudio)
      const bytes = await given.audio
      const heard = bytes ? await player.setMusic(bytes) : false
      controls.setNote(heard ? '' : words.noAudio)
    }
    if (flag('autoplay') || controls.settings.autoplay) void player.start()
  } catch (error) {
    console.error(error)
    controls.setLoading(false)
    controls.setNote(`${words.failedToLoad}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

async function fetchBytes(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${response.status} ${url}`)
  return response.arrayBuffer()
}

async function fromAddresses(player: Player, chartUrl: string): Promise<void> {
  controls.setNote(words.loading)
  try {
    const base = new URL(chartUrl, location.href)
    const [chartBytes, replay] = await Promise.all([
      fetchBytes(base.href),
      query.get('replay') ? fetch(new URL(query.get('replay') as string, location.href)).then((response) => (response.ok ? response.text() : null)) : null,
    ])
    const chart = decodeChart(chartBytes)
    const named = query.get('audio')
    const audio = (async () => {
      if (!player.audible) return null
      const wave = named ?? (await Core.song(chart)).wave
      if (!wave) return null
      // The WAVE is a file beside the chart.
      const url = named ? new URL(named, location.href) : new URL(wave.split('/').map(encodeURIComponent).join('/'), base)
      return fetchBytes(url.href).catch(() => null)
    })()
    await show(player, { chart, audio, replay })
  } catch (error) {
    console.error(error)
    controls.setLoading(false)
    controls.setNote(`${words.failedToLoad}: ${error instanceof Error ? error.message : String(error)}`)
  }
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
    const record = files.find((file) => /\.json$/i.test(file.name))
    const song = files.find((file) => file !== chart && file !== record)
    veil.hidden = true
    await show(player, {
      chart: decodeChart(await chart.arrayBuffer()),
      audio: song ? song.arrayBuffer() : Promise.resolve(null),
      replay: record ? await record.text() : null,
    })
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

async function main(): Promise<void> {
  const player = await Player.create(root, {
    assets,
    fonts: gameFonts(assets),
    mute,
    stage: !query.has('stage') || flag('stage'),
    distributionRoot: query.get('distributionRoot') ?? undefined,
    // Only fetched when a recorded play is shown with them.
    hands: async () => (await import('./hands')).createHands({ assets }),
  })
  controls.attach(player)
  if (!query.has('don') || flag('don')) {
    // The Don's look, by the catalog's ids; what is left out is the plain Don's.
    const look = Object.fromEntries(['costume', 'head', 'body', 'puchi'].flatMap((part) => (query.get(part) ? [[part, query.get(part) as string]] : [])))
    // It arrives when it arrives; the lane does not wait for it.
    import('./page/don')
      .then(({ makeDon }) => makeDon(look))
      .then(
        (don) => player.setDon(don),
        (error: unknown) => console.warn('The Don could not be loaded.', error),
      )
  }
  // For whoever tests the page from its console.
  Object.assign(window, { player })
  const chart = query.get('chart')
  if (chart) await fromAddresses(player, chart)
  else askForFiles(player)
}

main().catch((error: unknown) => {
  console.error(error)
  controls.setLoading(false)
  controls.setNote(`${words.failedToLoad}: ${error instanceof Error ? error.message : String(error)}`)
})
