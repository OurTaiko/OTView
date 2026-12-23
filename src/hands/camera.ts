// The camera the hands are seen through: at each view's own place, and from there wherever whoever
// watches moves it (`move`), which is only within the room.

import { Frustum, MathUtils, Matrix4, PerspectiveCamera, Vector3, type Box3 } from 'three'
import type { CameraMove, HandsView } from '../engine/hands'
import { before } from './drum'

/** `near`: nothing closer than this is drawn. */
type Shot = { from: [number, number, number]; to: [number, number, number]; fov: number; near?: number }

/** From where the player's eyes are: up, and away from the drum. */
const eyes = (up: number, away: number) => before(0, up, away).toArray()

const cabinet: Shot = { from: [1.72, 1.76, 2.84], to: [-0.08, 1.15, -0.12], fov: 42 }
/**
 * Where the camera stands for each view, and what it looks at: with the cabinet's screen in sight,
 * and close on the drum, for a small picture beside the lane itself.
 */
const shots: Record<HandsView, { whole: Shot; close: Shot }> = {
  // From the player's eyes. The camera is where the head is, which `near` leaves out.
  player: {
    whole: { from: eyes(1.66, 0.62), to: before(0.08, 1.13, -0.22).toArray(), fov: 62, near: 0.42 },
    close: { from: eyes(1.72, 0.46), to: before(0, 1.03, 0.07).toArray(), fov: 43, near: 0.42 },
  },
  shoulder: {
    whole: { from: [0.3, 1.92, 1.12], to: [-0.17, 1.14, -0.25], fov: 47 },
    close: { from: [0.2, 1.62, 0.72], to: [-0.29, 1.03, 0.06], fov: 40 },
  },
  side: {
    whole: { from: [-1.42, 1.32, 0.42], to: [-0.3, 1.04, 0.14], fov: 40 },
    close: { from: [-1.3, 1.28, 0.3], to: [-0.3, 1.05, 0.14], fov: 36 },
  },
  cabinet: { whole: cabinet, close: cabinet },
}

const NEAR = 0.05
/** From a person's own eyes, whose head can be left out: a little over them and behind, to see the hands and the drum. */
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
  private shot = shots.player.whole

  /** `own`: where the person's eyes are, if they can be looked from without the head in the way. */
  constructor(private readonly own: { up: number; away: number } | null = null) {
    // Turned about the upright first, so that it never leans to a side.
    this.camera.rotation.order = 'YXZ'
    this.setView('player', false)
  }

  /** To a view's own place. */
  setView(view: HandsView, close: boolean): void {
    this.view = view
    this.shot = shots[view][close ? 'close' : 'whole']
    if (this.own && view === 'player') this.shot = { ...this.shot, from: eyes(this.own.up + OVER_EYES.up, this.own.away + OVER_EYES.away), near: NEAR }
    this.camera.position.set(...this.shot.from)
    this.aim()
  }

  /** Whether it is where the person's head is, which is then not to be seen. */
  get inHead(): boolean {
    return this.view === 'player' && this.camera.position.distanceTo(new Vector3(...this.shot.from)) < OUT_OF_HEAD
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
    const { camera, shot } = this
    camera.near = this.inHead ? (shot.near ?? NEAR) : NEAR
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld(true)
  }
}
