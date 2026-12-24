// How a hand holds its stick. The stick crosses the palm from the forefinger's middle to the heel
// of the hand; thumb and forefinger pinch it, which is what it turns about, and the other three
// fingers lie around it. As the stick is raised those three give and it swings out of the palm, so
// the wrist has less to turn. Both holds are found once, from the model's own skin: the fingers
// are bent until their flesh, not their bones, lies on the wood.

import { type Bone, Matrix4, type Object3D, Quaternion, SkinnedMesh, Vector3 } from 'three'
import { STICK_RADIUS } from './drum'

/** The stick in the palm, from straight across it (towards the thumb) to along the hand. */
export const LEAN = 0.66
/** Where it crosses the middle of the knuckles, further along the hand. */
export const AHEAD = 0.002
/** How far the stick swings out of the palm when the fingers give. */
export const GIVE = 0.2
/** The most a finger's joint turns for that. */
export const YIELD = 0.5
/** Flesh gives a little under the wood. */
export const PRESS = 0.0018

type Line = { through: Vector3; direction: Vector3 }
/** A stick in the hand at rest, and the turns of the fingers' joints that hold it. */
export type Hold = Line & { turns: Quaternion[] }

/** One finger's three joints, their skin (where it is at rest) and the end of the last. */
type Finger = { bones: Bone[]; points: Vector3[]; skin: Vector3[][] }

/** The skin of a model at rest, by the bone that moves it most. */
export function skinOf(model: Object3D): Map<string, Vector3[]> {
  const skin = new Map<string, Vector3[]>()
  model.traverse((part) => {
    if (!(part instanceof SkinnedMesh)) return
    const { skinIndex, skinWeight, position } = part.geometry.attributes
    for (let i = 0; i < position.count; i++) {
      let most = 0
      for (let k = 1; k < 4; k++) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, most)) most = k
      const { name } = part.skeleton.bones[skinIndex.getComponent(i, most)]
      const point = part.getVertexPosition(i, new Vector3()).applyMatrix4(part.matrixWorld)
      const points = skin.get(name)
      if (points) points.push(point)
      else skin.set(name, [point])
    }
  })
  return skin
}

/** From the nearest of some points to the stick's surface; less than 0 is inside it. */
function clearance(points: readonly Vector3[], { through, direction }: Line): number {
  let least = Infinity
  for (const p of points) {
    const x = p.x - through.x
    const y = p.y - through.y
    const z = p.z - through.z
    const on = x * direction.x + y * direction.y + z * direction.z
    least = Math.min(least, x * x + y * y + z * z - on * on)
  }
  return Math.sqrt(least) - STICK_RADIUS
}

/** What being off the wood costs, and, much dearer, being in it. */
const misses = (gap: number) => (gap > -PRESS ? (gap + PRESS) ** 2 : 8 * (gap + PRESS) ** 2)

/** The least of a cost over three angles: every so many degrees first, then closer around the best. */
function search(ranges: readonly [number, number][], cost: (angles: readonly number[]) => number): number[] {
  let best = ranges.map(([low, high]) => (low + high) / 2)
  let least = Infinity
  let reach = ranges.map(([low, high]) => (high - low) / 2)
  for (const steps of [6, 3, 3, 3]) {
    const around = best
    const visit = (angles: number[]) => {
      const i = angles.length
      if (i === ranges.length) {
        const c = cost(angles)
        if (c < least) {
          least = c
          best = angles
        }
        return
      }
      for (let k = -steps; k <= steps; k++) {
        const angle = around[i] + (reach[i] * k) / steps
        if (angle >= ranges[i][0] - 1e-9 && angle <= ranges[i][1] + 1e-9) visit([...angles, angle])
      }
    }
    visit([])
    reach = reach.map((r) => r / steps)
  }
  return best
}

const about = new Matrix4()
const turned = new Quaternion()

/** Some skin turned with its joint, which has moved. */
function moved(skin: readonly Vector3[], joint: Vector3, turn: Quaternion, to: Vector3): Vector3[] {
  about.makeRotationFromQuaternion(turn).setPosition(to)
  return skin.map((p) => p.clone().sub(joint).applyMatrix4(about))
}

const middle = (a: Vector3, b: Vector3) => a.clone().add(b).multiplyScalar(0.5)

/** The side of the stick that looks back to the wrist, along the palm. */
function backOf(stick: Line, palm: Vector3, wrist: Vector3): Vector3 {
  const back = wrist.clone().sub(stick.through)
  return back.addScaledVector(stick.direction, -back.dot(stick.direction)).addScaledVector(palm, -back.dot(palm)).normalize()
}

