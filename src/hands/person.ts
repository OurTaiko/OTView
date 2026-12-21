// The person who plays: hands/player.glb (made by tools/build-player-model.mjs), whose bones have
// no rotation at rest, so a bone's turn is the world's. The hands are where the sticks are; the
// arms are solved back from them to the shoulders, and the fingers are closed around the sticks
// once, when the model is loaded.

import {
  type Bone,
  CylinderGeometry,
  Group,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
  Quaternion,
  SphereGeometry,
  Vector3,
} from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { DRUM_X, GRIP, STICK_LENGTH, STICK_RADIUS, holdStick, stickPose, type StickPose } from './drum'
import { reachAt, type Reach, type Strokes } from './motion'

/** Where the person stands, in front of the left drum. */
const STAND = new Vector3(-DRUM_X, 0, 0.565)
const DOWN = new Vector3(0, -1, 0)

/** A rotation that takes one direction and one normal beside it to another two. */
function turn(d0: Vector3, n0: Vector3, d1: Vector3, n1: Vector3, into: Quaternion): Quaternion {
  const basis = (d: Vector3, n: Vector3) => {
    const x = d.clone().normalize()
    const z = n.clone().addScaledVector(x, -n.dot(x)).normalize()
    return new Matrix4().makeBasis(x, new Vector3().crossVectors(z, x), z)
  }
  return into.setFromRotationMatrix(basis(d1, n1).multiply(basis(d0, n0).transpose()))
}

/** The part of a rotation that is about an axis. */
function twistAbout(q: Quaternion, axis: Vector3): Quaternion {
  const part = q.x * axis.x + q.y * axis.y + q.z * axis.z
  const twist = new Quaternion(axis.x * part, axis.y * part, axis.z * part, q.w)
  if (twist.lengthSq() < 1e-9) return twist.identity()
  twist.normalize()
  if (twist.w < 0) twist.set(-twist.x, -twist.y, -twist.z, -twist.w)
  return twist
}

class Arm {
  private readonly side: number
  private readonly upper: Bone[]
  private readonly fore: Bone[]
  private readonly wrist: Bone
  /** At rest: the arm's joints, the plane it bends in, the stick's line through the closed hand. */
  private readonly rest: { upper: Vector3; fore: Vector3; bend: Vector3; stick: Vector3; palm: Vector3; grip: Vector3 }
  readonly stick = new Group()
  private readonly pose: StickPose = stickPose()

