// Takes pictures of the virtual hands through headless Edge (tools, not the package):
//   node shoot-hands.mjs [view...]
// Waits for preview.html to draw its frame (it sets the title when done), then screenshots it.
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'

const require = createRequire(`${process.env.TEMP ?? '/tmp'}/pptr/`)
const puppeteer = require('puppeteer-core')

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--no-first-run', '--window-size=1280,720'],
})
for (const view of process.argv.slice(2).length ? process.argv.slice(2) : ['player', 'shoulder', 'side', 'cabinet']) {
  const page = await browser.newPage()
  await page.setViewport({ width: 1280, height: 720 })
  await page.goto(`http://localhost:8770/preview.html?view=${view}&t=2.4`, { waitUntil: 'load', timeout: 60000 })
  await page.waitForFunction(() => document.title === 'ready' || document.title === 'failed', { timeout: 120000 })
  const title = await page.title()
  if (title === 'failed') {
    writeFileSync(`shot-${view}.png`, await page.screenshot())
    console.log(view, 'FAILED:', await page.evaluate(() => document.body.textContent))
  } else {
    writeFileSync(`shot-${view}.png`, await page.screenshot())
    console.log(view, 'ok')
  }
  await page.close()
}
await browser.close()