// What hangs on a person and swings: long sleeves, ribbons. A model says which of its bones do
// (`hanging`, its scene's extras; see hands/README.md). It is no physics engine: every bone is a
// point that falls, is held at its distance from the points it is sewn to, and is kept out of the body.
//
// The rest of the person is only a matter of the time. This is not, so it goes in steps of its own
// on a grid of the play's time: however often it is drawn, or exported, it is the same. Where the
// time jumps it is let settle first, over the time that comes before.

import { type Bone, Matrix4, type Object3D, Quaternion, Vector3 } from 'three'

/** Of a model, in metres and radians, by its bones' names. */
export type Hanging = {
  /** `bend`: how far the cloth folds at it; `thick`: how far from the body it stays. */
  bones: { name: string; thick: number; bend: number }[]
  /** What is held side by side. */
  seams: [string, string][]
  /** How far the trunk reaches from the upright through the root, by height, then all around. */
  body: { bottom: number; top: number; around: number; reach: number[] }
}

const STEP = 1 / 60
/** Each step is made of so many smaller ones, in which everything that holds a point has its say so often. */
const PARTS = 2
const ROUNDS = 4
/** Steps to settle in after a jump, which is to go back, or on by more than these. */
const SETTLE = 90
const GRAVITY = 9.8
/** More than this is no person's clothes, and too much to work out sixty times a second. */
const MOST_BONES = 256
const MOST_SEAMS = 1024
/** What is left of a speed after a step (cloth is light, and the air is thick to it), and of one along the body after a touch. */
const KEEPS = 0.86 ** (1 / PARTS)
const SLIDES = 0.9

type Point = {
  /** None is the end of the last bone of a row. */
  bone: Bone | null
  /** Sewn to the person: it goes where they do. */
  fixed: boolean
  thick: number
  /** From the point before it, at rest. */
  rest: Vector3
  now: Vector3
  /** Before the last of the smaller steps, and at the last two whole ones. */
  before: Vector3
  from: Vector3
  to: Vector3
  drawn: Vector3
}
/** Two points as far apart as at rest, or (`least`) no nearer than that. */
type Hold = { a: Point; b: Point; length: number; least: boolean }
/** A bone's point, the next in its row, and one across the cloth from it. */
type Link = { bone: Bone; above: Link | null; below: Link | null; from: Point; to: Point; across: { a: Point; b: Point; rest: Vector3 } | null; turn: Quaternion }

const frame = new Matrix4()
/** The turn of a cloth that runs along one way and lies along the other. */
function lying(along: Vector3, across: Vector3, into: Quaternion): Quaternion {
  const x = along.clone().normalize()
  const z = new Vector3().crossVectors(x, across).normalize()
  return into.setFromRotationMatrix(frame.makeBasis(x, new Vector3().crossVectors(z, x), z))
}

/** Throws where a model does not say it as `Hanging` is: anyone may have made it. */
function check({ bones, seams, body }: Hanging): void {
  const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value)
  const right =
    Array.isArray(bones) && bones.length <= MOST_BONES && bones.every((bone) => typeof bone?.name === 'string' && number(bone.thick) && number(bone.bend)) &&
    Array.isArray(seams) && seams.length <= MOST_SEAMS && seams.every((seam) => Array.isArray(seam) && seam.length === 2) &&
    number(body?.bottom) && number(body.top) && body.top > body.bottom && Number.isInteger(body.around) && body.around > 0 &&
    Array.isArray(body.reach) && body.reach.length > 0 && body.reach.length % body.around === 0 && body.reach.every(number)
  if (!right) throw new Error("What the person's model says of what hangs on it (`hanging`) is not as it has to be.")
}

export class Cloth {
  private readonly points: Point[] = []
  private readonly holds: Hold[] = []
  private readonly links: Link[] = []
  /** The first of each row, those that are sewn together in one. */
  private cloths: Link[][] = []
  private readonly root: Bone
  /** The steps done: the last is at `step` × STEP. */
  private step: number | null = null
  private strokes: unknown = null
  private readonly intoBody = new Matrix4()
  private readonly outOfBody = new Matrix4()