  constructor(bones: Map<string, Bone>, hand: number) {
    this.side = hand ? 1 : -1
    const letter = hand ? 'R' : 'L'
    const bone = (name: string) => {
      const found = bones.get(`${name}_${letter}`)
      if (!found) throw new Error(`The person has no ${name}_${letter}.`)
      return found
    }
    const at = (b: Object3D) => b.getWorldPosition(new Vector3())
    this.upper = [bone('upperarm01'), bone('upperarm02')]
    this.fore = [bone('lowerarm01'), bone('lowerarm02')]
    this.wrist = bone('wrist')
    const [shoulder, elbow, wrist] = [this.upper[0], this.fore[0], this.wrist].map(at)
    const fingers = [2, 3, 4, 5].map((n) => [1, 2, 3].map((joint) => bone(`finger${n}-${joint}`)))
    const knuckles = fingers.map(([first]) => at(first))
    // The hand's own axes: along it, across it towards the thumb, and out of the palm.
    const ahead = new Vector3().addVectors(knuckles[1], knuckles[2]).multiplyScalar(0.5).sub(wrist).normalize()
    const thumb = new Vector3().subVectors(knuckles[0], knuckles[3])
    thumb.addScaledVector(ahead, -thumb.dot(ahead)).normalize()
    const palm = new Vector3().crossVectors(ahead, thumb).multiplyScalar(hand ? -1 : 1).normalize()
    // The stick lies across the roots of the fingers, its tip leaving by the forefinger.
    const lean = 0.62
    const stick = new Vector3().addScaledVector(thumb, Math.cos(lean)).addScaledVector(ahead, Math.sin(lean))
    const grip = new Vector3().addVectors(knuckles[1], knuckles[2]).multiplyScalar(0.5)
    grip.addScaledVector(palm, 0.0135 + STICK_RADIUS).addScaledVector(ahead, 0.004)
    for (const finger of fingers) closeFinger(finger, palm, stick, grip)
    closeThumb([1, 2, 3].map((joint) => bone(`finger1-${joint}`)), fingers[0][1], palm, stick, grip)
    const upper = elbow.clone().sub(shoulder)
    const fore = wrist.clone().sub(elbow)
    this.rest = { upper, fore, bend: new Vector3().crossVectors(upper, fore), stick, palm, grip: grip.sub(wrist) }

    const wood = new MeshStandardMaterial({ color: 0xe2b878, roughness: 0.55 })
    const shaft = new Mesh(new CylinderGeometry(STICK_RADIUS * 0.86, STICK_RADIUS * 1.08, STICK_LENGTH, 14, 1), wood)
    const tip = new Mesh(new SphereGeometry(STICK_RADIUS * 0.86, 14, 8), wood)
    const end = new Mesh(new SphereGeometry(STICK_RADIUS * 1.08, 14, 8), wood)
    shaft.position.y = GRIP - STICK_LENGTH / 2
    tip.position.y = GRIP
    end.position.y = GRIP - STICK_LENGTH
    end.scale.y = 0.4
    this.stick.add(shaft, tip, end)
    this.stick.traverse((part) => void (part.castShadow = part.receiveShadow = true))
  }

  /** Puts the stick where the reach has it and the arm behind it; the shoulders are where they are. */
  follow(reach: Reach, hand: number): void {
    const { rest, side } = this
    const { grip, direction } = holdStick(reach, hand, this.pose)
    this.stick.position.copy(grip)
    this.stick.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), direction)
    // The palm looks down and in.
    const palm = new Vector3(-side * 0.62, -0.72, 0.05)
    const held = turn(rest.stick, rest.palm, direction, palm, new Quaternion())
    const wrist = rest.grip.clone().applyQuaternion(held).negate().add(grip)

    const shoulder = this.upper[0].getWorldPosition(new Vector3())
    const line = wrist.clone().sub(shoulder)
    const a = rest.upper.length()
    const b = rest.fore.length()
    const reachTo = Math.min(line.length(), (a + b) * 0.998)
    line.normalize()
    const bent = (a * a + reachTo * reachTo - b * b) / (2 * reachTo)
    // The elbow hangs, a little out and back.
    const hang = new Vector3(side * 0.55, 0, 0.25).add(DOWN)
    hang.addScaledVector(line, -hang.dot(line)).normalize()
    const elbow = shoulder.clone().addScaledVector(line, bent).addScaledVector(hang, Math.sqrt(Math.max(a * a - bent * bent, 0)))
    const upper = elbow.clone().sub(shoulder)
    const fore = shoulder.clone().addScaledVector(line, reachTo).sub(elbow)
    const bend = new Vector3().crossVectors(upper, fore)

    const upperTurn = turn(rest.upper, rest.bend, upper, bend, new Quaternion())
    const foreTurn = turn(rest.fore, rest.bend, fore, bend, new Quaternion())
    // The hand's turn about the forearm is the forearm's, more of it the nearer the wrist.
    const axis = rest.fore.clone().normalize()
    const twist = twistAbout(foreTurn.clone().invert().multiply(held), axis)
    const none = new Quaternion()
    const parent = (this.upper[0].parent as Object3D).getWorldQuaternion(new Quaternion())
    const set = (bone: Bone, world: Quaternion) => {
      bone.quaternion.copy(parent.invert().multiply(world))
      parent.copy(world)
    }
    set(this.upper[0], upperTurn)
    set(this.upper[1], upperTurn)
    set(this.fore[0], foreTurn.clone().multiply(none.clone().slerp(twist, 0.3)))
    set(this.fore[1], foreTurn.clone().multiply(none.clone().slerp(twist, 0.75)))
    set(this.wrist, held)
  }

  dispose(): void {
    this.stick.traverse((part) => {
      if (part instanceof Mesh) {
        part.geometry.dispose()
        part.material.dispose()
      }
    })
  }
}

