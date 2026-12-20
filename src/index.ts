// The package: a chart player a page puts into an element of its own, as the page of this
// repository (main.ts) does.
//
//   import { Controls, Player, wordsFor } from 'otview'
//   import 'otview/style.css'
//
//   const controls = new Controls(host, wordsFor('ja'), { keys: 'player' })
//   const player = await Player.create(host, { assets, stageRoot, don })
//   controls.attach(player)
//   await player.open({ text, course })
//   ...
//   controls.destroy()
//   player.destroy()
//
// `host` is an element with a size; the picture is the largest 16:9 box that fits it. `assets` is
// where the skin and the fonts are fetched from: they are not in the package. Nor is the stage:
// `stageRoot` is where the published one is (the distribution root's stage/otanim/); without it
// the stage is read from under `assets` too. `don` is the page's Don (see Don): the package has
// none of its own.

import './ui/style.css'

export { Player } from './engine/player'
export type { Chart, PlayerOptions, PlayerState, Stats } from './engine/player'
export { Core } from './engine/core'
export type { ChartInfo, Frame, Result, Side, Song } from './engine/core'
export { donFrame } from './engine/don'
export type { Don } from './engine/don'
export type { Volumes } from './engine/transport'
export { Controls, clockText, readSettings } from './ui/controls'
export type { ControlsOptions, Settings } from './ui/controls'
export { wordsFor } from './ui/strings'
export type { Words } from './ui/strings'
