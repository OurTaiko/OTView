// Exports the player's video with the player's own exporter (WebCodecs + offline audio mix),
// hardware GPU WebGL and hardware video encoding where the browser has them:
//
//   node fast-export.mjs <replay> <chart> <audio> [view] [fps] [out] [width] [height] [preset]
//
// <replay>, <chart>, <audio> may be http(s) URLs or local files. A remote score replay endpoint
// whose body wraps the PlayRecord beside the score (the site's shape) is unwrapped automatically.
// The page is served by `pnpm dev` (http://localhost:8770). The site's own exportVideo is used,
// so the result has the song and the hit sounds, not just the picture.
import { createRequire } from 'node:module'
import { closeSync, existsSync, mkdirSync, openSync, renameSync, unlinkSync, writeFileSync, writeSync } from 'node:fs'
import { basename, dirname, relative, resolve } from 'node:path'

const require = createRequire(`${process.env.TEMP ?? '/tmp'}/pptr/`)
const puppeteer = require('puppeteer-core')

const [replaySpec, chartSpec, audioSpec, view = 'shoulder', fpsArg = '30', outArg = 'reference/out/hands-replay.mp4', widthArg = '1280', heightArg = '720', preset = ''] = process.argv.slice(2)
if (!replaySpec || !chartSpec || !audioSpec) {
  console.error('usage: node fast-export.mjs <replay> <chart> <audio> [view] [fps] [out] [width] [height] [preset]')
  process.exit(2)
}
const fps = Number(fpsArg)
const width = Number(widthArg)
const height = Number(heightArg)
const out = resolve(outArg)
mkdirSync(dirname(out), { recursive: true })
const temp = `${out}.part`
if (existsSync(temp)) unlinkSync(temp)

const urlFor = (spec) => `/reference/out/${basename(spec)}`

async function localize(spec, name, kind) {
  if (/^https?:\/\//.test(spec)) {
    const response = await fetch(spec)
    if (!response.ok) throw new Error(`${response.status} ${spec}`)
    if (kind === 'json') {
      const body = await response.json()
      // The site's /scores/{id}/replay answers {score, nickname, replay}; the record is `replay`.
      writeFileSync(`reference/out/${name}`, JSON.stringify(body.replay ?? body))
    } else if (kind === 'binary') {
      writeFileSync(`reference/out/${name}`, Buffer.from(await response.arrayBuffer()))
    } else {
      writeFileSync(`reference/out/${name}`, await response.text())
    }
    return `/reference/out/${name}`
  }
  const path = resolve(spec)
  const rel = relative(resolve('.'), path)
  if (!rel.startsWith('..')) return `/${rel.replace(/\\/g, '/')}`
  throw new Error('local inputs have to be inside this workspace: ' + spec)
}

const replay = await localize(replaySpec, 'replay.json', 'json')
const chart = await localize(chartSpec, 'chart.tja', 'text')
const audio = await localize(audioSpec, 'audio.ogg', 'binary')

// No SwiftShader here: default headless Edge uses the installed GPU (checked: NVIDIA D3D11 on this
// machine), and the exporter asks WebCodecs for a hardware encoder.
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
  args: ['--no-first-run', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
})
const page = await browser.newPage()
await page.setViewport({ width, height })
let fd = null
let written = 0
let nextProgress = 0
await page.exposeFunction('__exportProgress', (value) => {
  if (typeof value !== 'number') return
  if (value >= nextProgress || value >= 1) {
    console.log(`export ${(value * 100).toFixed(1)}%`)
    nextProgress = Math.min(1, Math.floor(value * 20) / 20 + 0.05)
  }
})
await page.exposeFunction('__saveChunk', (base64) => {
  const bytes = Buffer.from(base64, 'base64')
  if (fd === null) {
    fd = openSync(temp, 'w')
  }
  writeSync(fd, bytes)
  written += bytes.length
})

let result
try {
  page.on('requestfailed', (request) => {
    if (!request.url().includes('favicon')) console.log('request failed:', request.url(), request.failure()?.errorText)
  })
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('favicon')) console.log('console error:', message.text())
  })
  const query = new URLSearchParams({ view, replay, chart, audio, course: 'Oni' })
  if (preset) query.set('preset', preset)
  await page.goto(`http://localhost:8770/player-capture.html?${query}`, { waitUntil: 'load', timeout: 60000 })
  await page.waitForFunction(() => document.title === 'ready' || document.title === 'failed', { timeout: 300000 })
  if ((await page.title()) === 'failed') throw new Error(await page.evaluate(() => document.body.textContent))
  result = await page.evaluate(({ width, height, fps }) => globalThis.__exportVideo({ width, height, fps }), { width, height, fps })
} finally {
  if (fd !== null) closeSync(fd)
  await browser.close()
}
if (result.extension && !out.endsWith(result.extension)) {
  const final = out.replace(/\.[^.]+$/, '') + result.extension
  renameSync(temp, final)
  console.log(`${final}: ${(written / 1024 / 1024).toFixed(1)} MB, ${result.duration.toFixed(1)}s, ${result.type}`)
} else {
  renameSync(temp, out)
  console.log(`${out}: ${(written / 1024 / 1024).toFixed(1)} MB, ${result.duration.toFixed(1)}s, ${result.type}`)
}