/** A finger's joints and its end, with its joints turned about an axis one after another. */
function curled(points: Vector3[], axis: Vector3, angles: readonly number[]): Vector3[] {
  const curl = [points[0].clone()]
  let angle = 0
  for (let i = 0; i < 3; i++) {
    angle += angles[i]
    curl.push(points[i + 1].clone().sub(points[i]).applyAxisAngle(axis, angle).add(curl[i]))
  }
  return curl
}

function jointsOf(finger: Bone[]): Vector3[] {
  const points = finger.map((bone) => bone.getWorldPosition(new Vector3()))
  const [x, y, z] = finger[2].userData.tail as [number, number, number]
  points.push(points[2].clone().add(new Vector3(x, y, z)))
  return points
}

/** From a finger's bones to the stick's middle, when its pad lies on the stick. */
const HELD = STICK_RADIUS + 0.0078

function fromLine(point: Vector3, through: Vector3, direction: Vector3): number {
  const d = point.clone().sub(through)
  return d.addScaledVector(direction, -d.dot(direction)).length()
}

const middle = (a: Vector3, b: Vector3) => a.clone().add(b).multiplyScalar(0.5)

/** Bends a finger at its three joints until it lies around the stick. */
function closeFinger(finger: Bone[], palm: Vector3, stick: Vector3, grip: Vector3): void {
  const points = jointsOf(finger)
  const axis = new Vector3().crossVectors(points[1].clone().sub(points[0]), palm).normalize()
  let best = Infinity
  let angles: [number, number, number] = [0, 0, 0]
  const step = Math.PI / 36
  for (let a = 4; a <= 19; a++) {
    for (let b = 6; b <= 22; b++) {
      for (let c = 3; c <= 15; c++) {
        const tried: [number, number, number] = [a * step, b * step, c * step]
        const [, second, third, end] = curled(points, axis, tried)
        let miss = 0
        for (const point of [second, middle(second, third), third, middle(third, end), end]) {
          const d = fromLine(point, grip, stick) - HELD
          // Into the wood is worse than off it.
          miss += d < 0 ? d * d * 6 : d * d
        }
        if (miss < best) {
          best = miss
          angles = tried
        }
      }
    }
  }
  finger.forEach((bone, i) => bone.quaternion.setFromAxisAngle(axis, angles[i]))
}

