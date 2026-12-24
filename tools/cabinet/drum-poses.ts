// drum-poses.json: one play acted out by the default person at either drum, and where their arms and
// sticks are at many times of it: what another program that moves the same person (the game's) is
// compared with. Eyes, lids, hair and cloth are not in it.

import { Vector3, type Bone, type Object3D } from 'three'
import { clone } from 'three/addons/utils/SkeletonUtils.js'
import { GRIP, STICK_LENGTH, drums } from '../../src/hands/drum'
import { reachAt, strokesOf, type Press } from '../../src/hands/motion'
import { Person, modelOf, personBones } from '../../src/hands/person'
import type { Seat } from '../../src/engine/seat'
import { rotation, round, vector } from './drum-data'
import { withoutPictures } from './glb'

const [KA_L, DON_L, DON_R, KA_R] = [0, 1, 2, 3]

/** Every kind of thing there is to strike. In the order recorded, which is not quite that of the times. */
function pressesOf(): Press[] {
  const presses: Press[] = []
  const hit = (time: number, ...keys: number[]) => presses.push(...keys.map((key) => ({ time: round(time), key })))
  const run = (from: number, gap: number, keys: readonly number[]) => keys.forEach((key, i) => hit(from + i * gap, key))
  // On their own, each surface with each hand.
  run(1, 0.8, [DON_R, DON_L, KA_R, KA_L])
  // Hand by hand at an easy pace, then quicker, then as a stream.
  run(4.6, 0.3, [DON_R, DON_L, KA_R, DON_L, DON_R, KA_L])
  run(6.6, 0.15, [DON_R, DON_L, DON_R, KA_L, KA_R, DON_L, KA_R, DON_L])
  run(8, 0.0833, [DON_R, DON_L, DON_R, DON_L, KA_R, KA_L, DON_R, DON_L, KA_R, DON_L, DON_R, KA_L])
  // One hand alone, over and over.
  run(9.4, 0.18, [DON_R, DON_R, KA_R, DON_R])
  // Big notes: both hands, at once and not quite.
  hit(10.6, DON_L, DON_R)
  hit(11.2, KA_L, KA_R)
  hit(11.8, DON_R)
  hit(11.812, DON_L)
  // Rolls: two hits of one swing, bounced, and from the rim to the face and back.
  for (const [i, [a, b]] of [[DON_R, DON_R], [DON_L, DON_L], [DON_R, DON_R], [KA_L, DON_L], [KA_R, DON_R], [DON_L, KA_L]].entries()) {
    hit(12.6 + i * 0.12, a)
    hit(12.6 + i * 0.12 + (a === b ? 0.04 : 0.05), b)
  }
  // Both surfaces of a side at once are one stroke.
  hit(13.9, DON_R)
  hit(13.904, KA_R)
  // A long wait, and the clock set back a little.
  run(17.2, 0.4, [DON_L, DON_R])
  hit(18, KA_R)
  hit(17.985, DON_L)
  hit(18.3, DON_R)
  // As quick as a drum roll is played.
  run(18.8, 0.05, [DON_R, DON_L, DON_R, DON_L, DON_R, DON_L, DON_R, DON_L, DON_R, DON_L, DON_R, DON_L])
  hit(19.8, KA_L, KA_R)
  return presses
}

/** At, right before and right after hits, and evenly over the rest. */
function timesOf(presses: readonly Press[]): number[] {
  const times = new Set<number>()
  for (let i = 0; i <= 141; i++) times.add(round(i * 0.15))
  for (const [i, { time }] of presses.entries()) {
    times.add(time)
    times.add(round(time + (i % 2 ? 0.021 : -0.017)))
  }
  return [...times].sort((a, b) => a - b)
}


const ARM = ['upperarm01', 'upperarm02', 'lowerarm01', 'lowerarm02', 'wrist']

/** `player`: hands/player.glb. */
export async function drumPoses(player: Uint8Array): Promise<object> {
  const model = await modelOf(withoutPictures(player))
  model.updateMatrixWorld(true)
  const bone = (of: Object3D, name: string) => of.getObjectByName(name) as Bone
  const presses = pressesOf()
  const strokes = strokesOf(presses)
  const times = timesOf(presses)
  // The hand's own bones are never turned.
  const moved = personBones.filter((name) => !name.startsWith('metacarpal'))
  const seats = ([1, 2] as Seat[]).map((seat) => {
    const person = new Person(clone(model), drums[seat])
    const [standing, ...sticks] = person.view.children
    const samples = times.map((time) => {
      person.pose(strokes, time)
      person.view.updateMatrixWorld(true)
      const hands = ['L', 'R'].map((side, hand) => {
        const at = (name: string) => vector(bone(standing, `${name}_${side}`).getWorldPosition(new Vector3()))
        const { position, quaternion } = sticks[hand]
        const direction = new Vector3(0, 1, 0).applyQuaternion(quaternion)
        const along = (n: number) => vector(position.clone().addScaledVector(direction, n))
        const { lift, across, arm, from, to } = reachAt(strokes[hand], time)
        return {
          reach: { lift: round(lift), across: round(across), arm: round(arm), from: from ? strokes[hand].indexOf(from) : -1, to: to ? strokes[hand].indexOf(to) : -1 },
          tip: along(GRIP),
          grip: vector(position),
          end: along(GRIP - STICK_LENGTH),
          shoulder: at(ARM[0]),
          elbow: at('lowerarm01'),
          wrist: at('wrist'),
        }
      })
      return { time, left: hands[0], right: hands[1], turns: moved.map((name) => rotation(bone(standing, name).quaternion)) }
    })
    return { seat, position: vector(standing.position), turn: round(standing.rotation.y), samples }
  })
  return {
    about: [
      'Written by OTView, tools/export-cabinet.mjs. Do not edit.',
      'One play acted out by hands/player.glb at the 1P and the 2P seat, to compare another program’s arms with.',
      'Seconds, metres, radians; right-handed axes as in glTF: +x right, +y up, the screen towards -z, the people at +z looking to -z. The origin is on the floor in the middle of the cabinet, as in cabinet.glb.',
      'presses: in the order recorded; key 0 left ka, 1 left don, 2 right don, 3 right ka. strokes: what each hand makes of them.',
      'seats[].position and .turn (about +y): the person’s feet. samples[].left/right: in the cabinet’s axes; tip and end are the stick’s two ends, grip its point in the middle of the hand. reach.from/to are indices into the hand’s strokes, -1 for none.',
      'samples[].turns: the rotation of each of `bones` against its parent (glTF node.rotation: x, y, z, w). At rest all are 0, 0, 0, 1. Bones not named stay at rest.',
    ],
    rest: Object.fromEntries(
      model.getObjectsByProperty('isBone', true).map(({ name, parent, position }) => [name, { parent: (parent as Bone).isBone ? parent?.name : null, position: vector(position) }]),
    ),
    presses,
    strokes: { left: strokes[0].map(strokeOf), right: strokes[1].map(strokeOf) },
    bones: moved,
    seats,
  }
}

const strokeOf = ({ time, rim, n, arm, roll }: { time: number; rim: boolean; n: number; arm: number; roll: string | null }) => ({ time, rim, n, arm: round(arm), roll })
