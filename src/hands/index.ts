// The virtual hands (the package's `otview/hands`): a person at an arcade drum acting out a
// recorded play, drawn with three.js into a canvas of its own, which the player lays into its
// picture (Player's `hands`; the types are in ../engine/hands). It is an entry of its own because
// three.js comes with it: a page fetches it when a play is to be shown with hands.
//
//   const player = await Player.create(host, {
//     assets,
//     hands: async (download, person) => (await import('otview/hands')).createHands({ assets, download, person }),
//   })
//
// `assets` is where the package's `hands` folder is served, as `${assets}hands/`.

import {
  AmbientLight,
  CircleGeometry,
  Color,
  DirectionalLight,
  Fog,
  Mesh,
  MeshStandardMaterial,
  NeutralToneMapping,
  PCFShadowMap,
  PMREMGenerator,
  PointLight,
  Scene,
  SpotLight,
  WebGLRenderer,
} from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { type Download, Downloads, type RemoteFile } from '../engine/downloads'
import type { CameraMove, HandPress, Hands, HandsView } from '../engine/hands'
import { Cabinet, screenBox } from './cabinet'
import { HandsCamera } from './camera'
import { lastBefore, strokesOf, type Strokes } from './motion'
import { Person } from './person'

export type { HandPress, Hands, HandsView } from '../engine/hands'

export type HandsOptions = {
  /** Where the package's `hands` folder is served, as `${assets}hands/`; ends with a slash. */
  assets: string
  /** What the player hands over to fetch the files with, so that they count in its progress. */
  download?: Download
  /**
   * The person who plays, a model built as the package's hands/README.md says; none is the
   * package's own, who also plays where the model cannot be had or used.
   */
  person?: RemoteFile | null
  /** Told that `person` could not be had or used, and why; without it the console is. */
  onPersonFailed?: (error: unknown) => void
}

class ThreeHands implements Hands {
  readonly canvas: HTMLCanvasElement
  private readonly scene = new Scene()
  private readonly camera: HandsCamera
  private readonly floor: Mesh<CircleGeometry, MeshStandardMaterial>
  private readonly sun: SpotLight
  private strokes: Strokes = [[], []]
  /** The times of each key's presses, for the light on the drum. */
  private keys: { time: number }[][] = [[], [], [], []]

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly cabinet: Cabinet,
    private readonly person: Person,
  ) {
    this.canvas = renderer.domElement
    this.camera = new HandsCamera(person.eyes)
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
    glow.position.set(0, 1.4, screenBox.max.z + 0.22)
    scene.add(this.floor, this.sun, this.sun.target, fill, glow, new AmbientLight(0xffffff, 0.35), cabinet.view, person.view)
  }

  play(presses: readonly HandPress[]): void {
    this.strokes = strokesOf(presses)
    this.keys = [[], [], [], []]
    for (const { time, key } of presses) this.keys[key]?.push({ time })
    for (const times of this.keys) times.sort((a, b) => a.time - b.time)
  }

  setView(view: HandsView, close: boolean): void {
    this.camera.setView(view, close)
  }

  moveCamera(by: CameraMove): void {
    this.camera.move(by)
  }

  aimCamera(): void {
    this.camera.aim()
  }

  get showsScreen(): boolean {
    return this.camera.sees(screenBox)
  }

  resize(width: number, height: number): void {
    this.renderer.setSize(width, height, false)
    this.camera.setAspect(width / height)
  }

  draw(time: number, screen: HTMLCanvasElement | null): void {
    this.person.seenByThemselves = this.camera.inHead
    this.person.pose(this.strokes, time)
    this.cabinet.light(
      this.keys.map((times) => {
        const last = times[lastBefore(times, time)]
        return last ? time - last.time : -1
      }),
    )
    this.cabinet.show(screen)
    this.renderer.render(this.scene, this.camera.camera)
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
export async function createHands({ assets, download = new Downloads().get, person: own, onPersonFailed }: HandsOptions): Promise<Hands> {
  const file = (name: string) => download(`${assets}hands/${name}`)
  const picture = async (name: string) => createImageBitmap(new Blob([await file(name)]))
  const packaged = () => file('player.glb').then(Person.load)
  const someone = own
    ? download(own).then(Person.load).catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') throw error
        if (onPersonFailed) onPersonFailed(error)
        else console.warn("The person's own model could not be used; the package's plays instead.", error)
        return packaged()
      })
    : packaged()
  const [person, play, net] = await Promise.all([someone, picture('play.png'), picture('net.png')])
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
