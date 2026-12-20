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
export type StageSource = (name: string) => Promise<Uint8Array<ArrayBuffer>>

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
  return (name) => bytesOf(get, `${folder}${name}.otanim`)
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

/** The published files; each of `roots` ends with a slash and is tried in the order given. */
export function publishedStage(roots: readonly string[], get: Get = (url) => fetch(url)): StageSource {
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
  return async (name) => {
    index ??= entries()
    const entry = (await index).get(name)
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
}
