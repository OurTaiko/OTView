// The person who plays: hands/player.glb (made by tools/build-player-model.mjs), or a model the page
// gives in its place, built as hands/README.md says. Its bones have no rotation at rest, so a bone's
// turn is the world's. The hands are where the sticks are; the arms are solved back from them to
// the shoulders. How a hand holds its stick is in grip.ts.

import {
  type Bone,
  CylinderGeometry,
  Group,
  type Material,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
  Quaternion,
  SkinnedMesh,
  SphereGeometry,
  Texture,
  Vector3,
} from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { armsOf } from './arms'
import { onLane } from './cabinet'
import { Face, SPOTS, turnTo } from './face'
import { Grip, skinOf } from './grip'
import { HAIR, Hair } from './hair'
import { Cloth, type Hanging } from './cloth'
import { GRIP, STICK_LENGTH, STICK_RADIUS, holdStick, stickPose, type Drum, type StickPose } from './drum'
import { reachAt, type Reach, type Strokes } from './motion'

/** How far from the drum, where the model does not say. */
export const AWAY = 0.565
const SPINE = ['spine04', 'spine03', 'spine02', 'spine01']
const NECK = ['neck01', 'neck02', 'head']
const ARM = ['upperarm01', 'upperarm02', 'lowerarm01', 'lowerarm02', 'wrist', 'metacarpal1', 'metacarpal2', 'metacarpal3', 'metacarpal4']
const FINGERS = [1, 2, 3, 4, 5].flatMap((finger) => [1, 2, 3].map((joint) => `finger${finger}-${joint}`))
/** Every bone the person is moved by; a model may have more. */
export const personBones: readonly string[] = [...SPINE, ...NECK, ...['L', 'R'].flatMap((side) => [...ARM, ...FINGERS].map((name) => `${name}_${side}`))]
/** The bones of the eyes, which a model may have. */
const EYES = ['eye_L', 'eye_R']
/** The bones of a wide sleeve along the upper arm and the forearm, which a model may have. */
const SLEEVE = ['sleeve01', 'sleeve02']
/** How far it is lifted off the arm. */
const LOOSE = 0.012
/** The eyes over the head's bone, of a model that does not say where they are. */
export const OVER_HEAD = 0.08
/** How much of the way to their lane the head turns; the eyes go the rest. */
export const HEAD = 0.6
const UP = new Vector3(0, 1, 0)
/** An arm at rest with less of a bend than this (a sine) does not say which way its elbow bends. */
export const STRAIGHT = 0.26

