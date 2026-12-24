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
import { Grip, skinOf } from './grip'
import { Cloth, type Hanging } from './cloth'
import { GRIP, STICK_LENGTH, STICK_RADIUS, holdStick, stickPose, type Drum, type StickPose } from './drum'
import { lastBefore, reachAt, type Reach, type Strokes } from './motion'

/** How far from the drum, where the model does not say. */
const AWAY = 0.565
const SPINE = ['spine04', 'spine03', 'spine02', 'spine01']
const NECK = ['neck01', 'neck02', 'head']
const ARM = ['upperarm01', 'upperarm02', 'lowerarm01', 'lowerarm02', 'wrist', 'metacarpal1', 'metacarpal2', 'metacarpal3', 'metacarpal4']
const FINGERS = [1, 2, 3, 4, 5].flatMap((finger) => [1, 2, 3].map((joint) => `finger${finger}-${joint}`))
/** Every bone the person is moved by; a model may have more. */
export const personBones: readonly string[] = [...SPINE, ...NECK, ...['L', 'R'].flatMap((side) => [...ARM, ...FINGERS].map((name) => `${name}_${side}`))]
const UP = new Vector3(0, 1, 0)
const DOWN = new Vector3(0, -1, 0)
const GAZE_WINDOW = 0.9
const GAZE_YAW = 0.32
/** The stretch over which the person's habit of favouring a hand is averaged away. */
const GAZE_BASELINE = 2
const GAZE_PITCH = 0.08
/** A saccade's length, how far the eyes have to want to move, and how long they then rest. */
const GAZE_SACCADE = 0.065
const GAZE_THRESHOLD = 0.06
const GAZE_PITCH_THRESHOLD = 0.025
const GAZE_HOLD_MIN = 0.22
const GAZE_HOLD_SPREAD = 0.3
const BLINK = 0.18

/** A number in 0…1 that is always the same for a count; intervals between blinks vary. */
function noise(count: number): number {
  const x = Math.sin((count + 1) * 12.9898) * 43758.5453
  return x - Math.floor(x)
}

/** How closed the eyes are at a time: a quick close, a moment shut, a slower open. */
function blinkAt(time: number): number {
  if (time <= 0) return 0
  let at = 1.7
  for (let n = 0; at <= time + BLINK; n++) {
    if (time >= at && time <= at + BLINK) {
      const phase = (time - at) / BLINK
      if (phase < 0.28) return phase / 0.28
      if (phase < 0.45) return 1
      return 1 - (phase - 0.45) / 0.55
    }
    at += 2.9 + noise(n) * 2.8
  }
  return 0
}

/** The side and the height of the next dense cluster of hits, before the movement is smoothed. */
function rawGaze(strokes: Strokes, time: number): { yaw: number; pitch: number } {
  let left = 0
  let right = 0
  for (const [hand, list] of strokes.entries()) {
    for (let i = lastBefore(list, time) + 1; i < list.length; i++) {
      const ahead = list[i].time - time
      if (ahead > GAZE_WINDOW) break
      const weight = (1 - ahead / GAZE_WINDOW) ** 2
      if (hand === 0) left += weight
      else right += weight
    }
  }
  const total = left + right
  if (total <= 0) return { yaw: 0, pitch: 0 }
  const focus = Math.min(1, Math.max(0, (total - 0.5) / 2.2))
  return {
    // The model faces -z; a positive turn about y looks to its left (and the viewer's right).
    yaw: ((left - right) / total) * GAZE_YAW * focus,
    pitch: GAZE_PITCH * focus,
  }
}
/** An arm at rest with less of a bend than this (a sine) does not say which way its elbow bends. */
const STRAIGHT = 0.26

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