/**
 * Bends a finger at its joints, about the line across them, until its flesh lies on the stick,
 * its ball on the given side (how far around it goes). One that pinches does not go around: it lies
 * along the stick and hooks its end on it. One that already holds the stick only gives a little
 * from there, and does not find another way to hold it.
 */
function closeFinger({ points, skin }: Finger, palm: Vector3, stick: Line, side: Vector3, pinches: boolean, held?: Quaternion[]): Quaternion[] {
  const axis = new Vector3().crossVectors(points[1].clone().sub(points[0]), palm).normalize()
  const bends: [number, number][] = [
    // Its root leans back a little, for the rest to bend over the stick.
    [pinches ? -0.35 : 0, 1.6],
    pinches ? [0.35, 1] : [0.1, 1.9],
    [0.05, 1.2],
  ]
  const angles = search(
    bends.map(([low, high], i) => {
      if (!held) return [low, high]
      const now = 2 * Math.atan2(new Vector3().copy(held[i]).dot(axis), held[i].w)
      return [Math.max(low, now - YIELD), Math.min(high, now + YIELD)]
    }),
    ([a, b, c]) => {
      let cost = 0
      let angle = 0
      const joint = points[0].clone()
      const last = new Vector3()
      for (const [i, bend] of [a, b, c].entries()) {
        angle += bend
        turned.setFromAxisAngle(axis, angle)
        const flesh = moved(skin[i], points[i], turned, joint)
        // The first joint only has to stay clear; the other two hold.
        cost += misses(clearance(flesh, stick)) * (i ? 1 : 0.15)
        last.copy(joint)
        joint.add(points[i + 1].clone().sub(points[i]).applyQuaternion(turned))
      }
      const ball = middle(last, joint).sub(stick.through)
      ball.addScaledVector(stick.direction, -ball.dot(stick.direction)).normalize()
      cost += (pinches ? 3e-5 : 7e-5) * (1 - ball.dot(side))
      // The end does not go into the palm, and a finger's last joint follows its middle one.
      const above = joint.clone().sub(points[0]).dot(palm)
      return cost + 4 * Math.min(above - 0.02, 0) ** 2 + (pinches ? 0 : 1.2e-5) * (c - 0.6 * b) ** 2 + (pinches ? 0 : 2e-6) * (a - 0.7 * b) ** 2
    },
  )
  return angles.map((angle) => new Quaternion().setFromAxisAngle(axis, angle))
}

/** Lays the thumb's ball on the stick across from the forefinger, pointing up along the wood. */
function closeThumb({ points, skin }: Finger, palm: Vector3, stick: Line, pinch: number): Quaternion[] {
  const back = backOf(stick, palm, points[0])
  const goal = stick.through
    .clone()
    .addScaledVector(stick.direction, pinch)
    .addScaledVector(back.addScaledVector(palm, 0.35).normalize(), STICK_RADIUS + 0.008)
  const along = points[1].clone().sub(points[0]).normalize()
  const flex = new Vector3().crossVectors(along, goal.clone().sub(points[0])).normalize()
  const swing = new Vector3().crossVectors(flex, along).normalize()
  const base = (a: number, s: number) => new Quaternion().setFromAxisAngle(swing, s).multiply(new Quaternion().setFromAxisAngle(flex, a))
  // Its two outer joints bend one way only: the way the ball looks.
  const ends = (bend: Quaternion, b: number, c: number) => {
    const second = points[1].clone().sub(points[0]).applyQuaternion(bend).add(points[0])
    const two = bend.clone().multiply(new Quaternion().setFromAxisAngle(flex, b))
    const third = points[2].clone().sub(points[1]).applyQuaternion(two).add(second)
    const three = two.clone().multiply(new Quaternion().setFromAxisAngle(flex, c))
    const end = points[3].clone().sub(points[2]).applyQuaternion(three).add(third)
    return { second, two, third, three, end }
  }
  const [a, s, b] = search(
    [
      [-0.7, 1],
      [-0.8, 0.8],
      [0, 1],
    ],
    ([a, s, b]) => {
      const { second, two, third, three, end } = ends(base(a, s), b, b * 0.7)
      const ball = clearance(moved(skin[2], points[2], three, third), stick)
      const under = clearance(moved(skin[1], points[1], two, second), stick)
      const lying = 1 - end.clone().sub(third).normalize().dot(stick.direction)
      return middle(third, end).distanceToSquared(goal) + 3 * misses(ball) + 12 * Math.min(under, 0) ** 2 + 6e-5 * lying + 4e-6 * (a * a + s * s + b * b)
    },
  )
  return [base(a, s), new Quaternion().setFromAxisAngle(flex, b), new Quaternion().setFromAxisAngle(flex, b * 0.7)]
}

