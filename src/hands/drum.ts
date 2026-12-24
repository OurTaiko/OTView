// The two drums' places and their faces, and where the sticks strike them: shared by the cabinet,
// which builds them, and the people, who play them. Metres; +y up, the screen towards -z, the
// people at +z. The numbers the strokes are made with are exported for tools/cabinet/drum-data.ts too.

import { Matrix4, Vector3 } from 'three'
import type { Seat } from '../engine/seat'
import { varied, type Reach, type Stroke } from './motion'

/** How far the faces look up, and outward from each other, as the cabinet's drawings have them. */
export const TILT = (35 * Math.PI) / 180
export const SPLAY = (10 * Math.PI) / 180
/** How far the drums are beside the middle of the cabinet, and up. */
export const BESIDE = 0.385
export const HEIGHT = 1.025
/** The skin's flat part, and out to where it turns down over the rim. */
export const FACE_RADIUS = 0.212
export const RIM_RADIUS = 0.232

/** One of the drums: where it is and how it faces. Whoever plays it stands squarely before it. */
export class Drum {
  /** The turn about the upright of what faces it squarely. */
  readonly turn: number
  /** The middle of its face. */
  readonly centre: Vector3
  /** From its face's own axes to the world: right and up along the face, and out of it. */
  readonly face: Matrix4
  readonly across = new Vector3()
  readonly along = new Vector3()
  readonly out = new Vector3()

  /** `side`: of the cabinet, -1 the left and 1 the right. */
  constructor(readonly side: -1 | 1) {
    this.turn = side * SPLAY
    this.centre = new Vector3(side * BESIDE, HEIGHT, 0)
    this.face = new Matrix4().makeRotationY(this.turn).multiply(new Matrix4().makeRotationX(-TILT)).setPosition(this.centre)
    this.face.extractBasis(this.across, this.along, this.out)
  }

  /** A place before it, by its own right, up from the floor and out from under its face. */
  before(right: number, up: number, away: number): Vector3 {
    return new Vector3(right, 0, away).applyAxisAngle(new Vector3(0, 1, 0), this.turn).add(new Vector3(this.centre.x, up, this.centre.z))
  }
}

/** Each seat's drum. */
export const drums: Readonly<Record<Seat, Drum>> = { 1: new Drum(-1), 2: new Drum(1) }

/** From the stick's tip to the middle of the hand, and to its other end. */
export const GRIP = 0.262
export const STICK_LENGTH = 0.385
export const STICK_RADIUS = 0.0105
/** The stick to the face as it strikes. */
export const STRIKE = (26 * Math.PI) / 180
/** How much further a full stroke turns the stick up, and how far the hand rises with the forearm. */
export const SWING = (41 * Math.PI) / 180
export const RISE = 0.12
/** What of that is out from the face, and what straight up. */
export const RISING = { out: 0.7, up: 0.6 }
/** How far a full stroke turns the stick outward: the forearm rolls as the hand goes up. */
export const OPEN = 0.3

/** Pairs are of a stream's strokes and of one the whole arm makes. */
type Between = readonly [stream: number, alone: number]
/** Where a don lands on the skin: out from the middle, up from it and off it; how far strokes stray from there, aside and up. */
export const DON = { aside: [0.1, 0.078] as Between, up: [0.085, 0.062] as Between, off: STICK_RADIUS * 0.8, stray: [0.012, 0.014] } as const
/** Where a ka lands on the rim: degrees from its top, and how many strokes stray. */
export const KA = { degrees: [56, 46] as Between, off: 0.002, stray: 5 } as const
/** How much of that a stream's strokes stray. */
export const STRAY = [0.3, 1] as const
/** How far the stick points in from straight up the face. */
export const INWARD = { don: [0.16, 0.12] as Between, ka: [-0.08, -0.12] as Between } as const

type Landing = Pick<Stroke, 'rim' | 'n' | 'arm'>

const mix = (a: number, b: number, t: number) => a + (b - a) * t

/**
 * Where a stroke lands, in the face's own axes: the upper half, left and right; the rim's upper
 * corners. In a stream (less `arm`) the two are nearer each other and hit after hit is at one spot.
 */
export function landing(stroke: Landing | null, hand: number, into = new Vector3()): Vector3 {
  const side = hand ? 1 : -1
  const arm = stroke?.arm ?? 1
  const loose = mix(...STRAY, arm)
  const [a, b] = stroke ? [varied(stroke, hand, 0) * loose, varied(stroke, hand, 1) * loose] : [0, 0]
  if (!stroke?.rim) return into.set(side * (mix(...DON.aside, arm) + a * DON.stray[0]), mix(...DON.up, arm) + b * DON.stray[1], DON.off)
  const angle = ((mix(...KA.degrees, arm) + a * KA.stray) * Math.PI) / 180
  return into.set(side * Math.sin(angle) * RIM_RADIUS, Math.cos(angle) * RIM_RADIUS, KA.off)
}

/**
 * How far the stick points in from straight up the face, as a player's own camera shows it: the two
 * lie almost side by side on the skin, and point a little outward to reach the rim.
 */
function inward(stroke: Landing | null): number {
  const arm = stroke?.arm ?? 1
  return mix(...(stroke?.rim ? INWARD.ka : INWARD.don), arm)
}

export type StickPose = { tip: Vector3; grip: Vector3; /** From the hand to the tip. */ direction: Vector3 }
export const stickPose = (): StickPose => ({ tip: new Vector3(), grip: new Vector3(), direction: new Vector3() })

const from = new Vector3()
const to = new Vector3()
const axis = new Vector3()

/** The stick in the world for a hand's reach over a drum. */
export function holdStick(reach: Reach, hand: number, { face, across, along, out }: Drum, pose: StickPose): StickPose {
  const side = hand ? 1 : -1
  landing(reach.from ?? reach.to, hand, from)
  landing(reach.to ?? reach.from, hand, to)
  pose.tip.lerpVectors(from, to, reach.across).applyMatrix4(face)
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
  pose.grip.addScaledVector(out, reach.lift * RISE * RISING.out)
  pose.grip.y += reach.lift * RISE * RISING.up
  axis.crossVectors(pose.direction, out).normalize()
  pose.direction.applyAxisAngle(axis, reach.lift * SWING)
  pose.direction.applyAxisAngle(out, -side * reach.lift * OPEN)
  pose.tip.copy(pose.grip).addScaledVector(pose.direction, GRIP)
  return pose
}
