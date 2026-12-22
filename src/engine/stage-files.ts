// Where a stage's files come from. Two layouts:
//
//   a folder of plain files, as the game carries them:   <folder><part>/<name>.otanim
//   the published ones, on the distribution root:        <root>index.json
//                                                        <root><part>/<name>.<hash16>.otanim
//
// The published layout is the game's (its Tools/stage-publish writes it, under stage/otanim/):
// index.json names every file, with its size and SHA-256, and a file never changes under its
// name. A page may give more than one root holding the same files (a mirror, then the root it
// copies): each is tried in turn, and a file that is not the one the index names is passed over.

/** A stage file's bytes by its name, "header/common_0"; rejects when it cannot be had. */
export type StageSource = {
  (name: string): Promise<Uint8Array<ArrayBuffer>>
  /** Draws a set for each part; `preset`: the backdrop a chart asks for by name (SCENEPRESET), where the catalog has it. */
  choose(preset?: string): Promise<StageChoice>
  /** Whether the catalog has a chart's own backdrop of this name. */
  knows(preset: string): Promise<boolean>
}

type Entry = { name: string; file: string; size: number; sha256: string }

type Get = (url: string) => Promise<Response>

const INDEX_VERSION = 1

async function bytesOf(get: Get, url: string): Promise<Uint8Array<ArrayBuffer>> {
  const response = await get(url)
  if (!response.ok) throw new Error(`${url}: ${response.status} ${response.statusText}`)
  return new Uint8Array(await response.arrayBuffer())
}

/** The plain files of a folder; `folder` ends with a slash. */
export function folderStage(folder: string, get: Get = (url) => fetch(url)): StageSource {
  return Object.assign((name: string) => bytesOf(get, `${folder}${name}.otanim`), {
    choose: (preset?: string) => choose([folder + 'catalog.json'], get, undefined, preset),
    knows: (preset: string) => knows([folder + 'catalog.json'], get, preset),
  })
}

function readIndex(value: unknown): Map<string, Entry> {
  const index = value as { version?: unknown; files?: unknown } | null
  if (!index || index.version !== INDEX_VERSION || !Array.isArray(index.files)) {
    throw new Error('not a stage index of version ' + INDEX_VERSION)
  }
  const entries = new Map<string, Entry>()
  for (const entry of index.files as Partial<Entry>[]) {
    const { name, file, size, sha256 } = entry ?? {}
    if (typeof name !== 'string' || typeof file !== 'string' || typeof size !== 'number' || typeof sha256 !== 'string') continue
    // A file is a path under the root and nothing else.
    if (!/^[\w.-]+(\/[\w.-]+)*$/.test(file) || file.split('/').includes('..')) continue
    entries.set(name, { name, file, size, sha256: sha256.toLowerCase() })
  }
  return entries
}

