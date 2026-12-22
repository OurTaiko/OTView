import { createReadStream, existsSync, statSync } from 'node:fs'
import { cp, mkdir } from 'node:fs/promises'
import { dirname, extname, join, normalize, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import { tjaparser } from './tools/tjaparser'

// The part of the skin the player draws is in this repository (skin/, which tools/sync-skin.mjs
// fills). The rest is not: the stage, the fonts of the page here and the test songs are read from
// the game's checkout beside it (OURTAIKO_GAME to name another). All of it is served by the dev
// server under /assets and copied beside a build.
const here = dirname(fileURLToPath(import.meta.url))
const game = resolve(here, process.env.OURTAIKO_GAME ?? '../OurTaikoPlay', 'Assets/OurTaiko')
// The Don is the website's and is not in this repository either: the page here (not the package)
// reads its sources from OurTaikoNet's checkout (OURTAIKO_DON3D to name another).
const don3d = resolve(here, process.env.OURTAIKO_DON3D ?? '../OurTaikoNet/web/src/kit/don3d')

/** What the page asks for under /assets, and where it is. */
const roots: Record<string, string> = {
  skin: join(here, 'skin'),
  hands: join(here, 'hands'),
  stage: join(game, 'Resources/Stage'),
  fonts: join(game, 'Fonts'),
  sample: join(game, 'Tests/Shared/Songs~'),
}

const types: Record<string, string> = {
  '.png': 'image/png',
  '.ogg': 'audio/ogg',
  '.json': 'application/json',
  '.glb': 'model/gltf-binary',
  '.otanim': 'application/octet-stream',
  '.otf': 'font/otf',
  '.ttf': 'font/ttf',
  '.tja': 'text/plain; charset=utf-8',
  '.meta': 'text/plain; charset=utf-8',
}

function gameAssets(): Plugin {
  let out = ''
  return {
    name: 'ourtaiko-game-assets',
    configResolved(config) {
      out = resolve(config.root, config.build.outDir)
    },
    configureServer(server) {
      server.middlewares.use('/assets', (request, response, next) => {
        const path = decodeURIComponent((request.url ?? '').split('?')[0])
        const [, root, ...rest] = path.split('/')
        const base = roots[root]
        const file = base ? normalize(join(base, ...rest)) : ''
        if (!base || !file.startsWith(base) || !existsSync(file) || !statSync(file).isFile()) return next()
        response.setHeader('Content-Type', types[extname(file)] ?? 'application/octet-stream')
        response.setHeader('Cache-Control', 'no-cache')
        // Another dev server's page (a site trying the package) may read them too.
        response.setHeader('Access-Control-Allow-Origin', '*')
        createReadStream(file).pipe(response)
      })
    },
    async closeBundle() {
      // What the player reads, beside the built page; not the test songs.
      const wanted: [string, string][] = [
        ['skin', roots.skin],
        ['hands', roots.hands],
        ['stage', roots.stage],
        ['fonts/大江户勘亭流.otf', join(roots.fonts, '大江户勘亭流.otf')],
        ['fonts/DomCasualLTPro-Bold.ttf', join(roots.fonts, 'DomCasualLTPro-Bold.ttf')],
      ]
      for (const [to, from] of wanted) {
        if (!existsSync(from)) continue
        const target = join(out, 'assets', to)
        await mkdir(dirname(target), { recursive: true })
        // Unity's .meta files are not read (the skin's own three are, beside its sprite sheets).
        await cp(from, target, { recursive: true, filter: (source) => from === roots.skin || !/\.(?:meta|md)$/.test(source) })
      }
    },
  }
}

/**
 * The site's don3d sources ask their neighbour `../distribution` where files are; that one drags
 * in the site's API client and React. Here they get this page's few lines instead.
 */
function don3dDistribution(): Plugin {
  const standIn = resolve(here, 'src/page/distribution.ts')
  return {
    name: 'ourtaiko-don3d-distribution',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source === '../distribution' && importer?.startsWith(don3d)) return standIn
    },
  }
}

// `vite build --mode lib` builds the package (src/index.ts into lib/): the player without a page,
// a Don or any art, and the virtual hands beside it (src/hands into lib/hands.js), with pixi.js,
// three.js (only the hands'), mediabunny (only making a video fetches it) and the Ogg decoder (only
// a browser without its own fetches it) left for whoever uses it to bundle once. Anything else is the page: the dev server, and `vite build`
// into dist/ with the art copied beside it.
export default defineConfig(({ mode }) =>
  mode === 'lib'
    ? {
        resolve: { alias: tjaparser },
        build: {
          target: 'es2022',
          outDir: 'lib',
          copyPublicDir: false,
          lib: {
            entry: { index: resolve(here, 'src/index.ts'), hands: resolve(here, 'src/hands/index.ts') },
            formats: ['es'],
            fileName: (_, name) => `${name}.js`,
            cssFileName: 'style',
          },
          rollupOptions: { external: ['pixi.js', 'mediabunny', '@wasm-audio-decoders/ogg-vorbis', /^three(?:\/|$)/] },
        },
      }
    : {
        base: './',
        plugins: [gameAssets(), don3dDistribution()],
        resolve: {
          alias: [...tjaparser, { find: '@don3d', replacement: don3d }],
          // The Don's sources live in OurTaikoNet's checkout: their `three` is this project's.
          dedupe: ['three'],
        },
        server: { port: 8770, strictPort: true, fs: { allow: [here, don3d] } },
        build: { target: 'es2022', assetsDir: 'bundle' },
      },
)
