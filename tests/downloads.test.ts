import { afterEach, describe, expect, it, vi } from 'vitest'
import { Downloads } from '../src/engine/downloads'

const bytes = (length: number, value = 1) => new Uint8Array(length).fill(value)

/** An answer whose bytes are sent when the test says. */
function slow(headers: Record<string, string> = {}) {
  let to!: ReadableStreamDefaultController<Uint8Array>
  const response = new Response(new ReadableStream<Uint8Array>({ start: (controller) => void (to = controller) }), { headers })
  return { response, send: (length: number) => to.enqueue(bytes(length)), end: () => to.close() }
}

/** A fetch that gives each address its answer, and stops as it is told to. */
const serve = (answers: Record<string, Response | Error>) => async (url: string, { signal }: RequestInit) => {
  const answer = answers[url] ?? new Response(null, { status: 404 })
  if (answer instanceof Error) throw answer
  const reader = answer.body?.getReader()
  const body = new ReadableStream<Uint8Array>({
    async start(to) {
      signal?.addEventListener('abort', () => to.error(signal.reason))
      for (;;) {
        const { done, value } = (await reader?.read()) ?? { done: true }
        if (done || !value) break
        to.enqueue(value)
      }
      if (!signal?.aborted) to.close()
    },
  })
  return new Response(body, { status: answer.status, headers: answer.headers })
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 5))

afterEach(() => void vi.useRealTimers())

describe('downloads', () => {
  it('fetches at once and counts all of it together, until nothing is left', async () => {
    const [song, picture] = [slow(), slow({ 'content-length': '100' })]
    const downloads = new Downloads(serve({ song: song.response, picture: picture.response }))
    expect(downloads.progress).toBeNull()
    const both = Promise.all([downloads.get({ urls: ['song'], size: 300 }), downloads.get('picture')])
    await settled()
    expect(downloads.progress).toEqual({ loaded: 0, total: 400 })
    picture.send(100)
    picture.end()
    song.send(120)
    await settled()
    // The finished one still counts: the line does not go back.
    expect(downloads.progress).toEqual({ loaded: 220, total: 400 })
    song.send(180)
    song.end()
    expect((await both).map((file) => file.length)).toEqual([300, 100])
    expect(downloads.progress).toBeNull()
  })

  it('does not take the length of an answer that was packed for the way', async () => {
    const packed = slow({ 'content-length': '10', 'content-encoding': 'gzip' })
    const downloads = new Downloads(serve({ packed: packed.response }))
    const file = downloads.get('packed')
    packed.send(50)
    await settled()
    expect(downloads.progress).toEqual({ loaded: 50, total: 50 })
    packed.end()
    await file
  })

  it('goes on to the next address after a failure or another file, counting anew', async () => {
    const good = slow()
    const downloads = new Downloads(serve({ down: new TypeError('no line'), short: new Response(bytes(3)), long: new Response(bytes(9)), tiny: new Response(bytes(2)), good: good.response }))
    const file = downloads.get({ urls: ['down', 'gone', 'short', 'long', 'good'], size: 5 })
    await settled()
    good.send(2)
    await settled()
    expect(downloads.progress).toEqual({ loaded: 2, total: 5 })
    good.send(3)
    good.end()
    expect(await file).toEqual(bytes(5))
    await expect(downloads.get({ urls: ['gone', 'tiny'], size: 5 })).rejects.toThrow('tiny: 2 bytes, not 5')
  })

  it('gives up an address that sends nothing for a while, not one that is slow', async () => {
    vi.useFakeTimers()
    const [still, slower] = [slow(), slow()]
    const downloads = new Downloads(serve({ still: still.response, slower: slower.response }))
    const file = downloads.get({ urls: ['still', 'slower'] })
    await vi.advanceTimersByTimeAsync(30_001)
    for (let i = 0; i < 4; i++) {
      slower.send(1)
      await vi.advanceTimersByTimeAsync(20_000)
    }
    slower.end()
    await vi.advanceTimersByTimeAsync(1)
    expect(await file).toHaveLength(4)
  })

  it('stops when told to, without trying another address', async () => {
    const asked: string[] = []
    const give = serve({ first: slow().response, second: new Response(bytes(1)) })
    const downloads = new Downloads((url, init) => (asked.push(url), give(url, init)))
    const stop = new AbortController()
    const file = downloads.get({ urls: ['first', 'second'] }, { signal: stop.signal })
    await settled()
    stop.abort()
    await expect(file).rejects.toThrow('abort')
    expect(asked).toEqual(['first'])
    expect(downloads.progress).toBeNull()
  })
  it('fetches nothing any more once stopped', async () => {
    const downloads = new Downloads(serve({ song: slow().response, later: new Response(bytes(1)) }))
    const file = downloads.get('song')
    await settled()
    downloads.stop()
    await expect(file).rejects.toThrow('abort')
    await expect(downloads.get('later')).rejects.toThrow('abort')
  })
})
