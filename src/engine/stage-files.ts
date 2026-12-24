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

import { type Download, jsonOf } from './downloads'

/** A stage file's bytes by its name, "header/common_0"; rejects when it cannot be had. */
export type StageSource = {
  (name: string): Promise<Uint8Array<ArrayBuffer>>
  /**
   * Draws a set for each part; `preset`: the backdrop a chart asks for by name (SCENEPRESET), where
   * the catalog has it. `two`: of a play of two, which only has the bands over and under the lanes;
   * `leadFirst`: whether the dancers open with the lead alone even where the set does not ask.
   */
  choose(preset?: string, two?: boolean, leadFirst?: boolean): Promise<StageChoice>
  /** Whether the catalog has a chart's own backdrop of this name. */
  knows(preset: string): Promise<boolean>
}

type Entry = { name: string; file: string; size: number; sha256: string }

const INDEX_VERSION = 1

/** The plain files of a folder; `folder` ends with a slash. */
export function folderStage(folder: string, download: Download): StageSource {
  const catalog = once(() => catalogOf([folder + 'catalog.json'], download))
  return Object.assign((name: string) => download(`${folder}${name}.otanim`), {
    choose: async (preset?: string, two?: boolean, leadFirst?: boolean) => choose(await catalog(), undefined, preset, two, leadFirst),
    knows: async (preset: string) => knows(await catalog(), preset),
  })
}

/** What `read` gives, read once; what comes to nothing is read again the next time. */
function once<T>(read: () => Promise<T>): () => Promise<T> {
  let had: Promise<T> | null = null
  return () => {
    if (!had) {
      had = read()
      const forget = () => (had = null)
      had.then((value) => value ?? forget(), forget)
    }
    return had
  }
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

/** The published files; distribution roots are tried in the order given. */
export function publishedStage(distributionRoots: readonly string[], download: Download): StageSource {
  const bases = distributionRoots.map(root => root.endsWith('/') ? root : root + '/')
  const roots = bases.map(base => base + 'stage/otanim/')
  const index = once(async () => {
    let failure: unknown = new Error('no root to read the stage from')
    for (const root of roots) {
      try {
        return readIndex(await jsonOf(download, `${root}index.json`))
      } catch (error) {
        failure = error
      }
    }
    throw failure
  })
  // StageLibrary.BundleVersion 2 shares its catalog with the raw otanim files.
  const catalog = once(() => catalogOf(bases.map(base => base + 'stage/bundle/2/catalog.json'), download))
  const read = async (name: string) => {
    const entry = (await index()).get(name)
    if (!entry) throw new Error(`${name} is not among the published stage files`)
    return download({ urls: roots.map((root) => root + entry.file), size: entry.size, sha256: entry.sha256 })
  }
  return Object.assign(read, {
    choose: async (preset?: string, two?: boolean, leadFirst?: boolean) => {
      const [sets, there] = await Promise.all([catalog(), index()])
      return choose(sets, there, preset, two, leadFirst)
    },
    knows: async (preset: string) => knows(await catalog(), preset),
  })
}

// StageCatalog.Choose for a play of one or two. Each part draws independently; a chart's preset names the
// sets of its parts ('-': none), and what it leaves out, or the catalog does not have, is drawn.
const parts = ['header', 'renda', 'scene', 'clear', 'dancers', 'footer', 'crowd'] as const
type Part = typeof parts[number]
/** What a play of two has of them: the rest is where the second lane is. */
const partsOfTwo: readonly Part[] = ['header', 'renda']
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
type Pack = Partial<Record<Part | 'chibi', string>> & { singleOnly?: boolean }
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

/** The first catalog that can be read, or null: older folders and mirrors may have the files alone. */
async function catalogOf(urls: string[], download: Download): Promise<Catalog | null> {
  for (const url of urls) {
    const catalog = (await jsonOf(download, url).catch(() => null)) as Catalog | null
    if (catalog?.version === 1 && catalog.sets) return catalog
  }
  return null
}

const knows = (catalog: Catalog | null, preset: string): boolean => catalog !== null && packOf(catalog, preset) !== undefined

function choose(catalog: Catalog | null, available?: Map<string, Entry>, preset?: string, two = false, leadFirst = false): StageChoice {
  const wanted = two ? partsOfTwo : parts
  if (!catalog) return Object.fromEntries(wanted.map(part => [part, 'common_0']))
  const asks = packOf(catalog, preset)
  const pack = two && asks?.singleOnly ? undefined : asks
  const choice: StageChoice = {}
  for (const part of wanted) {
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
  if (leadFirst && choice.dancers) choice.troupe = { ...(choice.troupe ?? {}), leadFirst: true }
  return choice
}
