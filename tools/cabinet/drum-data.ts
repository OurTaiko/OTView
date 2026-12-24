// drum.json: where the drums are, where their players stand, and every number the drumming is made
// with (src/hands: drum.ts, motion.ts, person.ts, grip.ts), for a program that makes the same.

import { Quaternion, Vector3, type Bone } from 'three'
import { GLOW, SCREEN, onLane } from '../../src/hands/cabinet'
import * as drum from '../../src/hands/drum'
import { SPOTS } from '../../src/hands/face'
import { AHEAD, GIVE, Grip, LEAN, PRESS, YIELD, skinOf, type Hold } from '../../src/hands/grip'
import * as motion from '../../src/hands/motion'
import { ARMS, AWAY, BODY, HEAD, OVER_HEAD, Person, STRAIGHT, modelOf } from '../../src/hands/person'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import type { Seat } from '../../src/engine/seat'
import { withoutPictures } from './glb'

export const round = (n: number) => Math.round(n * 1e6) / 1e6 || 0
export const vector = ({ x, y, z }: Vector3) => [x, y, z].map(round)
export const rotation = ({ x, y, z, w }: Quaternion) => [x, y, z, w].map(round)

/** `player`: hands/player.glb, for how it holds the sticks. */
export async function drumData(player: Uint8Array): Promise<object> {
  const model = await modelOf(withoutPictures(player))
  model.updateMatrixWorld(true)
  const skin = skinOf(model)
  const hands = ['L', 'R'].map((side, hand) => new Grip((name) => model.getObjectByName(`${name}_${side}`) as Bone, skin, hand))
  const hold = ({ through, direction, turns }: Hold) => ({ through: vector(through), direction: vector(direction), turns: turns.map(rotation) })
  const seat = (of: Seat) => {
    const { side, turn, centre, across, along, out, face } = drum.drums[of]
    const person = new Person(clone(model), drum.drums[of])
    return {
      side,
      turn: round(turn),
      centre: vector(centre),
      across: vector(across),
      along: vector(along),
      out: vector(out),
      face: face.elements.map(round),
      stand: vector(person.view.children[0].position),
      lane: vector(onLane(of, (SPOTS.from + SPOTS.to) / 2)),
      facing: { yaw: round(person.facing.yaw), pitch: round(person.facing.pitch) },
    }
  }
  return {
    about: [
      'Written by OTView, tools/export-cabinet.mjs. Do not edit.',
      'Metres, seconds, radians (but for what is named degrees); right-handed axes as in glTF: +x right, +y up, the screen towards -z, the people at +z looking to -z. The origin is on the floor in the middle of the cabinet, as in cabinet.glb.',
      'What each number is for is said beside its namesake in src/hands: drum.ts (drum, stick, stroke), motion.ts (motion), person.ts (person), grip.ts (grip). A pair of a stream’s and a lone stroke’s is mixed by the stroke’s `arm`, 0 to 1.',
      'seats: 1 the 1P seat, the left drum; 2 the 2P seat, the right one. face is the matrix from the drum’s face to the cabinet, by columns; across, along and out are its axes: right and up along the face, and out of it. stand and turn (about +y, from facing -z) are the default person’s feet; lane is the middle of what their eyes go over on the screen, which the head turns towards; facing is what each of the three bones of the neck is turned by for that, of the default person: for another it is worked out from their eyes (person.ts, Person’s constructor).',
      'grip.default: how hands/player.glb holds its sticks, which src/hands/grip.ts finds from the skin of any model: in the axes and the place of the model at rest, the stick’s line, and the turns (x, y, z, w) of finger1-1, 1-2, 1-3, 2-1 … 5-3; `closed` as the stick strikes, `open` as it is up.',
    ],
    seats: { 1: seat(1), 2: seat(2) },
    screen: { ...SCREEN },
    drum: { tilt: drum.TILT, splay: drum.SPLAY, beside: drum.BESIDE, height: drum.HEIGHT, faceRadius: drum.FACE_RADIUS, rimRadius: drum.RIM_RADIUS, glowSeconds: GLOW },
    stick: { length: drum.STICK_LENGTH, radius: drum.STICK_RADIUS, gripToTip: drum.GRIP },
    stroke: { strike: drum.STRIKE, swing: drum.SWING, rise: drum.RISE, rising: drum.RISING, open: drum.OPEN, don: drum.DON, ka: drum.KA, stray: drum.STRAY, inward: drum.INWARD },
    motion: {
      oneStroke: motion.ONE_STROKE,
      rest: motion.REST,
      flowing: motion.FLOWING,
      down: motion.DOWN,
      raise: motion.RAISE,
      upPart: motion.UP_PART,
      stream: motion.STREAM,
      apart: motion.APART,
      together: motion.TOGETHER,
      settle: motion.SETTLE,
      leastArm: motion.LEAST_ARM,
      rolls: motion.ROLLS,
      change: motion.CHANGE,
      bounce: motion.BOUNCE,
      highestBounce: motion.HIGHEST_BOUNCE,
      rebound: motion.REBOUND,
      peak: motion.PEAK,
      over: motion.OVER,
      there: motion.THERE,
    },
    person: { away: AWAY, eyesOverHead: OVER_HEAD, headTurns: HEAD, straight: STRAIGHT, arms: ARMS, body: BODY },
    grip: {
      lean: LEAN,
      ahead: AHEAD,
      give: GIVE,
      yield: YIELD,
      press: PRESS,
      default: Object.fromEntries(['left', 'right'].map((side, hand) => [side, { palm: vector(hands[hand].palm), pinch: round(hands[hand].pinch), closed: hold(hands[hand].closed), open: hold(hands[hand].open) }])),
    },
  }
}