  constructor(private readonly hanging: Hanging, model: Object3D) {
    check(hanging)
    const bones = new Map<string, Bone>()
    model.traverse((part) => {
      if ((part as Bone).isBone) bones.set(part.name, part as Bone)
    })
    const boneOf = (name: string): Bone => {
      const bone = bones.get(name)
      if (!bone) throw new Error(`The person's model lacks the bone ${name}, which is to hang.`)
      return bone
    }
    this.root = boneOf('root')
    const named = new Map(hanging.bones.map((each) => [boneOf(each.name) as Object3D, each]))
    const links = new Map<Object3D, Link>()
    // Rows, from the person outwards, as the model has them.
    model.traverse((part) => {
      const own = named.get(part)
      if (!own) return
      const bone = part as Bone
      const above = links.get(bone.parent as Object3D) ?? null
      if (above && above.to.bone !== bone) throw new Error(`Two bones that hang are on ${above.bone.name}; a row does not part.`)
      const from = above?.to ?? this.point(bone, true, own.thick, bone.getWorldPosition(new Vector3()), new Vector3())
      const next = bone.children.find((child) => named.has(child)) as Bone | undefined
      // The last goes on as the one before it does.
      const rest = next?.position.clone() ?? above?.to.rest.clone() ?? new Vector3(0, -0.05, 0)
      const to = this.point(next ?? null, false, own.thick, from.now.clone().add(rest), rest)
      this.hold(from, to)
      if (above) {
        // Two in a row fold so far: then their ends are so near.
        const [a, b] = [above.to.rest.length(), rest.length()]
        const { from: first } = above
        this.holds.push({ a: first, b: to, length: Math.sqrt(a * a + b * b + 2 * a * b * Math.cos(own.bend)), least: true })
      }
      const link: Link = { bone, above, below: null, from, to, across: null, turn: new Quaternion() }
      links.set(bone, link)
      this.links.push(link)
      if (above) above.below = link
      else this.cloths.push([link])
    })
    for (const [first, second] of hanging.seams) {
      const [a, b] = [first, second].map((name) => links.get(boneOf(name)))
      if (!a || !b) continue
      this.hold(a.from, b.from)
      const [one, other] = [a, b].map((link) => this.cloths.find((cloth) => cloth.includes(firstOf(link))) as Link[])
      if (one !== other) {
        one.push(...other)
        this.cloths = this.cloths.filter((cloth) => cloth !== other)
      }
      // The end of a row has no seam of its own.
      if (!a.to.bone || !b.to.bone) this.hold(a.to, b.to)
      // Across the corners, so that it does not slant away; but not where it is sewn to the person:
      // held so from both sides, it would stand up as well as it hangs.
      if (!a.from.fixed && !b.from.fixed) {
        this.hold(a.from, b.to)
        this.hold(a.to, b.from)
      }
      for (const link of [a, b]) link.across ??= { a: a.from, b: b.from, rest: b.from.now.clone().sub(a.from.now) }
    }
  }

  private point(bone: Bone | null, fixed: boolean, thick: number, at: Vector3, rest: Vector3): Point {
    const point: Point = { bone, fixed, thick, rest, now: at, before: at.clone(), from: at.clone(), to: at.clone(), drawn: at.clone() }
    this.points.push(point)
    return point
  }

  private hold(a: Point, b: Point): void {
    if (!(a.fixed && b.fixed)) this.holds.push({ a, b, length: a.now.distanceTo(b.now), least: false })
  }

  /** Lets it swing until a time; `stand` puts the person as they are at one. */
  swing(strokes: unknown, time: number, stand: (time: number) => void): void {
    const until = Math.ceil(time / STEP - 1e-6)
    // The play's clock may go back a little as it is put right by the audio's: that is no jump.
    if (this.step === null || strokes !== this.strokes || until < this.step - 1 || until - this.step > SETTLE) {
      this.step = until - SETTLE
      this.strokes = strokes
      stand(this.step * STEP)
      this.lie()
    }
    while (this.step < until) {
      this.step++
      stand(this.step * STEP)
      this.move()
    }
  }

