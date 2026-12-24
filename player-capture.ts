// A page for recording the player's picture frame by frame (tools, not the package): the whole
// player with the virtual hands filling the picture and the lane on the cabinet's screen, one
// frame at a time, so a video of a recorded play can be encoded outside. Open it with
// ?chart=&replay=&audio=&course=&view= and let capture-video.mjs pull frames through
// window.__draw.
//
// The hands are the player's own here (its `hands` option), so the cabinet's screen gets the
// lane's picture by itself: that is the player's doing, not this page's.
import type { HandsView } from './src/engine/hands'

const report = (message: string) => {
  document.body.innerHTML += `<pre style="color:red">${message}</pre>`
}
try {
  const asked = new URLSearchParams(location.search)
  const view = (asked.get('view') ?? 'shoulder') as HandsView
  const { Player } = await import('./src/index')
  const { createHands } = await import('./src/hands/index')
  const { gameFonts } = await import('./src/page/fonts')
  const host = document.getElementById('host') as HTMLElement
  // The page's dev server serves the skin, hands, stage and fonts under /assets/; the stage itself
  // comes from the distribution root (the published .otanim files), not from the checkout.
  const assets = new URL('./assets/', location.href).href
  const player = await Player.create(host, {
    assets,
    distributionRoot: 'https://distrib.ourtaiko.org/',
    leadDancers: asked.get('lead') === '1' || asked.get('lead') === 'true',
    fonts: gameFonts(assets),
    hands: async (download, person) => createHands({ assets, download, person }),
  })
  const person = asked.get('person')
  if (person) player.setPerson({ urls: [new URL(person, location.href).href] })
  const [text, replay] = await Promise.all([
    fetch(asked.get('chart') as string).then((response) => response.text()),
    fetch(asked.get('replay') as string).then((response) => response.text()),
  ])
  const scene = asked.get('preset') ?? asked.get('scene')
  await player.open({ text, course: asked.get('course') ?? 'Oni', replay, ...(scene ? { scene } : {}) })
  const audio = asked.get('audio')
  if (audio) await player.setMusic(await (await fetch(audio)).arrayBuffer())
  player.setHands('full', view)
  // The stage (the published .otanim set) and the hands (a 30 MB 3D model) arrive after the chart:
  // wait for what the player itself waits for before a video frame is drawn.
  await (player as unknown as { readyForVideo(): Promise<void> }).readyForVideo()
  const record = JSON.parse(replay) as { inputs?: [number, number][]; visual_offset_ms?: number }
  const last = record.inputs?.at(-1)?.[0] ?? 0
  ;(globalThis as unknown as { __duration: number }).__duration = (last + (record.visual_offset_ms ?? 0)) / 1000 + 2.5
  const canvas = host.querySelector('canvas.otp-canvas') as HTMLCanvasElement
  const draw = async (frame: number, fps: number) => {
    player.seek(frame / fps)
    player.redraw()
    // The player's own frame callback was registered before ours, so by the time this one runs
    // the canvas holds the frame seeked to, and reading it here still sees the drawing buffer.
    await new Promise((done) => requestAnimationFrame(done))
    return canvas.toDataURL('image/jpeg', 0.88)
  }
  ;(globalThis as unknown as { __draw: typeof draw }).__draw = draw
  // The player's own exporter: incremental advance, WebCodecs and the offline audio mix, instead
  // of seeking once per frame and writing JPEGs to disk. The result is streamed out in chunks so a
  // whole-MP4 base64 string never has to cross the DevTools connection at once.
  const exportVideo = async (options: { width?: number; height?: number; fps?: number } = {}) => {
    const progress = (globalThis as unknown as { __exportProgress?: (value: number) => void }).__exportProgress
    const video = await (player as unknown as {
      exportVideo(options: {
        width?: number
        height?: number
        fps?: number
        onProgress?: (value: number) => void
      }): Promise<{ blob: Blob; type: string; extension: string; duration: number }>
    }).exportVideo({
      width: options.width ?? 1280,
      height: options.height ?? 720,
      fps: options.fps ?? 30,
      onProgress: progress,
    })
    const bytes = new Uint8Array(await video.blob.arrayBuffer())
    const save = (globalThis as unknown as {
      __saveChunk?: (base64: string, first: boolean) => Promise<void>
    }).__saveChunk
    if (save) {
      const chunkSize = 512 * 1024
      for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        const slice = bytes.subarray(offset, offset + chunkSize)
        let binary = ''
        for (let i = 0; i < slice.length; i += 0x8000) {
          binary += String.fromCharCode(...slice.subarray(i, i + 0x8000))
        }
        await save(btoa(binary), offset === 0)
      }
    } else {
      const link = document.createElement('a')
      link.href = URL.createObjectURL(video.blob)
      link.download = `hands-replay${video.extension}`
      link.click()
    }
    return { type: video.type, extension: video.extension, duration: video.duration, size: bytes.length }
  }
  ;(globalThis as unknown as { __exportVideo: typeof exportVideo }).__exportVideo = exportVideo
  for (const note of document.querySelectorAll('pre')) note.remove()
  document.title = 'ready'
} catch (error) {
  report(`failed: ${(error as Error)?.stack ?? error}`)
  document.title = 'failed'
}
