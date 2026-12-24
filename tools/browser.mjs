// Opens a page of this repository in a browser that is on the machine, out of sight, and takes what
// the page hands back: it posts files to /made/<name>, and at last its JSON to /made/done.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve, sep } from 'node:path'

const BROWSERS = [
  process.env.CHROME,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
]
/** How long a page may take. */
const PATIENCE = 180_000
const TYPES = { '.glb': 'model/gltf-binary', '.png': 'image/png', '.json': 'application/json' }

/** The Vite plugin that keeps what a page makes in a folder, and gives it back to the page. */
export function keeper(folder) {
  let finish
  const done = new Promise((resolve) => (finish = resolve))
  const plugin = {
    name: 'otview-made',
    configureServer(server) {
      server.middlewares.use('/made', (request, response) => {
        const name = decodeURIComponent((request.url ?? '/').split('?')[0]).slice(1)
        const file = resolve(folder, name)
        if (!file.startsWith(folder + sep)) return response.writeHead(403).end()
        if (request.method !== 'POST') {
          if (!existsSync(file)) return response.writeHead(404).end()
          return response.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file))
        }
        const chunks = []
        request.on('data', (chunk) => chunks.push(chunk))
        request.on('end', () => {
          const data = Buffer.concat(chunks)
          if (name === 'done') finish(JSON.parse(data.toString()))
          else {
            mkdirSync(dirname(file), { recursive: true })
            writeFileSync(file, data)
            console.log(`${name}: ${(data.length / 1024).toFixed(0)} KB`)
          }
          response.end()
        })
      })
    },
  }
  return { plugin, done }
}

/** Shows the page until it is done; without a browser it knows, asks for it to be opened in one. */
export async function show(address, done) {
  const browser = BROWSERS.find((path) => path && existsSync(path))
  if (!browser) {
    console.log(`No Chrome or Edge was found (CHROME=<its path> names one). Open ${address} in any browser; this goes on when the page is done.`)
    return done
  }
  const profile = mkdtempSync(join(tmpdir(), 'otview-'))
  const child = spawn(browser, ['--headless=new', '--no-first-run', '--disable-extensions', '--enable-unsafe-swiftshader', `--user-data-dir=${profile}`, address], { stdio: 'ignore' })
  const ended = new Promise((resolve) => child.once('exit', resolve))
  let timer
  try {
    return await Promise.race([
      done,
      ended.then(() => Promise.reject(new Error('The browser went away before the page was done.'))),
      new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`The page took more than ${PATIENCE / 1000} s.`)), PATIENCE))),
    ])
  } finally {
    clearTimeout(timer)
    child.kill()
    await ended
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 })
  }
}
