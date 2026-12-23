// The virtual hands (the package's `otview/hands`): a person at an arcade drum acting out a
// recorded play, drawn with three.js into a canvas of its own, which the player lays into its
// picture (Player's `hands`; the types are in ../engine/hands). It is an entry of its own because
// three.js comes with it: a page fetches it when a play is to be shown with hands.
//
//   const player = await Player.create(host, {
//     assets,
//     hands: async (download) => (await import('otview/hands')).createHands({ assets, download }),
//   })
//
// `assets` is where the package's `hands` folder is served, as `${assets}hands/`.

import {
  AmbientLight,
  CircleGeometry,
  Color,
  DirectionalLight,
  Euler,
  Fog,
  Frustum,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  NeutralToneMapping,
  PCFShadowMap,
  PMREMGenerator,
  PerspectiveCamera,
  PointLight,
  Scene,
  SpotLight,
  Vector3,
  WebGLRenderer,
} from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { type Download, Downloads } from '../engine/downloads'
import type { HandPress, Hands, HandsView } from '../engine/hands'
import { Cabinet, screenCentre } from './cabinet'
import { before } from './drum'
import { lastBefore, strokesOf, type Strokes } from './motion'
import { Person } from './person'

export type { HandPress, Hands, HandsView } from '../engine/hands'

export type HandsOptions = {
  /** Where the package's `hands` folder is served, as `${assets}hands/`; ends with a slash. */
  assets: string
  /** What the player hands over to fetch the files with, so that they count in its progress. */
  download?: Download
}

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

