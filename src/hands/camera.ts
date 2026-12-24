// The camera the hands are seen through: at each view's own place, and from there wherever whoever
// watches moves it (`move`), which is only within the room.

import { Frustum, MathUtils, Matrix4, PerspectiveCamera, Vector3, type Box3 } from 'three'
import type { CameraMove, HandsView } from '../engine/hands'
import type { Seat } from '../engine/seat'
import { drums } from './drum'

type Shot = { from: [number, number, number]; to: [number, number, number]; fov: number }

/** Before the left drum, by its own right, up, and away from it. */
const before = (right: number, up: number, away: number) => drums[1].before(right, up, away).toArray()

/** `close`, where it is another; `ofTwo`: in place of `whole` where the other seat's person would be in the way of it. */
type Shots = { whole: Shot; close?: Shot; ofTwo?: Shot }

/** Up from the floor and away from the drum. */
type Eyes = { up: number; away: number }

/** The eyes of the package's own person. */
const EYES: Eyes = { up: 1.53, away: 0.52 }

/**
 * Where the camera stands for each view, and what it looks at: with the cabinet's screen in sight,
 * and close on the drum, for a small picture beside the lane itself. These are the 1P seat's; the
 * 2P seat's are as in a mirror, but for those that are of everyone (`ofAll`).
 */
const shots: Record<Exclude<HandsView, 'face' | 'profile'>, Shots> = {
  // From the player's eyes. The camera is where the head is, so only the arms are then seen (`inHead`).
  player: {
    whole: { from: before(0, 1.66, 0.62), to: before(0.08, 1.13, -0.22), fov: 62 },
    close: { from: before(0, 1.72, 0.46), to: before(0, 1.03, 0.07), fov: 43 },
  },
  shoulder: {
    whole: { from: [0.3, 1.92, 1.12], to: [-0.17, 1.14, -0.25], fov: 47 },
    close: { from: [0.2, 1.62, 0.72], to: [-0.29, 1.03, 0.06], fov: 40 },
    ofTwo: { from: [0.1, 2, 1.15], to: [-0.17, 1.14, -0.25], fov: 47 },
  },
  side: {
    whole: { from: [-1.42, 1.32, 0.42], to: [-0.3, 1.04, 0.14], fov: 40 },
    close: { from: [-1.3, 1.28, 0.3], to: [-0.3, 1.05, 0.14], fov: 36 },
  },
  cabinet: {
    whole: { from: [1.72, 1.76, 2.84], to: [-0.08, 1.15, -0.12], fov: 42 },
    // Higher, over the 2P seat's person, who would hide their drum and the screen.
    ofTwo: { from: [1.72, 2.5, 2.5], to: [0, 1.17, 0], fov: 42 },
  },
  behind: {
    whole: { from: [0, 1.65, 3.2], to: [0, 1.12, -0.15], fov: 42 },
  },
  // From over the drum's far side.
  hands: {
    whole: { from: before(0, 1.55, -0.42), to: before(0, 1.05, 0.2), fov: 50 },
  },
}

/** The views of the person rather than of the drum, from its far side: whoever plays, by where their eyes are. */
const portraits: Record<'face' | 'profile', (eyes: Eyes) => Shot> = {
  face: ({ up, away }) => ({ from: before(0.08, up + 0.04, away - 0.85), to: before(0, up - 0.08, away), fov: 34 }),
  // From their other side than where a second person stands.
  profile: ({ up, away }) => ({ from: before(-1, up + 0.02, away - 0.95), to: before(0.02, up - 0.25, away - 0.12), fov: 42 }),
}

const ofAll: readonly HandsView[] = ['cabinet', 'behind']

