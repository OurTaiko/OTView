// A page for taking pictures of the virtual hands (tools, not the package): loads the person and
// the cabinet, plays a stream of hits, and draws one frame of a view. Open with ?view=&t= and
// screenshot it; headless browsers draw the WebGL canvas because createHands keeps its buffer.
// `assets` is the folder hands/ lives under, as createHands wants it (it appends hands/ itself).
const report = (message: string) => {
  document.body.innerHTML += `<pre style="color:red">${message}</pre>`
}
try {
  const asked = new URLSearchParams(location.search)
  const view = (asked.get('view') ?? 'player') as 'player' | 'shoulder' | 'side' | 'cabinet'
  const time = Number(asked.get('t') ?? 2.4)
  const { createHands } = await import('./src/hands/index')
  // Sixteenths at a brisk tempo, so the frame lands mid-stroke.
  const presses = Array.from({ length: 60 }, (_, i) => ({ time: 1 + i * 0.11, key: i % 4 }))
  const hands = await createHands({ assets: '/' })
  document.body.append(hands.canvas)
  hands.resize(1280, 720)
  hands.play(presses)
  hands.setView(view, false)
  hands.draw(time, null)
  for (const note of document.querySelectorAll('pre')) note.remove()
  document.title = 'ready'
} catch (error) {
  report(`failed: ${(error as Error)?.stack ?? error}`)
  document.title = 'failed'
}