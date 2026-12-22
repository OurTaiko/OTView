// The person who plays: hands/player.glb (made by tools/build-player-model.mjs), whose bones have
// no rotation at rest, so a bone's turn is the world's. The hands are where the sticks are; the
// arms are solved back from them to the shoulders. How a hand holds its stick is in grip.ts.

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
import { Grip, skinOf } from './grip'
import { GRIP, STICK_LENGTH, STICK_RADIUS, before, holdStick, stickPose, turnOf, type StickPose } from './drum'
import { reachAt, type Reach, type Strokes } from './motion'

/** Where the person stands, and turned how: square to the left drum. */
const STAND = before(0, 0, 0.565)
const TURN = turnOf(-1)
const UP = new Vector3(0, 1, 0)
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
  /** At rest: the arm's joints and the plane it bends in. */
  private readonly rest: { upper: Vector3; fore: Vector3; bend: Vector3; wrist: Vector3 }
  private readonly grip: Grip
  /** The stick in the hand at rest, as the fingers hold it now. */
  private readonly held = { through: new Vector3(), direction: new Vector3() }
  readonly stick = new Group()
  private readonly pose: StickPose = stickPose()

  constructor(bones: Map<string, Bone>, skin: ReadonlyMap<string, Vector3[]>, hand: number) {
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
    this.grip = new Grip(bone, skin, hand)
    const upper = elbow.clone().sub(shoulder)
    const fore = wrist.clone().sub(elbow)
    this.rest = { upper, fore, bend: new Vector3().crossVectors(upper, fore), wrist }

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

  /** Closes the fingers around the stick where the reach has it (`pose`); the hand's turn and its wrist. */
  private hold(reach: Reach, hand: number): { wrist: Vector3; held: Quaternion } {
    const { grip, direction } = holdStick(reach, hand, this.pose)
    // The fingers give as the stick goes up. The palm looks in and down: from above
    // the stick comes out between thumb and forefinger.
    const { through, direction: lying } = this.grip.hold(reach.lift, this.held)
    const palm = new Vector3(-this.side * 0.82, -0.55, 0.05).applyAxisAngle(UP, TURN)
    const held = turn(lying, this.grip.palm, direction, palm, new Quaternion())
    return { wrist: this.rest.wrist.clone().sub(through).applyQuaternion(held).add(grip), held }
  }

  /** Puts the stick where the reach has it and the arm behind it; the shoulders are where they are. */
  follow(reach: Reach, hand: number): void {
    const { rest, side } = this
    // Where the wrist is as the stick lies on the drum here, and where it is now.
    const struck = this.hold({ ...reach, lift: 0 }, hand).wrist
    const { wrist, held } = this.hold(reach, hand)
    // What the arm does not make of the stroke the wrist does: it stays, and the hand turns about it.
    const stays = struck.sub(wrist).multiplyScalar(1 - reach.arm)
    wrist.add(stays)
    this.stick.position.copy(this.pose.grip).add(stays)
    this.stick.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), this.pose.direction)

    const shoulder = this.upper[0].getWorldPosition(new Vector3())
    const line = wrist.clone().sub(shoulder)
    const a = rest.upper.length()
    const b = rest.fore.length()
    const reachTo = Math.min(line.length(), (a + b) * 0.998)
    line.normalize()
    const bent = (a * a + reachTo * reachTo - b * b) / (2 * reachTo)
    // The elbow hangs beside the body, a little back, so that the forearm comes from below.
    const hang = new Vector3(side * 0.1, 0, 0.25).applyAxisAngle(UP, TURN).add(DOWN)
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

export class Person {
  readonly view = new Group()
  private readonly arms: [Arm, Arm]
  private readonly spine: Bone[]
  private readonly neck: Bone[]

  constructor(model: Object3D) {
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
    const skin = skinOf(model)
    this.arms = [new Arm(bones, skin, 0), new Arm(bones, skin, 1)]
    this.spine = ['spine04', 'spine03', 'spine02', 'spine01'].map((name) => bones.get(name) as Bone)
    this.neck = ['neck01', 'neck02', 'head'].map((name) => bones.get(name) as Bone)
    model.position.copy(STAND)
    model.rotation.y = TURN
    this.view.add(model, this.arms[0].stick, this.arms[1].stick)
  }

  /** From the model's file (a .glb, with all it needs in it). */
  static async load(file: Uint8Array<ArrayBuffer>): Promise<Person> {
    const { scene } = await new GLTFLoader().parseAsync(file.buffer, '')
    return new Person(scene)
  }

  /** The person at a time. */
  pose(strokes: Strokes, time: number): void {
    const reaches = strokes.map((hand) => reachAt(hand, time))
    // The body gives with the arms: down as they strike, towards the one that reaches.
    const [left, right] = reaches.map(({ lift, arm }) => lift * arm)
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