class ThreeHands implements Hands {
  readonly canvas: HTMLCanvasElement
  private readonly scene = new Scene()
  private readonly camera = new PerspectiveCamera(50, 16 / 9, 0.05, 20)
  private readonly frustum = new Frustum()
  private readonly floor: Mesh<CircleGeometry, MeshStandardMaterial>
  private readonly sun: SpotLight
  private strokes: Strokes = [[], []]
  /** The times of each key's presses, for the light on the drum. */
  private keys: { time: number }[][] = [[], [], [], []]
  /** Free camera angles, kept apart from its position. */
  private yaw = 0
  private pitch = 0
  private defaultYaw = 0
  private defaultPitch = 0
  private defaultFov = 50

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly cabinet: Cabinet,
    private readonly person: Person,
  ) {
    this.canvas = renderer.domElement
    const { scene } = this
    scene.background = new Color(0x28242e)
    scene.fog = new Fog(0x28242e, 4.4, 8.3)
    const pmrem = new PMREMGenerator(renderer)
    const room = new RoomEnvironment()
    scene.environment = pmrem.fromScene(room, 0.04).texture
    scene.environmentIntensity = 0.36
    room.dispose()
    pmrem.dispose()

    this.floor = new Mesh(new CircleGeometry(9, 48), new MeshStandardMaterial({ color: 0x514a58, roughness: 0.6 }))
    this.floor.rotation.x = -Math.PI / 2
    this.floor.receiveShadow = true
    // The arcade's lamp, over the player's left shoulder.
    this.sun = new SpotLight(0xffeeda, 15, 8, 0.66, 0.8, 1.6)
    this.sun.position.set(-1.15, 2.95, 1.05)
    this.sun.target.position.set(-0.15, 0.85, -0.1)
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(2048, 2048)
    this.sun.shadow.camera.near = 0.8
    this.sun.shadow.camera.far = 5
    this.sun.shadow.bias = -0.0004
    this.sun.shadow.normalBias = 0.012
    this.sun.shadow.radius = 3
    const fill = new DirectionalLight(0xbfd4ff, 0.4)
    fill.position.set(2, 1.6, 1.4)
    // What the screen and the bars throw forward.
    const glow = new PointLight(0xffc9a0, 0.5, 2.4, 1.8)
    glow.position.set(0, 1.4, screenCentre.z + 0.22)
    scene.add(this.floor, this.sun, this.sun.target, fill, glow, new AmbientLight(0xffffff, 0.35), cabinet.view, person.view)
    this.setView('player', false)
  }

  play(presses: readonly HandPress[]): void {
    this.strokes = strokesOf(presses)
    this.keys = [[], [], [], []]
    for (const { time, key } of presses) this.keys[key]?.push({ time })
    for (const times of this.keys) times.sort((a, b) => a.time - b.time)
  }

  setView(view: HandsView, close: boolean): void {
    const { from, to, fov, near = 0.05 } = shots[view][close ? 'close' : 'whole']
    this.camera.position.set(...from)
    this.camera.lookAt(...to)
    this.camera.fov = fov
    this.camera.near = near
    this.camera.updateProjectionMatrix()
    this.camera.updateMatrixWorld(true)
    const direction = new Vector3()
    this.camera.getWorldDirection(direction)
    this.yaw = Math.atan2(-direction.x, -direction.z)
    this.pitch = Math.asin(Math.min(1, Math.max(-1, direction.y)))
    this.defaultYaw = this.yaw
    this.defaultPitch = this.pitch
    this.defaultFov = fov
  }

  moveCamera(forward: number, right: number, up: number): void {
    const direction = new Vector3()
    this.camera.getWorldDirection(direction)
    const side = new Vector3().crossVectors(direction, this.camera.up).normalize()
    this.camera.position
      .addScaledVector(direction, forward)
      .addScaledVector(side, right)
      .addScaledVector(this.camera.up, up)
    this.camera.updateMatrixWorld(true)
  }

  orbitCamera(yaw: number, pitch: number): void {
    this.yaw += yaw
    const limit = Math.PI * 0.48
    this.pitch = Math.min(limit, Math.max(-limit, this.pitch + pitch))
    this.camera.quaternion.setFromEuler(new Euler(this.pitch, this.yaw, 0, 'YXZ'))
    this.camera.updateMatrixWorld(true)
  }

  zoomCamera(delta: number): void {
    this.camera.fov = Math.min(120, Math.max(10, this.camera.fov + delta))
    this.camera.updateProjectionMatrix()
    this.camera.updateMatrixWorld(true)
  }

  resetCamera(): void {
    this.yaw = this.defaultYaw
    this.pitch = this.defaultPitch
    this.camera.fov = this.defaultFov
    this.camera.quaternion.setFromEuler(new Euler(this.pitch, this.yaw, 0, 'YXZ'))
    this.camera.updateProjectionMatrix()
    this.camera.updateMatrixWorld(true)
  }

  get showsScreen(): boolean {
    this.frustum.setFromProjectionMatrix(new Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse))
    // Its lower edge is what comes into sight first.
    return [-0.35, 0, 0.35].some((x) => this.frustum.containsPoint(new Vector3(x, screenCentre.y - 0.19, screenCentre.z)))
  }

  resize(width: number, height: number): void {
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
  }

  draw(time: number, screen: HTMLCanvasElement | null): void {
    this.person.pose(this.strokes, time)
    this.cabinet.light(
      this.keys.map((times) => {
        const last = times[lastBefore(times, time)]
        return last ? time - last.time : -1
      }),
    )
    this.cabinet.show(screen)
    this.renderer.render(this.scene, this.camera)
  }

  dispose(): void {
    this.person.dispose()
    this.cabinet.dispose()
    this.floor.geometry.dispose()
    this.floor.material.dispose()
    this.sun.dispose()
    this.scene.environment?.dispose()
    this.renderer.dispose()
    // The browser only has so many contexts: this one is given back at once.
    this.renderer.forceContextLoss()
  }
}

/** Fetches the person and the marks and builds the cabinet; rejects where there is no WebGL. */
export async function createHands({ assets, download = new Downloads().get }: HandsOptions): Promise<Hands> {
  const file = (name: string) => download(`${assets}hands/${name}`)
  const picture = async (name: string) => createImageBitmap(new Blob([await file(name)]))
  const [person, play, net] = await Promise.all([file('player.glb').then(Person.load), picture('play.png'), picture('net.png')])
  const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true })
  renderer.toneMapping = NeutralToneMapping
  renderer.toneMappingExposure = 1
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = PCFShadowMap
  const cabinet = new Cabinet({ play, net })
  play.close()
  net.close()
  return new ThreeHands(renderer, cabinet, person)
}