/** A stable phase for one hair chain. */
function phaseOf(name: string): number {
  let hash = 0
  for (const letter of name) hash = (hash * 31 + letter.charCodeAt(0)) >>> 0
  return ((hash % 1000) / 1000) * Math.PI * 2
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

  constructor(bones: Map<string, Bone>, skin: ReadonlyMap<string, Vector3[]>, hand: number, private readonly drum: Drum) {
    this.side = hand ? 1 : -1
    const letter = hand ? 'R' : 'L'
    const bone = (name: string) => bones.get(`${name}_${letter}`) as Bone
    const at = (b: Object3D) => b.getWorldPosition(new Vector3())
    this.upper = [bone('upperarm01'), bone('upperarm02')]
    this.fore = [bone('lowerarm01'), bone('lowerarm02')]
    this.wrist = bone('wrist')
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
    const palm = new Vector3(-this.side * 0.82, -0.55, 0.05).applyAxisAngle(UP, this.drum.turn)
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
    const hang = new Vector3(side * 0.1, 0, 0.25).applyAxisAngle(UP, this.drum.turn).add(DOWN)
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

/** A model's bones by name; throws what is wrong with a model that cannot be the person. */
function bonesOf(model: Object3D): Map<string, Bone> {
  const bones = new Map<string, Bone>()
  model.traverse((part) => {
    if ((part as Bone).isBone) bones.set(part.name, part as Bone)
  })
  const missing = personBones.filter((name) => !bones.has(name))
  if (missing.length) throw new Error(`The person's model lacks the bones ${missing.join(', ')}.`)
  const turned = personBones.filter((name) => Math.abs((bones.get(name) as Bone).getWorldQuaternion(new Quaternion()).w) < 0.9999)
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
  private readonly hair: { bone: Bone; depth: number; phase: number; front: boolean }[] = []
  private readonly gaze: Bone[] = []
  private readonly blink: { mesh: Mesh; index: number }[] = []
  private gazeSource: Strokes | null = null
  private gazeStart = 0
  private readonly gazeStep = 1 / 60
  private gazeYaw = new Float32Array(0)
  private gazePitch = new Float32Array(0)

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
      const influences = part.morphTargetInfluences
      if (influences?.length) {
        const names = part.morphTargetDictionary
        const named = names && Object.keys(names).find((name) => /^(blink|まばたき|目閉じ)$/.test(name))
        const index = named !== undefined ? names?.[named] : influences.length === 1 ? 0 : undefined
        if (index !== undefined) this.blink.push({ mesh: part, index })
      }
    })
    for (const names of [['eye_L', '左目', 'leftEye'], ['eye_R', '右目', 'rightEye']]) {
      const name = names.find((name) => bones.has(name))
      if (name) this.gaze.push(bones.get(name) as Bone)
    }
    const arms = ['L', 'R'].map((side) => ({ elbow: bones.get(`lowerarm01_${side}`) as Bone, wrist: bones.get(`wrist_${side}`) as Bone }))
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
    for (const [name, bone] of bones) {
      if (!name.startsWith('hair_')) continue
      let depth = 0
      let root: Object3D = bone
      while (root.parent && root.parent.name.startsWith('hair_')) {
        depth++
        root = root.parent
      }
      this.hair.push({ bone, depth, phase: phaseOf(root.name), front: /前髪|横髪|もみあげ/.test(name) })
    }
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

  /** Builds the eyes' path beforehand: quick saccades to a cluster, then a fixation. */
  private prepareGaze(strokes: Strokes): void {
    if (this.gazeSource === strokes) return
    this.gazeSource = strokes
    let first = 0
    let last = 0
    for (const list of strokes) {
      if (!list.length) continue
      first = Math.min(first, list[0].time)
      last = Math.max(last, list[list.length - 1].time)
    }
    const start = Math.min(first - 1, 0)
    const end = Math.max(last + 1, 1)
    const count = Math.max(1, Math.ceil((end - start) / this.gazeStep) + 1)
    const rawYaw = new Float32Array(count)
    const rawPitch = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      const look = rawGaze(strokes, start + i * this.gazeStep)
      rawYaw[i] = look.yaw
      rawPitch[i] = look.pitch
    }
    // A player may favour one hand for most of a chart. Subtracting the slow average leaves the
    // local clusters, which pass to either side, instead of a gaze stuck towards the busier hand.
    const baseRadius = Math.ceil(GAZE_BASELINE / this.gazeStep)
    const centredYaw = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      let sum = 0
      let n = 0
      for (let j = -baseRadius; j <= baseRadius; j++) {
        sum += rawYaw[Math.min(count - 1, Math.max(0, i + j))]
        n++
      }
      centredYaw[i] = rawYaw[i] - sum / n
    }
    const yaw = new Float32Array(count)
    const pitch = new Float32Array(count)
    let atYaw = 0
    let atPitch = 0
    let fromYaw = 0
    let fromPitch = 0
    let toYaw = 0
    let toPitch = 0
    let saccadeStart = -Infinity
    let saccadeEnd = -Infinity
    let next = start + 0.3
    let hold = 0
    for (let i = 0; i < count; i++) {
      const time = start + i * this.gazeStep
      if (time >= next && time >= saccadeEnd) {
        const dy = centredYaw[i] - atYaw
        const dp = rawPitch[i] - atPitch
        if (Math.abs(dy) >= GAZE_THRESHOLD || Math.abs(dp) >= GAZE_PITCH_THRESHOLD) {
          fromYaw = atYaw
          fromPitch = atPitch
          toYaw += dy
          toPitch += dp
          saccadeStart = time
          saccadeEnd = time + GAZE_SACCADE
          next = saccadeEnd + GAZE_HOLD_MIN + noise(hold++) * GAZE_HOLD_SPREAD
        } else next = time + 0.12
      }
      if (time < saccadeEnd) {
        const u = Math.max(0, Math.min(1, (time - saccadeStart) / GAZE_SACCADE))
        const ease = u * u * (3 - 2 * u)
        atYaw = fromYaw + (toYaw - fromYaw) * ease
        atPitch = fromPitch + (toPitch - fromPitch) * ease
      } else {
        atYaw = toYaw
        atPitch = toPitch
      }
      yaw[i] = atYaw
      pitch[i] = atPitch
    }
    this.gazeStart = start
    this.gazeYaw = yaw
    this.gazePitch = pitch
  }

  private gazeLook(time: number): { yaw: number; pitch: number } {
    const count = this.gazeYaw.length
    if (count === 0) return { yaw: 0, pitch: 0 }
    const x = (time - this.gazeStart) / this.gazeStep
    if (x <= 0) return { yaw: this.gazeYaw[0], pitch: this.gazePitch[0] }
    if (x >= count - 1) return { yaw: this.gazeYaw[count - 1], pitch: this.gazePitch[count - 1] }
    const i = Math.floor(x)
    const f = x - i
    return {
      yaw: this.gazeYaw[i] + (this.gazeYaw[i + 1] - this.gazeYaw[i]) * f,
      pitch: this.gazePitch[i] + (this.gazePitch[i + 1] - this.gazePitch[i]) * f,
    }
  }

  /** The person at a time; what hangs on them has been swinging until then. */
  pose(strokes: Strokes, time: number): void {
    this.cloth?.swing(strokes, time, (then) => this.stand(strokes, then))
    this.stand(strokes, time)
    this.cloth?.hang(time)
  }

  private stand(strokes: Strokes, time: number): void {
    const reaches = strokes.map((hand) => reachAt(hand, time))
    // The body gives with the arms: down as they strike, towards the one that reaches.
    const [left, right] = reaches.map(({ lift, arm }) => lift * arm)
    const lean = 0.03 + 0.012 * (1 - (left + right) / 2)
    const sway = (right - left) * 0.012
    const breath = Math.sin(time * 1.55)
    const chest = breath * 0.005
    for (const [i, bone] of this.spine.entries()) bone.rotation.set(-lean - chest * (i < 2 ? 0.8 : 0.4), sway, sway * 0.5)
    this.neck[0].rotation.set(lean, -sway * 2, 0)
    this.neck[1].rotation.set(lean * 0.6, -sway * 2, 0)
    this.neck[2].rotation.set(0.02 - 0.02 * (1 - (left + right) / 2), 0, -sway)
    for (const { bone, depth, phase, front } of this.hair) {
      const away = front ? 0.35 : 1
      const wave = Math.sin(time * 1.9 + phase + depth * 0.55) * 0.008 + Math.sin(time * 4.1 + phase * 1.7 + depth * 0.9) * 0.003
      const side = Math.sin(time * 1.25 + phase * 0.7 + depth * 0.35) * 0.006
      bone.rotation.set(wave * away, 0, side * away)
    }
    this.prepareGaze(strokes)
    const look = this.gazeLook(time)
    for (const eye of this.gaze) eye.rotation.set(look.pitch, look.yaw, 0)
    const closed = blinkAt(time)
    for (const { mesh, index } of this.blink) (mesh.morphTargetInfluences as number[])[index] = closed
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