/** How the arms lie; directions are to the right hand's side, before the turn of the drum. */
export const ARMS = {
  /** Where the palm looks: in and down. */
  palm: [-0.82, -0.55, 0.05],
  /** Where the elbow hangs: beside the body, a little back, so that the forearm comes from below. */
  hang: [0.1, -1, 0.25],
  /** How much of its length an arm is stretched to at most. */
  stretch: 0.998,
  /** What the two bones of the forearm take of the hand's turn about it: more of it the nearer the wrist. */
  twist: [0.3, 0.75],
} as const
/** How the body gives with the arms (radians): bent forward at each joint of the spine, `strike` more as they are down, turned to the arm that reaches. */
export const BODY = {
  lean: 0.03,
  strike: 0.012,
  sway: 0.012,
  /** The turn about the spine goes with a tilt this much as large. */
  tilt: 0.5,
  breath: { rate: 1.55, by: 0.002, chest: 2 },
  /** The neck's joints undo some of that; the head nods as the arms strike. */
  neck: { back: [1, 0.6], sway: 2 },
  head: { up: 0.02, nod: 0.02 },
} as const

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
  private readonly sleeve: Bone[]
  /** At rest: the arm's joints and the plane it bends in. */
  private readonly rest: { upper: Vector3; fore: Vector3; bend: Vector3; wrist: Vector3 }
  private readonly grip: Grip
  /** The stick in the hand at rest, as the fingers hold it now. */
  private readonly held = { through: new Vector3(), direction: new Vector3() }
  readonly stick = new Group()
  private readonly pose: StickPose = stickPose()

  constructor(bones: Map<string, Bone>, skin: ReadonlyMap<string, Vector3[]>, hand: number, private readonly drum: Drum) {
    this.side = hand ? 1 : -1
    const letter = hand ? 'R' : 'L'
    const bone = (name: string) => bones.get(`${name}_${letter}`) as Bone
    const at = (b: Object3D) => b.getWorldPosition(new Vector3())
    this.upper = [bone('upperarm01'), bone('upperarm02')]
    this.fore = [bone('lowerarm01'), bone('lowerarm02')]
    this.wrist = bone('wrist')
    const sleeve = SLEEVE.map((name) => bones.get(`${name}_${letter}`))
    this.sleeve = sleeve.every((each) => each && isStill(each)) ? (sleeve as Bone[]) : []
    const [shoulder, elbow, wrist] = [this.upper[0], this.fore[0], this.wrist].map(at)
    this.grip = new Grip(bone, skin, hand)
    const upper = elbow.clone().sub(shoulder)
    const fore = wrist.clone().sub(elbow)
    const bend = new Vector3().crossVectors(upper, fore)
    // Then it is forwards, which is where elbows do.
    if (bend.length() < STRAIGHT * upper.length() * fore.length()) bend.crossVectors(wrist.clone().sub(shoulder), new Vector3(0, 0, -1))
    this.rest = { upper, fore, bend, wrist }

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
    const { grip, direction } = holdStick(reach, hand, this.drum, this.pose)
    // The fingers give as the stick goes up. The palm looks in and down: from above
    // the stick comes out between thumb and forefinger.
    const { through, direction: lying } = this.grip.hold(reach.lift, this.held)
    const palm = new Vector3(this.side * ARMS.palm[0], ARMS.palm[1], ARMS.palm[2]).applyAxisAngle(UP, this.drum.turn)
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
    const reachTo = Math.min(line.length(), (a + b) * ARMS.stretch)
    line.normalize()
    const bent = (a * a + reachTo * reachTo - b * b) / (2 * reachTo)
    const hang = new Vector3(side * ARMS.hang[0], ARMS.hang[1], ARMS.hang[2]).applyAxisAngle(UP, this.drum.turn)
    hang.addScaledVector(line, -hang.dot(line)).normalize()
    const elbow = shoulder.clone().addScaledVector(line, bent).addScaledVector(hang, Math.sqrt(Math.max(a * a - bent * bent, 0)))
    const upper = elbow.clone().sub(shoulder)
    const fore = shoulder.clone().addScaledVector(line, reachTo).sub(elbow)
    const bend = new Vector3().crossVectors(upper, fore)

    const upperTurn = turn(rest.upper, rest.bend, upper, bend, new Quaternion())
    const foreTurn = turn(rest.fore, rest.bend, fore, bend, new Quaternion())
    // The hand's turn about the forearm is the forearm's.
    const axis = rest.fore.clone().normalize()
    const twist = twistAbout(foreTurn.clone().invert().multiply(held), axis)
    const none = new Quaternion()
    const shoulders = (this.upper[0].parent as Object3D).getWorldQuaternion(new Quaternion())
    const parent = shoulders.clone()
    const set = (bone: Bone, world: Quaternion) => {
      bone.quaternion.copy(parent.invert().multiply(world))
      parent.copy(world)
    }
    set(this.upper[0], upperTurn)
    set(this.upper[1], upperTurn)
    set(this.fore[0], foreTurn.clone().multiply(none.clone().slerp(twist, ARMS.twist[0])))
    set(this.fore[1], foreTurn.clone().multiply(none.clone().slerp(twist, ARMS.twist[1])))
    set(this.wrist, held)

    // A wide sleeve slides around the arm: what hangs down from it at rest is then under the elbow.
    // The arm, which is not round, has room in it to the side of what hangs, so it is lifted that way.
    let above = this.sleeve[0]?.parent
    if (!above) return
    parent.copy(above.getWorldQuaternion(shoulders))
    const lifts = [upper, fore].map((along) => new Vector3().crossVectors(bend, along).setLength(LOOSE))
    const places = [shoulder.clone().add(lifts[0]), elbow.clone().add(lifts[0]).add(lifts[1])]
    for (const [nth, [from, to]] of ([[rest.upper, upper], [rest.fore, fore]] as const).entries()) {
      const bone = this.sleeve[nth]
      bone.position.copy(above.worldToLocal(places[nth]))
      set(bone, turn(from, new Vector3().crossVectors(from, UP), to, bend, new Quaternion()))
      bone.updateWorldMatrix(false, false)
      above = bone
    }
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

/** Whether a bone is not turned, in the model as it comes. */
const isStill = (bone: Bone): boolean => Math.abs(bone.getWorldQuaternion(new Quaternion()).w) >= 0.9999

/** A model's bones by name; throws what is wrong with a model that cannot be the person. */
function bonesOf(model: Object3D): Map<string, Bone> {
  const bones = new Map<string, Bone>()
  model.traverse((part) => {
    if ((part as Bone).isBone) bones.set(part.name, part as Bone)
  })
  const missing = personBones.filter((name) => !bones.has(name))
  if (missing.length) throw new Error(`The person's model lacks the bones ${missing.join(', ')}.`)
  const turned = personBones.filter((name) => !isStill(bones.get(name) as Bone))
  if (turned.length) throw new Error(`The person's bones ${turned.join(', ')} are turned at rest.`)
  return bones
}

/** The model in a file (a .glb, with all it needs in it). */
export async function modelOf(file: Uint8Array<ArrayBuffer>): Promise<Object3D> {
  return (await new GLTFLoader().parseAsync(file.buffer, '')).scene
}

export class Person {
  readonly view = new Group()
  /**
   * Where the eyes are, up from the floor and away from the drum, of a model that says so (`eyes`,
   * its scene's extras).
   */
  readonly eyes: { up: number; away: number } | null
  /** The model's meshes, as they are worn and as only their shadow is seen. */
  private readonly body: { mesh: Mesh; worn: Material; bare: Material }[] = []
  /** What the person sees of it, in its place. */
  private readonly own: Mesh[] = []
  private readonly arms: [Arm, Arm]
  private readonly spine: Bone[]
  private readonly neck: Bone[]
  private readonly cloth: Cloth | null
  private readonly face: Face
  /** What each bone of the neck is turned by, to face their lane. */
  readonly facing: { yaw: number; pitch: number }
  private readonly hair: Hair

  /**
   * Before the drum they are to play. The bones are the person's own from then on; what they move,
   * and its pictures, a copy of the model may share.
   */
  constructor(model: Object3D, drum: Drum) {
    model.updateMatrixWorld(true)
    const bones = bonesOf(model)
    const skin = skinOf(model)
    model.traverse((part) => {
      if (!(part instanceof Mesh)) return
      part.castShadow = part.receiveShadow = true
      // The bones move it out of the box it was measured in.
      part.frustumCulled = false
      const worn = part.material as Material
      this.body.push({ mesh: part, worn, bare: Object.assign(worn.clone(), { colorWrite: false, depthWrite: false }) })
    })
    const arms = ['L', 'R'].map((side) => ({ elbow: bones.get(`lowerarm01_${side}`) as Bone, wrist: bones.get(`wrist_${side}`) as Bone, sleeve: bones.get(`${SLEEVE[1]}_${side}`) }))
    for (const { mesh } of this.body) {
      const own = mesh instanceof SkinnedMesh ? armsOf(mesh, arms) : null
      if (!own) continue
      own.castShadow = own.visible = false
      mesh.parent?.add(own)
      this.own.push(own)
    }
    const { away = AWAY, eyes, hanging } = model.userData as { away?: number; eyes?: number; hanging?: Hanging }
    this.cloth = hanging ? new Cloth(hanging, model) : null
    this.eyes = eyes === undefined ? null : { up: eyes, away }
    this.arms = [new Arm(bones, skin, 0, drum), new Arm(bones, skin, 1, drum)]
    this.spine = SPINE.map((name) => bones.get(name) as Bone)
    this.neck = NECK.map((name) => bones.get(name) as Bone)
    // What a model may have besides: only bones that are unturned at rest can be turned as these are.
    const still = [...bones.values()].filter(isStill)
    const seat = drum.side < 0 ? 1 : 2
    this.face = new Face(still.filter(({ name }) => EYES.includes(name)), this.body.map(({ mesh }) => mesh), seat)
    this.hair = new Hair(still.filter(({ name }) => name.startsWith(HAIR)), seat - 1)
    const up = eyes ?? this.neck[2].getWorldPosition(new Vector3()).y + OVER_HEAD
    const lane = onLane(seat, (SPOTS.from + SPOTS.to) / 2).sub(drum.before(0, up, away)).applyAxisAngle(UP, -drum.turn)
    const { yaw, pitch } = turnTo(lane)
    this.facing = { yaw: (yaw * HEAD) / NECK.length, pitch: (pitch * HEAD) / NECK.length }
    // Someone shorter stands nearer.
    model.position.copy(drum.before(0, 0, away))
    model.rotation.y = drum.turn
    this.view.add(model, this.arms[0].stick, this.arms[1].stick)
  }


  /** As the person sees themselves: their arms, and the shadow of all of them. */
  set seenByThemselves(on: boolean) {
    for (const { mesh, worn, bare } of this.body) mesh.material = on ? bare : worn
    for (const mesh of this.own) mesh.visible = on
  }

  /** The person at a time; what hangs on them has been swinging until then. */
  pose(strokes: Strokes, time: number): void {
    this.cloth?.swing(strokes, time, (then) => this.stand(strokes, then))
    this.stand(strokes, time)
    this.face.pose(time)
    this.cloth?.hang(time)
  }

  private stand(strokes: Strokes, time: number): void {
    const reaches = strokes.map((hand) => reachAt(hand, time))
    // The body gives with the arms: down as they strike, towards the one that reaches.
    const [left, right] = reaches.map(({ lift, arm }) => lift * arm)
    const struck = 1 - (left + right) / 2
    const lean = BODY.lean + BODY.strike * struck
    const sway = (right - left) * BODY.sway
    // The chest more than the belly.
    const breath = Math.sin(time * BODY.breath.rate) * BODY.breath.by
    for (const [nth, bone] of this.spine.entries()) bone.rotation.set(-lean - breath * (nth < 2 ? 1 : BODY.breath.chest), sway, sway * BODY.tilt)
    const { yaw, pitch } = this.facing
    for (const [nth, back] of BODY.neck.back.entries()) this.neck[nth].rotation.set(pitch + lean * back, yaw - sway * BODY.neck.sway, 0)
    this.neck[2].rotation.set(pitch + BODY.head.up - BODY.head.nod * struck, yaw, -sway)
    this.hair.pose(time)
    this.view.updateMatrixWorld(true)
    this.arms.forEach((arm, hand) => arm.follow(reaches[hand], hand))
  }

  dispose(): void {
    for (const arm of this.arms) arm.dispose()
    this.seenByThemselves = false
    for (const { bare } of this.body) bare.dispose()
    this.view.traverse((part) => {
      if (!(part instanceof Mesh)) return
      part.geometry.dispose()
      const material = part.material as Material
      for (const value of Object.values(material)) if (value instanceof Texture) value.dispose()
      material.dispose()
    })
  }
}