/** Lays the thumb over the stick, against the forefinger. */
function closeThumb(thumb: Bone[], forefinger: Bone, palm: Vector3, stick: Vector3, grip: Vector3): void {
  const points = jointsOf(thumb)
  forefinger.updateWorldMatrix(true, false)
  const beside = forefinger.getWorldPosition(new Vector3()).sub(grip).dot(stick)
  // On the stick beside the forefinger, on the palm's far side.
  const goal = grip.clone().addScaledVector(stick, beside + 0.006)
  const away = points[1].clone().sub(goal)
  away.addScaledVector(stick, -away.dot(stick)).normalize().addScaledVector(palm, 0.8).normalize()
  goal.addScaledVector(away, HELD)
  const along = points[1].clone().sub(points[0]).normalize()
  const flex = new Vector3().crossVectors(along, goal.clone().sub(points[0])).normalize()
  const swing = new Vector3().crossVectors(flex, along).normalize()
  const step = Math.PI / 36
  let best = Infinity
  let chosen: [Quaternion, number, number] = [new Quaternion(), 0, 0]
  for (let a = -6; a <= 10; a++) {
    for (let s = -7; s <= 7; s++) {
      const base = new Quaternion().setFromAxisAngle(swing, s * step).multiply(new Quaternion().setFromAxisAngle(flex, a * step))
      const bend = flex.clone().applyQuaternion(base)
      for (let b = 0; b <= 10; b += 2) {
        for (let c = 0; c <= 12; c += 2) {
          const second = points[1].clone().sub(points[0]).applyQuaternion(base).add(points[0])
          const third = points[2].clone().sub(points[1]).applyQuaternion(base).applyAxisAngle(bend, b * step).add(second)
          const end = points[3].clone().sub(points[2]).applyQuaternion(base).applyAxisAngle(bend, (b + c) * step).add(third)
          const pad = middle(third, end)
          let miss = pad.distanceToSquared(goal) + 0.3 * (fromLine(end, grip, stick) - HELD) ** 2
          for (const point of [middle(second, third), third]) miss += 4 * Math.min(fromLine(point, grip, stick) - HELD, 0) ** 2
          miss += 2e-7 * (a * a + s * s + b * b + c * c)
          if (miss < best) {
            best = miss
            chosen = [base, b * step, c * step]
          }
        }
      }
    }
  }
  thumb[0].quaternion.copy(chosen[0])
  // A joint's turn is after its parent's: the axis stays the rest pose's.
  thumb[1].quaternion.setFromAxisAngle(flex, chosen[1])
  thumb[2].quaternion.setFromAxisAngle(flex, chosen[2])
}

export class Person {
  readonly view = new Group()
  private readonly arms: [Arm, Arm]
  private readonly spine: Bone[]
  private readonly neck: Bone[]

  private constructor(model: Object3D) {
    const bones = new Map<string, Bone>()
    model.traverse((part) => {
      if ((part as Bone).isBone) bones.set(part.name, part as Bone)
      if (part instanceof Mesh) {
        part.castShadow = part.receiveShadow = true
        // The bones move it out of the box it was measured in.
        part.frustumCulled = false
      }
    })
    model.updateMatrixWorld(true)
    this.arms = [new Arm(bones, 0), new Arm(bones, 1)]
    this.spine = ['spine04', 'spine03', 'spine02', 'spine01'].map((name) => bones.get(name) as Bone)
    this.neck = ['neck01', 'neck02', 'head'].map((name) => bones.get(name) as Bone)
    model.position.copy(STAND)
    this.view.add(model, this.arms[0].stick, this.arms[1].stick)
  }

  static async load(url: string): Promise<Person> {
    const { scene } = await new GLTFLoader().loadAsync(url)
    return new Person(scene)
  }

  /** The person at a time. */
  pose(strokes: Strokes, time: number): void {
    const reaches = strokes.map((hand) => reachAt(hand, time))
    // The body gives with the arms: down as they strike, towards the one that reaches.
    const [left, right] = reaches.map(({ lift }) => lift)
    const lean = 0.03 + 0.012 * (1 - (left + right) / 2)
    const sway = (right - left) * 0.012
    const breath = Math.sin(time * 1.7) * 0.002
    for (const bone of this.spine) bone.rotation.set(-lean - breath, sway, sway * 0.5)
    this.neck[0].rotation.set(lean, -sway * 2, 0)
    this.neck[1].rotation.set(lean * 0.6, -sway * 2, 0)
    this.neck[2].rotation.set(0.02 - 0.02 * (1 - (left + right) / 2), 0, -sway)
    this.view.updateMatrixWorld(true)
    this.arms.forEach((arm, hand) => arm.follow(reaches[hand], hand))
  }

  dispose(): void {
    for (const arm of this.arms) arm.dispose()
    this.view.traverse((part) => {
      if (!(part instanceof Mesh)) return
      part.geometry.dispose()
      const material = part.material as MeshStandardMaterial
      material.map?.dispose()
      material.normalMap?.dispose()
      material.dispose()
    })
  }
}