export class Grip {
  /** Out of the palm, at rest. */
  readonly palm: Vector3
  /** Held in the closed hand, and with the fingers giving. Lines through the middle of the hand. */
  readonly closed: Hold
  readonly open: Hold
  /** Along the stick from the middle of the hand to where thumb and forefinger pinch it. */
  readonly pinch: number
  private readonly bones: Bone[]

  constructor(bone: (name: string) => Bone, skin: ReadonlyMap<string, Vector3[]>, hand: number) {
    const at = (b: Object3D) => b.getWorldPosition(new Vector3())
    const flesh = (b: Bone) => skin.get(b.name) ?? []
    const [thumb, ...fingers] = [1, 2, 3, 4, 5].map((n): Finger => {
      const bones = [1, 2, 3].map((joint) => bone(`finger${n}-${joint}`))
      const points = bones.map(at)
      // Where the last bone ends: said by the model, else as far on as a fingertip is.
      const tail = bones[2].userData.tail as [number, number, number] | undefined
      points.push(points[2].clone().add(tail ? new Vector3(...tail) : points[2].clone().sub(points[1]).multiplyScalar(0.8)))
      return { bones, points, skin: bones.map(flesh) }
    })
    this.bones = [thumb, ...fingers].flatMap(({ bones }) => bones)
    const wrist = bone('wrist')
    const knuckles = fingers.map(({ points }) => points[0])
    // The hand's own axes: along it, across it towards the thumb, and out of the palm.
    const ahead = middle(knuckles[1], knuckles[2]).sub(at(wrist)).normalize()
    const across = new Vector3().subVectors(knuckles[0], knuckles[3])
    across.addScaledVector(ahead, -across.dot(ahead)).normalize()
    this.palm = new Vector3().crossVectors(ahead, across).multiplyScalar(hand ? -1 : 1).normalize()

    const direction = new Vector3().addScaledVector(across, Math.cos(LEAN)).addScaledVector(ahead, Math.sin(LEAN))
    const through = middle(knuckles[0], knuckles[1]).addScaledVector(ahead, AHEAD)
    // Down onto the palm until it touches.
    const under = [1, 2, 3, 4].flatMap((n) => flesh(bone(`metacarpal${n}`))).concat(flesh(wrist))
    const stick = { through: through.clone().addScaledVector(this.palm, 0.06), direction }
    for (let i = 0; i < 24; i++) stick.through.addScaledVector(this.palm, -Math.max(clearance(under, stick) + PRESS, 0) * 0.6)

    // The forefinger's ball is under the stick, against the thumb; the others' go on around it, as
    // far as they are closed.
    const close = (finger: Finger, line: Line, round: number, held?: Quaternion[]) => {
      const pinches = finger === fingers[0]
      const angle = pinches ? 0 : round
      const side = backOf(line, this.palm, at(wrist)).multiplyScalar(Math.sin(angle)).addScaledVector(this.palm, Math.cos(angle))
      return closeFinger(finger, this.palm, line, side, pinches, held)
    }
    const hold = (line: Line, pinch: number, round: number, held?: Hold): Hold => ({
      ...line,
      turns: [closeThumb(thumb, this.palm, line, pinch), ...fingers.map((finger, i) => close(finger, line, round, held?.turns.slice(3 * i + 3, 3 * i + 6)))].flat(),
    })
    // The forefinger's middle bone is what the thumb presses against.
    const [first, second] = close(fingers[0], stick, 0)
    const [root, joint, last] = fingers[0].points
    const bent = joint.clone().sub(root).applyQuaternion(first).add(root)
    const next = last.clone().sub(joint).applyQuaternion(first.clone().multiply(second)).add(bent)
    this.pinch = middle(bent, next).sub(stick.through).dot(direction)
    this.closed = hold(stick, this.pinch, 0.8)
    const swung = direction.clone().multiplyScalar(Math.cos(GIVE)).addScaledVector(this.palm, -Math.sin(GIVE))
    const about = stick.through.clone().addScaledVector(direction, this.pinch)
    this.open = hold({ through: about.addScaledVector(swung, -this.pinch), direction: swung }, this.pinch, 0.3, this.closed)
  }

  /** Puts the fingers `give` of the way from closed to open, and says where the stick is in the hand. */
  hold(give: number, into: Line): Line {
    const { closed, open, pinch } = this
    this.bones.forEach((bone, i) => bone.quaternion.slerpQuaternions(closed.turns[i], open.turns[i], give))
    into.direction.lerpVectors(closed.direction, open.direction, give).normalize()
    into.through.copy(closed.through).addScaledVector(closed.direction, pinch).addScaledVector(into.direction, -pinch)
    return into
  }
}
