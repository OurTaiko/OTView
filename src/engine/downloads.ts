// Everything the player fetches goes through here: its skin and sounds, the stage, the virtual
// hands, and the files of the chart it was opened with. All of it is fetched at once (the browser
// decides how many at a time), each file from the first of its addresses that gives it, and how
// far the whole of it has come is one number for the page to show.

/** A file to fetch: the addresses that have it, tried in turn (a mirror before what it copies). */
export type RemoteFile = {
  urls: readonly string[]
  /** Its bytes; a file of another size is not it. Known, the progress is right from the start. */
  size?: number
  /** Its SHA-256 in hex; a file with another is not it (not checked on a page that is not served securely). */
  sha256?: string
}

/** Bytes come and bytes in all, of the files being fetched and those fetched along with them. */
export type Progress = { loaded: number; total: number }

export type DownloadOptions = {
  signal?: AbortSignal
  /** A large file that is to leave the line to the others. */
  low?: boolean
}

export type Download = (file: string | RemoteFile, options?: DownloadOptions) => Promise<Uint8Array<ArrayBuffer>>

type Get = (url: string, init: RequestInit) => Promise<Response>

/** An address that gives nothing for this long is given up for the next: slow is fine, still is not. */
const STALL_MS = 30_000

async function sha256Of(bytes: Uint8Array<ArrayBuffer>): Promise<string | null> {
  // Only pages served securely can hash; elsewhere the size alone is checked.
  const subtle = globalThis.crypto?.subtle
  if (!subtle) return null
  const digest = new Uint8Array(await subtle.digest('SHA-256', bytes))
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** What the answer says of its length; nothing where it was packed for the way (its length is then another). */
function lengthOf(response: Response): number {
  if (response.headers.get('content-encoding')) return 0
  const length = Number(response.headers.get('content-length'))
  return Number.isSafeInteger(length) && length > 0 ? length : 0
}

function joined(chunks: readonly Uint8Array[], size: number): Uint8Array<ArrayBuffer> {
  const whole = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    whole.set(chunk, at)
    at += chunk.byteLength
  }
  return whole
}

export class Downloads {
  /** The files since nothing was being fetched, the finished ones too, so that the progress does not go back. */
  private files: Progress[] = []
  private active = 0
  private readonly stopped = new AbortController()

  constructor(private readonly request: Get = (url, init) => fetch(url, init)) {}

  /** Null while nothing is being fetched. */
  get progress(): Progress | null {
    if (this.active === 0) return null
    const sum = { loaded: 0, total: 0 }
    for (const { loaded, total } of this.files) {
      sum.loaded += loaded
      sum.total += Math.max(total, loaded)
    }
    return sum
  }

  /** Whoever wanted the files is gone: what is being fetched stops, and nothing is fetched any more. */
  stop(): void {
    this.stopped.abort()
  }

  /** A file's bytes. Rejects with what the last of its addresses failed with, or as `signal` says. */
  readonly get: Download = async (file, { signal: asked, low } = {}) => {
    const signal = asked ? AbortSignal.any([asked, this.stopped.signal]) : this.stopped.signal
    const { urls, size, sha256 } = typeof file === 'string' ? { urls: [file] } as RemoteFile : file
    const progress: Progress = { loaded: 0, total: size ?? 0 }
    this.files.push(progress)
    this.active++
    try {
      let failure: unknown = new Error('no address to fetch the file from')
      for (const url of new Set(urls)) {
        try {
          const bytes = await this.read(url, size, progress, { signal, low })
          const hash = sha256 === undefined ? null : await sha256Of(bytes)
          if (hash !== null && hash !== sha256?.toLowerCase()) throw new Error(`${url}: not the file it should be`)
          return bytes
        } catch (error) {
          if (signal.aborted) throw error
          failure = error
        }
      }
      throw failure
    } catch (error) {
      // Nothing more comes of it: it is not waited for.
      progress.total = progress.loaded
      throw error
    } finally {
      this.active--
      if (this.active === 0) this.files = []
    }
  }

  private async read(url: string, size: number | undefined, progress: Progress, { signal, low }: DownloadOptions & { signal: AbortSignal }): Promise<Uint8Array<ArrayBuffer>> {
    signal.throwIfAborted()
    const stalled = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const alive = () => {
      clearTimeout(timer)
      timer = setTimeout(() => stalled.abort(new Error(`${url}: nothing came for ${STALL_MS / 1000} seconds`)), STALL_MS)
    }
    progress.loaded = 0
    progress.total = size ?? 0
    alive()
    try {
      const response = await this.request(url, {
        signal: AbortSignal.any([signal, stalled.signal]),
        ...(low ? { priority: 'low' } : {}),
      })
      if (!response.ok) throw new Error(`${url}: ${response.status} ${response.statusText}`)
      if (size === undefined) progress.total = lengthOf(response)
      const chunks: Uint8Array[] = []
      const reader = response.body?.getReader()
      for (;;) {
        const { done, value } = (await reader?.read()) ?? { done: true }
        if (done || !value) break
        alive()
        chunks.push(value)
        progress.loaded += value.byteLength
        if (size !== undefined && progress.loaded > size) {
          void reader?.cancel().catch(() => undefined)
          break
        }
      }
      if (size !== undefined && progress.loaded !== size) throw new Error(`${url}: ${progress.loaded} bytes, not ${size}`)
      return joined(chunks, progress.loaded)
    } finally {
      clearTimeout(timer)
    }
  }
}

/** A file that is JSON. */
export async function jsonOf(download: Download, file: string | RemoteFile): Promise<unknown> {
  return JSON.parse(new TextDecoder().decode(await download(file)))
}
