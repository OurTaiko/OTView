// The face of the person who plays, as far as their model has one that moves: eyes that watch
// their own lane on the cabinet's screen, and lids that blink. It is worked out of the time alone, so
// that a jump, a pause and an exported video all show the same.

import { MathUtils, Quaternion, Vector3, type Bone, type Mesh, type Object3D } from 'three'
import type { Seat } from '../engine/seat'
import { onLane } from './cabinet'

/** Along the lane the eyes go from by the judge to the notes still to come, in the lane's own 1920. */
export const SPOTS = { from: 660, to: 1160 }
/** They jump rather than glide: how long a jump takes, how often there is one, and how much sooner or later than that. */
const JUMP = 0.065
const BETWEEN_JUMPS = 0.6
const UNEVEN = 0.35
/** How far they turn in the head at most. */
const YAW = 0.4
const PITCH = 0.25

/** How long a blink takes, when the first is, and how far apart they are. */
const BLINK = 0.18
const FIRST_BLINK = 1.7
const BETWEEN_BLINKS = { least: 2.9, more: 2.8 }

/** A number from 0 to 1, always the same for the same count. */
function noise(count: number): number {
  const x = Math.sin((count + 1) * 12.9898) * 43758.5453
  return x - Math.floor(x)
}

/** How far the lids are shut at a time, 0 to 1: quickly shut, slower to open. Two people do not blink as one. */
export function blinkAt(time: number, seat: Seat = 1): number {
  let at = FIRST_BLINK + (seat - 1) * 1.3
  for (let n = 0; at <= time; n++) {
    const through = (time - at) / BLINK
    if (through < 1) return through < 0.28 ? through / 0.28 : through < 0.45 ? 1 : (1 - through) / 0.55
    at += BETWEEN_BLINKS.least + noise(n + (seat - 1) * 1000) * BETWEEN_BLINKS.more
  }
  return 0
}

/** What a player keeps their eyes on: their own lane, the upper for 1P and the lower for 2P. This is how far along it they look at a time. */
export function spotAt(time: number, seat: Seat): number {
  const spot = (n: number) => SPOTS.from + noise(n * 2 + seat * 1000) * (SPOTS.to - SPOTS.from)
  const begins = (n: number) => (n + noise(n * 2 + 1 + seat * 1000) * UNEVEN) * BETWEEN_JUMPS
  let n = Math.floor(time / BETWEEN_JUMPS)
  if (time < begins(n)) n--
  const u = Math.min(1, (time - begins(n)) / JUMP)
  return spot(n - 1) + (spot(n) - spot(n - 1)) * u * u * (3 - 2 * u)
}

/** The turn from straight ahead (-z) towards `to`: `yaw` to the left, `pitch` up. */
export function turnTo(to: Vector3): { yaw: number; pitch: number } {
  return { yaw: Math.atan2(-to.x, -to.z), pitch: Math.atan2(to.y, Math.hypot(to.x, to.z)) }
}

/** What moves the lids of a mesh: the morph target of this name. */
const LIDS = 'blink'

export class Face {
  private readonly lids: { mesh: Mesh; target: number }[]

  /** `eyes`: the bones of a model that has them, unturned at rest; `seat`: whose lane they watch. */
  constructor(private readonly eyes: readonly Bone[], meshes: readonly Mesh[], private readonly seat: Seat = 1) {
    this.lids = meshes.flatMap((mesh) => {
      const target = mesh.morphTargetDictionary?.[LIDS]
      return target === undefined ? [] : [{ mesh, target }]
    })
  }

  /** With the head where it is at that time, its matrices up to date. */
  pose(time: number): void {
    if (this.eyes.length) {
      // Both eyes the same way, from between them.
      between.set(0, 0, 0)
      for (const eye of this.eyes) between.addScaledVector(at.setFromMatrixPosition(eye.matrixWorld), 1 / this.eyes.length)
      const head = this.eyes[0].parent as Object3D
      const { yaw, pitch } = turnTo(onLane(this.seat, spotAt(time, this.seat), at).sub(between).applyQuaternion(head.getWorldQuaternion(turned).invert()))
      for (const eye of this.eyes) eye.rotation.set(MathUtils.clamp(pitch, -PITCH, PITCH), MathUtils.clamp(yaw, -YAW, YAW), 0)
    }
    if (!this.lids.length) return
    const shut = blinkAt(time, this.seat)
    for (const { mesh, target } of this.lids) if (mesh.morphTargetInfluences) mesh.morphTargetInfluences[target] = shut
  }
}

const at = new Vector3()
const between = new Vector3()
const turned = new Quaternion()
