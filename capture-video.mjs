// Records a play into a video (tools, not the package):
//   node capture-video.mjs [replay] [view] [fps] [page] [chart] [audio] [course]
//
//   replay  a PlayRecord's address (the site's replay endpoint, or a file's); left out, a built-in
//           set piece of a few seconds is played instead
//   view    the camera: any name in handsViews (src/engine/hands.ts), e.g. shoulder, play,
//           faceClose, wide; shoulder unless given
//   fps     frames per second (30)
//   page    capture.html, the hands alone, or player-capture.html, the whole player with the hands
//           filling the picture and the lane on the cabinet's screen (needs chart and audio)
//   chart   the TJA's address, for the player page
//   audio   the song's address, for the player page
//   course  the block to show (Oni)
// Pulls one drawn frame per step out of capture.html through headless Edge, writes them as JPEGs
// under reference/out/frames/, keeps the replay it used under reference/out/, and encodes them
// with ffmpeg into reference/out/hands-replay.mp4.
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'

const require = createRequire(`${process.env.TEMP ?? '/tmp'}/pptr/`)
const puppeteer = require('puppeteer-core')

const replay = process.argv[2] ?? ''
const view = process.argv[3] || 'shoulder'
const fps = Number(process.argv[4] ?? 30)
const pageName = process.argv[5] || 'capture.html'
const chart = process.argv[6] ?? ''
const audio = process.argv[7] ?? ''
const course = process.argv[8] || 'Oni'
const dir = 'reference/out/frames'
mkdirSync(dir, { recursive: true })

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-first-run', '--window-size=1280,720'],
})
const page = await browser.newPage()
await page.setViewport({ width: 1280, height: 720 })
// The record is fetched here and handed to the page as a same-origin file: the site need not
// agree to cross-origin reads for this to work.
if (replay) {
  const response = await fetch(replay)
  if (!response.ok) throw new Error(`${response.status} ${replay}`)
  // The site's replay endpoint wraps the record beside the score: what the record reader wants is
  // the record itself, as the site's player hands it (replay.replay).
  const body = JSON.parse(await response.text())
  writeFileSync('reference/out/replay.json', JSON.stringify(body.replay ?? body))
}
if (chart) {
  const response = await fetch(chart)
  if (!response.ok) throw new Error(`${response.status} ${chart}`)
  writeFileSync('reference/out/chart.tja', await response.text())
}
if (audio) {
  const response = await fetch(audio)
  if (!response.ok) throw new Error(`${response.status} ${audio}`)
  writeFileSync('reference/out/audio.ogg', Buffer.from(await response.arrayBuffer()))
}
const query = new URLSearchParams({ view })
if (replay) query.set('replay', '/reference/out/replay.json')
if (chart) query.set('chart', '/reference/out/chart.tja')
if (audio) query.set('audio', '/reference/out/audio.ogg')
if (pageName !== 'capture.html') query.set('course', course)
await page.goto(`http://localhost:8770/${pageName}?${query}`, { waitUntil: 'load', timeout: 60000 })
await page.waitForFunction(() => document.title === 'ready' || document.title === 'failed', { timeout: 180000 })
if ((await page.title()) === 'failed') throw new Error(await page.evaluate(() => document.body.textContent))
const duration = await page.evaluate(() => globalThis.__duration)
const frames = Math.round(duration * fps)
console.log(`${view}, ${frames} frames over ${duration.toFixed(1)}s`)
for (let i = 0; i < frames; i++) {
  const data = await page.evaluate((frame, rate) => globalThis.__draw(frame, rate), i, fps)
  writeFileSync(`${dir}/f${String(i).padStart(5, '0')}.jpg`, Buffer.from(data.slice(data.indexOf(',') + 1), 'base64'))
  if (i % 300 === 0) console.log(`${i}/${frames}`)
}
await browser.close()
execFileSync('ffmpeg', ['-y', '-framerate', String(fps), '-i', `${dir}/f%05d.jpg`, '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', 'reference/out/hands-replay.mp4'], { stdio: 'inherit' })
console.log('reference/out/hands-replay.mp4 done')
