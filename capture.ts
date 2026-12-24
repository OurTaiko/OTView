// A page for recording the virtual hands frame by frame (tools, not the package): a play drawn
// from a recorded replay or a built-in set piece, one frame at a time, so a video of it can be
// encoded outside. Open it with ?replay=<address of a PlayRecord>&view=<view> and let
// capture-video.mjs pull frames through window.__draw.
//
// The replay is read with the game's own reader (src/play/record.ts), so what the site serves is
// what the player would play; its inputs become the strokes of the hands, and the record's visual
// offset lines them up with the chart.
const report = (message: string) => {
  document.body.innerHTML += `<pre style="color:red">${message}</pre>`
}
try {
  const asked = new URLSearchParams(location.search)
  const view = (asked.get('view') ?? 'shoulder') as 'player' | 'shoulder' | 'side' | 'cabinet'
  const replay = asked.get('replay')
  const { createHands } = await import('./src/hands/index')
  const { readRecord } = await import('./src/play/record')

  let presses: { time: number; key: number }[]
  if (replay) {
    const text = await (await fetch(replay)).text()
    ;(globalThis as unknown as { __replayText: string }).__replayText = text
    const record = readRecord(text)
    if (!record) throw new Error('the replay at that address is not a record the game accepts')
    const { visual_offset_ms: offset = 0 } = JSON.parse(text) as { visual_offset_ms?: number }
    presses = record.inputs.map(([ms, key]) => ({ time: (ms + offset) / 1000, key }))
    if (!presses.length) throw new Error('the record has no inputs')
  } else {
    // A small set piece: a rest, a don stream, two rolls, a mixed stream, and a rest.
    presses = []
    const at = (time: number, key: number) => presses.push({ time, key })
    for (let t = 1.6; t < 8; t += 0.22) at(t, Math.round((t - 1.6) / 0.22) % 2 ? 2 : 1)
    for (let k = 0; k < 4; k++) at(8.2 + k * 0.045, 1)
    for (let k = 0; k < 4; k++) at(9.0 + k * 0.045, 2)
    for (let t = 9.6; t < 13.4; t += 0.18) at(t, Math.round((t - 9.6) / 0.18) % 3 === 0 ? 3 : Math.round((t - 9.6) / 0.18) % 2 ? 2 : 1)
  }
  const hands = await createHands({ assets: '/' })
  document.body.append(hands.canvas)
  hands.resize(1280, 720)
  hands.play(presses)
  hands.setView(view, false)
  // A little past the last stroke, as the player's own tail is.
  ;(globalThis as unknown as { __duration: number }).__duration = presses.at(-1)!.time + 2.5
  const draw = (frame: number, fps: number) => {
    hands.draw(frame / fps, null)
    return hands.canvas.toDataURL('image/jpeg', 0.88)
  }
  ;(globalThis as unknown as { __draw: typeof draw }).__draw = draw
  for (const note of document.querySelectorAll('pre')) note.remove()
  document.title = 'ready'
} catch (error) {
  report(`failed: ${(error as Error)?.stack ?? error}`)
  document.title = 'failed'
}