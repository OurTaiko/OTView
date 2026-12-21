// The drum's place and its face, and where the sticks strike it: shared by the cabinet, which
// builds it, and the person, who plays it. Metres; +y up, the screen towards -z, the person at +z.

import { Matrix4, Vector3 } from 'three'
import { varied, type Reach, type Stroke } from './motion'

/** How far the faces look up, and outward from each other, as the cabinet's drawings have them. */
export const TILT = (35 * Math.PI) / 180
const SPLAY = (10 * Math.PI) / 180
/** The seats' drums beside the middle of the cabinet. */
export const DRUM_X = 0.385
/** The skin's flat part, and out to where it turns down over the rim. */
export const FACE_RADIUS = 0.212
export const RIM_RADIUS = 0.232

/** The turn about the upright of what faces a drum squarely: the left one's (-1) or the right one's (1). */
export const turnOf = (side: number): number => side * SPLAY
/** The centre of a face. */
const centreOf = (side: number) => new Vector3(side * DRUM_X, 1.025, 0)
/** From a face's own axes (x across, y along, z out) to the world. */
export const faceOf = (side: number): Matrix4 =>
  new Matrix4().makeRotationY(turnOf(side)).multiply(new Matrix4().makeRotationX(-TILT)).setPosition(centreOf(side))

/** The face that is played, the left one: its centre, right and up along it, and out of it. */
export const centre = centreOf(-1)
export const faceMatrix = faceOf(-1)
export const across = new Vector3()
export const along = new Vector3()
export const out = new Vector3()
faceMatrix.extractBasis(across, along, out)

/** A place before the played drum, by the drum's own right, up from the floor and out from under its face. */
export const before = (right: number, up: number, away: number): Vector3 =>
  new Vector3(right, 0, away).applyAxisAngle(new Vector3(0, 1, 0), turnOf(-1)).add(new Vector3(centre.x, up, centre.z))

/** From the stick's tip to the middle of the hand, and to its other end. */
export const GRIP = 0.262
export const STICK_LENGTH = 0.385
export const STICK_RADIUS = 0.0105
/** The stick to the face as it strikes. */
const STRIKE = (26 * Math.PI) / 180
/** How much further a full stroke turns the stick up, and how far the hand rises with the forearm. */
const SWING = (41 * Math.PI) / 180
const RISE = 0.12
/** How far a full stroke turns the stick outward: the forearm rolls as the hand goes up. */
const OPEN = 0.3

type Landing = Pick<Stroke, 'rim' | 'n' | 'arm'>

const mix = (a: number, b: number, t: number) => a + (b - a) * t

/**
 * Where a stroke lands, in the face's own axes: the upper half, left and right; the rim's upper
 * corners. In a stream (less `arm`) the two are nearer each other and hit after hit is at one spot.
 */
export function landing(stroke: Landing | null, hand: number, into = new Vector3()): Vector3 {
  const side = hand ? 1 : -1
  const arm = stroke?.arm ?? 1
  const loose = mix(0.3, 1, arm)
  const [a, b] = stroke ? [varied(stroke, hand, 0) * loose, varied(stroke, hand, 1) * loose] : [0, 0]
  if (!stroke?.rim) return into.set(side * (mix(0.1, 0.078, arm) + a * 0.012), mix(0.085, 0.062, arm) + b * 0.014, STICK_RADIUS * 0.8)
  const angle = ((mix(56, 46, arm) + a * 5) * Math.PI) / 180
  return into.set(side * Math.sin(angle) * RIM_RADIUS, Math.cos(angle) * RIM_RADIUS, 0.002)
}

/**
 * How far the stick points in from straight up the face, as a player's own camera shows it: the two
 * lie almost side by side on the skin, and point a little outward to reach the rim.
 */
function inward(stroke: Landing | null): number {
  const arm = stroke?.arm ?? 1
  return stroke?.rim ? mix(-0.08, -0.12, arm) : mix(0.16, 0.12, arm)
}

export type StickPose = { tip: Vector3; grip: Vector3; /** From the hand to the tip. */ direction: Vector3 }
export const stickPose = (): StickPose => ({ tip: new Vector3(), grip: new Vector3(), direction: new Vector3() })

const from = new Vector3()
const to = new Vector3()
const axis = new Vector3()

/** The stick in the world for a hand's reach. */
export function holdStick(reach: Reach, hand: number, pose: StickPose): StickPose {
  const side = hand ? 1 : -1
  landing(reach.from ?? reach.to, hand, from)
  landing(reach.to ?? reach.from, hand, to)
  pose.tip.lerpVectors(from, to, reach.across).applyMatrix4(faceMatrix)
  // As it strikes.
  const yaw = side * mix(inward(reach.from ?? reach.to), inward(reach.to ?? reach.from), reach.across)
  const flat = Math.cos(STRIKE)
  pose.direction
    .set(0, 0, 0)
    .addScaledVector(along, flat * Math.cos(yaw))
    .addScaledVector(across, -flat * Math.sin(yaw))
    .addScaledVector(out, -Math.sin(STRIKE))
  pose.grip.copy(pose.tip).addScaledVector(pose.direction, -GRIP)
  // Raised: the hand up and off the drum, the stick turned back and outward by the wrist about the hand.
  pose.grip.addScaledVector(out, reach.lift * RISE * 0.7)
  pose.grip.y += reach.lift * RISE * 0.6
  axis.crossVectors(pose.direction, out).normalize()
  pose.direction.applyAxisAngle(axis, reach.lift * SWING)
  pose.direction.applyAxisAngle(out, -side * reach.lift * OPEN)
  pose.tip.copy(pose.grip).addScaledVector(pose.direction, GRIP)
  return pose
}
