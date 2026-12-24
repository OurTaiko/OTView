// The page tools/export-cabinet.mjs opens in a browser: makes the models and hands them back.

import { lowPersonOf } from './low-person'
import { modelsOf } from './model'
import { shotsOf } from './shots'

const send = async (path: string, body: BodyInit) => {
  const answer = await fetch(`/made/${path}`, { method: 'POST', body })
  if (!answer.ok) throw new Error(`${path} could not be handed back.`)
}

const mark = async (name: string) => createImageBitmap(await (await fetch(`/hands/${name}`)).blob())

try {
  const marks = { play: await mark('play.png'), net: await mark('net.png') }
  const { files, said } = await modelsOf(marks)
  for (const { name, data } of files) await send(name, data)
  const person = await lowPersonOf(new Uint8Array(await (await fetch('/hands/player.glb')).arrayBuffer()))
  await send('player_low.glb', person.data)
  said.push(person.said)
  if (new URLSearchParams(location.search).has('shots')) for await (const { name, data } of shotsOf(marks)) await send(`shots/${name}`, data)
  document.body.append(said.join('\n'))
  await send('done', JSON.stringify({ said }))
} catch (error) {
  await send('done', JSON.stringify({ error: error instanceof Error ? error.stack : String(error) }))
}