/** A view's shot from a seat; `two` where both are taken, `eyes` of the person at it. */
function shotOf(view: HandsView, close: boolean, seat: Seat, two: boolean, eyes: Eyes): Shot {
  const { whole, close: near, ofTwo }: Shots = view === 'face' || view === 'profile' ? { whole: portraits[view](eyes) } : shots[view]
  const shot = (close && near) || (two && ofTwo) || whole
  if (seat === 1 || ofAll.includes(view)) return shot
  const mirror = ([x, y, z]: Shot['from']): Shot['from'] => [-x, y, z]
  return { from: mirror(shot.from), to: mirror(shot.to), fov: shot.fov }
}

/** Nothing closer than this is drawn. */
const NEAR = 0.05
/** From a person's own eyes: a little over them and behind, to see the hands and the drum. */
const OVER_EYES = { up: 0.26, away: 0.1 }
/** This far from a view's place the camera is out of the head it may have begun in. */
const OUT_OF_HEAD = 0.3
/** Short of straight up and down, where left and right would change places. */
const STEEPEST = Math.PI * 0.48
const FOV = { least: 10, most: 120 }
/** Over the floor, and no further than the fog lets the cabinet be seen from. */
const ROOM = { min: new Vector3(-4, 0.05, -4), max: new Vector3(4, 4, 4) }

export class HandsCamera {
  readonly camera = new PerspectiveCamera(50, 16 / 9, NEAR, 20)
  private readonly frustum = new Frustum()
  private view: HandsView = 'player'
  private seat: Seat = 1
  private shot = shots.player.whole

  /** `own`: where the eyes of each seat's person are, if their model says. */
  constructor(private readonly own: Partial<Record<Seat, Eyes | null>> = {}) {
    // Turned about the upright first, so that it never leans to a side.
    this.camera.rotation.order = 'YXZ'
    this.setView('player', false)
  }

  /** To a view's own place, before a seat's drum; `two` where someone is at the other as well. */
  setView(view: HandsView, close: boolean, seat: Seat = 1, two = false): void {
    this.view = view
    this.seat = seat
    const own = this.own[seat]
    this.shot = shotOf(view, close, seat, two, own ?? EYES)
    if (own && view === 'player') this.shot = { ...this.shot, from: drums[seat].before(0, own.up + OVER_EYES.up, own.away + OVER_EYES.away).toArray() }
    this.camera.position.set(...this.shot.from)
    this.aim()
  }

  /** Whether it is where the person's head is, and sees what they would of themselves. */
  get inHead(): boolean {
    return this.view === 'player' && this.camera.position.distanceTo(new Vector3(...this.shot.from)) < OUT_OF_HEAD
  }

  /** Whether that person is the one at a seat. */
  inHeadOf(seat: Seat): boolean {
    return this.inHead && seat === this.seat
  }

  /** Looks the way the view does again, as wide as it does, from where the camera stands. */
  aim(): void {
    const { camera, shot } = this
    const stands = camera.position.clone()
    camera.position.set(...shot.from)
    camera.lookAt(...shot.to)
    camera.position.copy(stands)
    camera.fov = shot.fov
    this.update()
  }

  move({ forward = 0, right = 0, up = 0, yaw = 0, pitch = 0, zoom = 0 }: CameraMove): void {
    const { camera } = this
    camera.rotation.y += yaw
    camera.rotation.x = MathUtils.clamp(camera.rotation.x + pitch, -STEEPEST, STEEPEST)
    camera.fov = MathUtils.clamp(camera.fov + zoom, FOV.least, FOV.most)
    const step = new Vector3(right, 0, -forward).applyQuaternion(camera.quaternion)
    step.y += up
    camera.position.add(step).clamp(ROOM.min, ROOM.max)
    this.update()
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect
    this.update()
  }

  /** Whether any of an upright picture that faces +z may be in sight. */
  sees(picture: Box3): boolean {
    const { camera } = this
    if (camera.position.z <= picture.max.z) return false
    this.frustum.setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    return this.frustum.intersectsBox(picture)
  }

  private update(): void {
    this.camera.updateProjectionMatrix()
    this.camera.updateMatrixWorld(true)
  }
}
