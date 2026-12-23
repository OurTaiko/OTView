// The package: a chart player a page puts into an element of its own, as the page of this
// repository (main.ts) does.
//
//   import { Controls, Player, wordsFor } from 'otview'
//   import 'otview/style.css'
//
//   const controls = new Controls(host, wordsFor('ja'), { keys: 'player' })
//   const player = await Player.create(host, { assets, distributionRoot, fonts, don })
//   controls.attach(player)
//   await player.open({ text, course, files })
//   ...
//   controls.destroy()
//   player.destroy()
//
// `host` is an element with a size; the picture is the largest 16:9 box that fits it. `assets` is
// where the skin is fetched from: the package's `skin` folder, which the page serves as
// `${assets}skin/`. The stage is not in the package: `distributionRoot` points to the distribution root;
// without it the stage is read from under `assets` too.
// `files` says where the chart's own files are (its song, movie, picture, lyrics): the player
// fetches everything itself, at once, and its controls show how far that has come.
// Nor are fonts: `fonts` names the page's own (see Fonts). `don` is the page's Don (see Don) and
// `nameplate` its nameplate (see Nameplate), each drawn by the page into a canvas the player
// shows in its picture: the package has neither of its own. `hands` makes a recorded play's virtual
// hands, which the package does have, as an entry of its own (`otview/hands`, with three.js). `player.exportVideo()` makes a video
// file of the play, picture and sound, frame by frame (where the browser has WebCodecs).
// An editor also has `replace`, `showPlay` (a play it judges itself), `setLyrics`, `setBackdrop` and
// `setHitSounds`: see the README.

import './ui/style.css'

export { Player, handsViews, lyricExtensions, nameplateFrame, nameplateFrames } from './engine/player'
export type {
  CameraMove,
  Chart,
  ChartBackdrop,
  ChartFiles,
  Download,
  Framing,
  HandPress,
  Hands,
  HandsMode,
  HandsView,
  HitSounds,
  LyricsFile,
  Movie,
  Nameplate,
  NameplateFrame,
  People,
  PlayerOptions,
  PlayerState,
  Progress,
  RemoteFile,
  Stats,
  Video,
  VideoOptions,
} from './engine/player'
export type { Fonts } from './engine/lettering'
export { Core } from './engine/core'
export type { Ball, ChartInfo, Frame, OutsidePlay, Press, Result, Second, Side, Song } from './engine/core'
export type { Seat } from './engine/seat'
export { decodeOgg, isOgg } from './engine/decode'
export { donFrame } from './engine/don'
export type { Don } from './engine/don'
export type { Volumes } from './engine/transport'
export { Controls, clockText, readSettings } from './ui/controls'
export type { ControlsOptions, Settings } from './ui/controls'
export { wordsFor } from './ui/strings'
export type { Words } from './ui/strings'
