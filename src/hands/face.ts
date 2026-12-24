// The face of the person who plays, as far as their model has one that moves: eyes that look to
// where the hands are busiest next, and lids that blink. Like the arms it is worked out of the play
// and the time alone, so that a jump, a pause and an exported video all show the same.

import type { Bone, Mesh } from 'three'
import { lastBefore, type Strokes } from './motion'

/** The eyes are led by the strokes so far ahead, the nearer the more. */
const AHEAD = 0.9
/** How far they turn at most: to a side, and up from the drum as it gets busy. */
const YAW = 0.32
const PITCH = 0.08
/** Whoever favours a hand all along does not look to its side all along: what counts is more than was usual so long before and after. */
const USUAL = 2
/** The eyes jump rather than glide: how long a jump takes, how far off they have to be for one, and how long they then rest. */
const JUMP = 0.065
const OFF = { yaw: 0.06, pitch: 0.025 }
const REST = { least: 0.22, more: 0.3 }
/** How often it is asked where they would look. */
const STEP = 1 / 60

/** How long a blink takes, when the first is, and how far apart they are. */
const BLINK = 0.18
const FIRST_BLINK = 1.7
const BETWEEN_BLINKS = { least: 2.9, more: 2.8 }

/** A number from 0 to 1, always the same for the same count. */
function noise(count: number): number {
  const x = Math.sin((count + 1) * 12.9898) * 43758.5453
  return x - Math.floor(x)
}

/** How far the lids are shut at a time, 0 to 1: quickly shut, slower to open. `who`: two people do not blink as one. */
export function blinkAt(time: number, who = 0): number {
  let at = FIRST_BLINK + who * 1.3
  for (let n = 0; at <= time; n++) {
    const through = (time - at) / BLINK
    if (through < 1) return through < 0.28 ? through / 0.28 : through < 0.45 ? 1 : (1 - through) / 0.55
    at += BETWEEN_BLINKS.least + noise(n + who * 1000) * BETWEEN_BLINKS.more
  }
  return 0
}

/** Turns from straight ahead: `yaw` to the person's own left, `pitch` up. */
export type Look = { yaw: number; pitch: number }

/** Where the strokes to come draw the eyes, before anything is made of how eyes move. */
function drawnTo(strokes: Strokes, time: number): Look {
  const [left, right] = strokes.map((hand) => {
    let sum = 0
    for (let i = lastBefore(hand, time) + 1; i < hand.length && hand[i].time <= time + AHEAD; i++) sum += (1 - (hand[i].time - time) / AHEAD) ** 2
    return sum
  })
  const all = left + right
  if (!all) return { yaw: 0, pitch: 0 }
  const busy = Math.min(1, Math.max(0, (all - 0.5) / 2.2))
  return { yaw: ((left - right) / all) * YAW * busy, pitch: PITCH * busy }
}

/** The jumps the eyes make over a play, each from where the one before left them. */
export class Gaze {
  private readonly jumps: (Look & { time: number })[] = []

  constructor(strokes: Strokes) {
    const times = strokes.flatMap((hand) => (hand.length ? [hand[0].time, hand[hand.length - 1].time] : []))
    if (!times.length) return
    const start = Math.min(...times) - AHEAD
    const looks = Array.from({ length: Math.ceil((Math.max(...times) + 1 - start) / STEP) }, (_, i) => drawnTo(strokes, start + i * STEP))
    /** The sum of the yaws before each. */
    const sums = [0]
    for (const { yaw } of looks) sums.push(sums[sums.length - 1] + yaw)
    const span = Math.round(USUAL / STEP)
    let at: Look = { yaw: 0, pitch: 0 }
    let rested = start
    looks.forEach((look, i) => {
      const time = start + i * STEP
      if (time < rested) return
      const [from, to] = [Math.max(0, i - span), Math.min(looks.length, i + span + 1)]
      const wanted = { yaw: look.yaw - (sums[to] - sums[from]) / (2 * span + 1), pitch: look.pitch }
      if (Math.abs(wanted.yaw - at.yaw) < OFF.yaw && Math.abs(wanted.pitch - at.pitch) < OFF.pitch) return
      at = wanted
      this.jumps.push({ time, ...at })
      rested = time + JUMP + REST.least + noise(this.jumps.length) * REST.more
    })
    // Straight ahead again once all is played.
    if (this.jumps.length) this.jumps.push({ time: Math.max(rested, start + looks.length * STEP), yaw: 0, pitch: 0 })
  }

  at(time: number): Look {
    const last = lastBefore(this.jumps, time)
    if (last < 0) return { yaw: 0, pitch: 0 }
    const { yaw, pitch, time: since } = this.jumps[last]
    const from = this.jumps[last - 1] ?? { yaw: 0, pitch: 0 }
    const u = Math.min(1, (time - since) / JUMP)
    const ease = u * u * (3 - 2 * u)
    return { yaw: from.yaw + (yaw - from.yaw) * ease, pitch: from.pitch + (pitch - from.pitch) * ease }
  }
}

/** What moves the lids of a mesh: the morph target of this name. */
const LIDS = 'blink'

export class Face {
  private readonly lids: { mesh: Mesh; target: number }[]
  private gaze: { of: Strokes; path: Gaze } | null = null

  /** `eyes`: the bones of a model that has them, unturned at rest; `who`: which of two people it is. */
  constructor(private readonly eyes: readonly Bone[], meshes: readonly Mesh[], private readonly who = 0) {
    this.lids = meshes.flatMap((mesh) => {
      const target = mesh.morphTargetDictionary?.[LIDS]
      return target === undefined ? [] : [{ mesh, target }]
    })
  }

  pose(strokes: Strokes, time: number): void {
    if (this.eyes.length) {
      if (this.gaze?.of !== strokes) this.gaze = { of: strokes, path: new Gaze(strokes) }
      const { yaw, pitch } = this.gaze.path.at(time)
      for (const eye of this.eyes) eye.rotation.set(pitch, yaw, 0)
    }
    if (!this.lids.length) return
    const shut = blinkAt(time, this.who)
    for (const { mesh, target } of this.lids) if (mesh.morphTargetInfluences) mesh.morphTargetInfluences[target] = shut
  }
}