async function sha256Of(bytes: Uint8Array<ArrayBuffer>): Promise<string | null> {
  // Only pages served securely can hash; elsewhere the size alone is checked.
  const subtle = globalThis.crypto?.subtle
  if (!subtle) return null
  const digest = new Uint8Array(await subtle.digest('SHA-256', bytes))
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** The published files; distribution roots are tried in the order given. */
export function publishedStage(distributionRoots: readonly string[], get: Get = (url) => fetch(url)): StageSource {
  const bases = distributionRoots.map(root => root.endsWith('/') ? root : root + '/')
  const roots = bases.map(base => base + 'stage/otanim/')
  const catalogs = bases.map(base => base + 'stage/bundle/2/catalog.json')
  let index: Promise<Map<string, Entry>> | null = null
  const entries = async (): Promise<Map<string, Entry>> => {
    let failure: unknown = new Error('no root to read the stage from')
    for (const root of roots) {
      try {
        const response = await get(`${root}index.json`)
        if (!response.ok) throw new Error(`${root}index.json: ${response.status} ${response.statusText}`)
        return readIndex(await response.json())
      } catch (error) {
        failure = error
      }
    }
    throw failure
  }
  const manifest = () => index ??= entries()
  const read = async (name: string) => {
    const entry = (await manifest()).get(name)
    if (!entry) throw new Error(`${name} is not among the published stage files`)
    let failure: unknown = null
    for (const root of roots) {
      try {
        const bytes = await bytesOf(get, root + entry.file)
        if (bytes.length !== entry.size) throw new Error(`${root}${entry.file}: ${bytes.length} bytes, not ${entry.size}`)
        const hash = await sha256Of(bytes)
        if (hash !== null && hash !== entry.sha256) throw new Error(`${root}${entry.file}: not the file the index names`)
        return bytes
      } catch (error) {
        failure = error
      }
    }
    throw failure
  }
  // StageLibrary.BundleVersion 2 shares its catalog with the raw otanim files.
  return Object.assign(read, {
    choose: async (preset?: string) => choose(catalogs, get, await manifest(), preset),
    knows: (preset: string) => knows(catalogs, get, preset),
  })
}

// StageCatalog.Choose for a solo play. Each part draws independently; a chart's preset names the
// sets of its parts ('-': none), and what it leaves out, or the catalog does not have, is drawn.
const parts = ['header', 'renda', 'scene', 'clear', 'dancers', 'footer', 'crowd'] as const
type Part = typeof parts[number]
type SetInfo = {
  random?: boolean
  spread?: [number, number][]
  /** Of a troupe: how many it is, where its dance and its ways out start, whether its lead opens alone, whether it is one file. */
  members?: number
  dance?: number
  leave?: number
  leaveEach?: number[]
  leadFirst?: boolean
  movie?: boolean
}
type Pack = Partial<Record<Part | 'chibi', string>>
type Catalog = { version: number; presets?: Record<string, Pack>; sets: Record<Part, Record<string, SetInfo>> }
/** How a troupe is not the usual one: five who hop in over 80 frames, three of them from the start. */
export type TroupeKind = Pick<SetInfo, 'members' | 'dance' | 'leaveEach' | 'leadFirst' | 'movie'>
export type StageChoice = Partial<Record<Part | 'chibi', string>> & { leave?: number; scatter?: [number, number]; troupe?: TroupeKind }

const NAME = /^[\w-]+$/
/** A preset's word for a part it leaves empty. */
const NOTHING = '-'

/** The files of a troupe, in the order they come. */
export function troupeFiles(name: string, troupe: TroupeKind = {}): string[] {
  if (troupe.movie) return [`dancers/${name}`]
  const members = Math.min(Math.max(Math.trunc(troupe.members ?? 5), 1), 5)
  return Array.from({ length: members }, (_, i) => `dancers/${name}_${i}`)
}

function packOf(catalog: Catalog, preset: string | undefined): Pack | undefined {
  const wanted = preset?.trim().toLowerCase()
  if (!wanted) return undefined
  return Object.entries(catalog.presets ?? {}).find(([name]) => name.trim().toLowerCase() === wanted)?.[1]
}

async function catalogAt(url: string, get: Get): Promise<Catalog | null> {
  const response = await get(url)
  if (!response.ok) return null
  const catalog: Catalog = await response.json()
  return catalog.version === 1 && catalog.sets ? catalog : null
}

async function knows(urls: string[], get: Get, preset: string): Promise<boolean> {
  for (const url of urls) {
    const catalog = await catalogAt(url, get).catch(() => null)
    if (catalog) return packOf(catalog, preset) !== undefined
  }
  return false
}

async function choose(urls: string[], get: Get, available?: Map<string, Entry>, preset?: string): Promise<StageChoice> {
  for (const url of urls) {
    try {
      const catalog = await catalogAt(url, get)
      if (!catalog) continue
      const pack = packOf(catalog, preset)
      const choice: StageChoice = {}
      for (const part of parts) {
        const asked = pack?.[part]?.trim()
        if (asked === NOTHING) continue
        const sets = catalog.sets[part] ?? {}
        const there = ([name, info]: [string, SetInfo]) => {
          if (!NAME.test(name)) return false
          if (!available) return true
          return part === 'dancers' ? troupeFiles(name, info).every((file) => available.has(file)) : available.has(`${part}/${name}`)
        }
        let found = Object.entries(sets).find((set) => set[0] === asked && there(set))
        if (!found) {
          const pool = Object.entries(sets).filter((set) => set[1].random !== false && there(set))
          found = pool[Math.floor(Math.random() * pool.length)]
        }
        if (!found) continue
        const [name, info] = found
        choice[part] = name
        if (part === 'renda') choice.scatter = info.spread?.[0]
        if (part !== 'dancers') continue
        choice.leave = info.leave
        const { members, dance, leaveEach, leadFirst, movie } = info
        if (members !== undefined || dance !== undefined || leaveEach || leadFirst || movie) choice.troupe = { members, dance, leaveEach, leadFirst, movie }
      }
      const chibi = pack?.chibi?.trim()
      if (chibi && NAME.test(chibi) && (!available || available.has(`chibi/${chibi}`))) choice.chibi = chibi
      return choice
    } catch {
      // Try the next mirror.
    }
  }
  // Older folders and mirrors may have the files alone.
  return Object.fromEntries(parts.map(part => [part, 'common_0']))
}