  /** Turns the bones to where it hangs at a time, between the last two steps. */
  hang(time: number): void {
    const part = Math.min(Math.max(time / STEP - ((this.step as number) - 1), 0), 1)
    for (const point of this.points) point.drawn.lerpVectors(point.from, point.to, part)
    const along = new Vector3()
    const side = new Vector3()
    const turned = new Quaternion()
    const above = new Quaternion()
    for (const { bone, above: before, from, to, across, turn } of this.links) {
      if (before) above.copy(before.turn)
      else (bone.parent as Object3D).getWorldQuaternion(above)
      along.subVectors(to.drawn, from.drawn)
      if (across) {
        side.subVectors(across.b.drawn, across.a.drawn)
        lying(along, side, turn).multiply(lying(to.rest, across.rest, turned).invert())
      } else {
        // A ribbon: as the one before it, and then the least it takes.
        side.copy(to.rest).applyQuaternion(above).normalize()
        turn.setFromUnitVectors(side, along.normalize()).multiply(above)
      }
      bone.quaternion.copy(above.invert().multiply(turn))
    }
  }

  /**
   * Everything held out from the body, to fall from there: as it is sewn it may lie in the skirt,
   * and be pushed out of it on either side.
   */
  private lie(): void {
    const middle = new Vector3()
    const axis = this.root.getWorldPosition(new Vector3())
    for (const cloth of this.cloths) {
      middle.set(0, 0, 0)
      for (const { bone, from } of cloth) middle.add(bone.getWorldPosition(from.now))
      const out = middle.divideScalar(cloth.length).sub(axis).setY(0).normalize()
      out.y = -0.5
      out.normalize()
      for (const first of cloth) for (let link: Link | null = first; link; link = link.below) link.to.now.copy(link.from.now).addScaledVector(out, link.to.rest.length())
    }
    for (const { now, before, from, to } of this.points) for (const each of [before, from, to]) each.copy(now)
  }

  /** One step; the person has just been put where they are, so what is read of them is worked out anew. */
  private move(): void {
    for (const { fixed, bone, from, to } of this.points) {
      from.copy(to)
      if (fixed && bone) bone.getWorldPosition(to)
    }
    this.root.updateWorldMatrix(true, false)
    this.outOfBody.copy(this.root.matrixWorld)
    this.intoBody.copy(this.outOfBody).invert()
    const fall = GRAVITY * (STEP / PARTS) ** 2
    const was = new Vector3()
    for (let part = 1; part <= PARTS; part++) {
      for (const { fixed, now, before, from, to } of this.points) {
        if (fixed) {
          now.lerpVectors(from, to, part / PARTS)
          continue
        }
        was.copy(now)
        now.addScaledVector(before.sub(now), -KEEPS)
        now.y -= fall
        before.copy(was)
      }
      for (let round = 0; round < ROUNDS; round++) {
        for (const hold of this.holds) keep(hold)
        for (const point of this.points) if (!point.fixed) this.keepOut(point)
      }
    }
    for (const { fixed, now, to } of this.points) if (!fixed) to.copy(now)
  }

  /** Out of the trunk and the skirt. */
  private keepOut({ now, before, thick }: Point): void {
    const { bottom, top, around, reach } = this.hanging.body
    const rows = reach.length / around
    now.applyMatrix4(this.intoBody)
    const row = ((now.y - bottom) / (top - bottom)) * rows - 0.5
    let out = false
    if (row > -0.5 && row < rows - 0.5) {
      const turn = (((Math.atan2(now.z, now.x) / (2 * Math.PI) + 1) * around) % around) - 0.5
      const [r0, t0] = [Math.floor(row), Math.floor(turn)]
      const [r, t] = [row - r0, turn - t0]
      const cell = (up: number, aside: number) => reach[Math.min(Math.max(up, 0), rows - 1) * around + ((aside + around) % around)]
      const far = (cell(r0, t0) * (1 - t) + cell(r0, t0 + 1) * t) * (1 - r) + (cell(r0 + 1, t0) * (1 - t) + cell(r0 + 1, t0 + 1) * t) * r + thick
      const is = Math.hypot(now.x, now.z)
      if (is < far && is > 1e-6) {
        now.x *= far / is
        now.z *= far / is
        out = true
      }
    }
    now.applyMatrix4(this.outOfBody)
    if (out) before.lerp(now, 1 - SLIDES)
  }
}

function firstOf(link: Link): Link {
  while (link.above) link = link.above
  return link
}

const apart = new Vector3()
function keep({ a, b, length, least }: Hold): void {
  const is = apart.subVectors(b.now, a.now).length()
  if (is < 1e-6 || (least && is >= length)) return
  apart.multiplyScalar((is - length) / is / (a.fixed || b.fixed ? 1 : 2))
  if (!a.fixed) a.now.add(apart)
  if (!b.fixed) b.now.sub(apart)
}
