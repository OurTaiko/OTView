// The virtual hands (the package's `otview/hands`): a person at an arcade drum acting out a
// recorded play, or two of them a play of two, drawn with three.js into a canvas of its own, which
// the player lays into its picture (Player's `hands`; the types are in ../engine/hands). It is an
// entry of its own because three.js comes with it: a page fetches it when a play is to be shown
// with hands.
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
  type Object3D,
  PCFShadowMap,
  PMREMGenerator,
  PointLight,
  Scene,
  SpotLight,
  Vector3,
  WebGLRenderer,
} from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { clone as copyOf } from 'three/addons/utils/SkeletonUtils.js'
import { type Download, Downloads, type RemoteFile } from '../engine/downloads'
import type { CameraMove, HandPress, Hands, HandsView, People } from '../engine/hands'
import type { Seat } from '../engine/seat'
import { Cabinet, screenBox } from './cabinet'
import { HandsCamera } from './camera'
import { drums } from './drum'
import { lastBefore, strokesOf, type Strokes } from './motion'
import { Person, modelOf } from './person'

export type { HandPress, Hands, HandsView, People } from '../engine/hands'
export type { Seat } from '../engine/seat'

export type HandsOptions = {
  /** Where the package's `hands` folder is served, as `${assets}hands/`; ends with a slash. */
  assets: string
  /** What the player hands over to fetch the files with, so that they count in its progress. */
  download?: Download
  /**
   * The person who plays, a model built as the package's hands/README.md says; none is the
   * package's own, who also plays where the model cannot be had or used. A pair is the 1P seat's
   * and the 2P seat's: only hands made with one have a second person.
   */
  person?: People
  /** Told that a seat's `person` could not be had or used, and why; without it the console is. */
  onPersonFailed?: (error: unknown, seat: Seat) => void
}

/** Where the arcade's lamp is, and what it is turned to: over one player's left shoulder, or between two. */
const LAMP = {
  one: { from: new Vector3(-1.15, 2.95, 1.05), to: new Vector3(-0.15, 0.85, -0.1) },
  two: { from: new Vector3(0, 2.95, 1.35), to: new Vector3(0, 0.85, -0.1) },
}

/** Someone at their drum, and what they play. */
class Drummer {
  private strokes: Strokes = [[], []]
  /** The times of each key's presses, for the light on the drum. */
  private keys: { time: number }[][] = [[], [], [], []]

  constructor(readonly person: Person) {}

  play(presses: readonly HandPress[]): void {
    this.strokes = strokesOf(presses)
    this.keys = [[], [], [], []]
    for (const { time, key } of presses) this.keys[key]?.push({ time })
    for (const times of this.keys) times.sort((a, b) => a.time - b.time)
  }

  pose(time: number): void {
    this.person.pose(this.strokes, time)
  }

  /** The seconds since each key was last pressed, -1 for never. */
  since(time: number): number[] {
    return this.keys.map((times) => {
      const last = times[lastBefore(times, time)]
      return last ? time - last.time : -1
    })
  }
}

class ThreeHands implements Hands {
  readonly canvas: HTMLCanvasElement
  private readonly scene = new Scene()
  private readonly camera: HandsCamera
  private readonly floor: Mesh<CircleGeometry, MeshStandardMaterial>
  private readonly sun: SpotLight
  /** The fill from the left, for the 1P seat's outer side: with two the lamp does not reach it. */
  private readonly leftFill: DirectionalLight
  private readonly first: Drummer
  private readonly second: Drummer | null
  /** The view asked for; of whom it is depends on who plays (`seat`). */
  private asked: { view: HandsView; close: boolean; seat: Seat } = { view: 'player', close: false, seat: 1 }

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly cabinet: Cabinet,
    person: Person,
    second: Person | null,
  ) {
    this.canvas = renderer.domElement
    this.first = new Drummer(person)
    this.second = second && new Drummer(second)
    this.camera = new HandsCamera({ 1: person.eyes, 2: second?.eyes })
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
    this.sun = new SpotLight(0xffeeda, 15, 8, 0.66, 0.8, 1.6)
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(2048, 2048)
    this.sun.shadow.camera.near = 0.8
    this.sun.shadow.camera.far = 5
    this.sun.shadow.bias = -0.0004
    this.sun.shadow.normalBias = 0.012
    this.sun.shadow.radius = 3
    const fill = new DirectionalLight(0xbfd4ff, 0.4)
    fill.position.set(2, 1.6, 1.4)
    this.leftFill = fill.clone()
    this.leftFill.position.x *= -1
    // What the screen and the bars throw forward.
    const glow = new PointLight(0xffc9a0, 0.5, 2.4, 1.8)
    glow.position.set(0, 1.4, screenBox.max.z + 0.22)
    scene.add(this.floor, this.sun, this.sun.target, fill, this.leftFill, glow, new AmbientLight(0xffffff, 0.35), cabinet.view, person.view)
    if (second) scene.add(second.view)
    this.seatSecond(false)
  }

  /** Whether the second person is at their drum. */
  private get both(): boolean {
    return this.second?.person.view.visible ?? false
  }

  /** The seat the view is of. */
  private get seat(): Seat {
    return this.both ? this.asked.seat : 1
  }

  /** Puts the second person at their drum, sticks in hand, or takes them away. */
  private seatSecond(on: boolean): void {
    if (this.second) this.second.person.view.visible = on
    this.cabinet.sticksWait = !on
    const { from, to } = on ? LAMP.two : LAMP.one
    this.sun.position.copy(from)
    this.sun.target.position.copy(to)
    this.leftFill.visible = on
  }

  play(presses: readonly HandPress[], second: readonly HandPress[] | null = null): void {
    this.first.play(presses)
    this.second?.play(second ?? [])
    const comes = this.second !== null && second !== null
    if (comes === this.both) return
    this.seatSecond(comes)
    this.placeCamera()
  }

  setView(view: HandsView, close: boolean, seat: Seat = 1): void {
    this.asked = { view, close, seat }
    this.placeCamera()
  }

  private placeCamera(): void {
    this.camera.setView(this.asked.view, this.asked.close, this.seat, this.both)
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
    const { first, second, both, seat, camera } = this
    first.person.seenByThemselves = camera.inHead && seat === 1
    first.pose(time)
    if (second && both) {
      second.person.seenByThemselves = camera.inHead && seat === 2
      second.pose(time)
    }
    this.cabinet.light(second ? [first.since(time), second.since(time)] : [first.since(time)])
    this.cabinet.show(screen)
    this.renderer.render(this.scene, this.camera.camera)
  }

  dispose(): void {
    this.first.person.dispose()
    this.second?.person.dispose()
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

const isPair = (people: People): people is Exclude<People, RemoteFile | null> => Array.isArray(people)

/** Fetches the people and the marks and builds the cabinet; rejects where there is no WebGL. */
export async function createHands({ assets, download = new Downloads().get, person: own = null, onPersonFailed }: HandsOptions): Promise<Hands> {
  const file = (name: string) => download(`${assets}hands/${name}`)
  const picture = async (name: string) => createImageBitmap(new Blob([await file(name)]))
  // Two who chose the same model are copies of one: its meshes and pictures are there once.
  const models = new Map<string, Promise<Object3D>>()
  const personOf = async (model: RemoteFile, seat: Seat): Promise<Person> => {
    const name = model.sha256 ?? model.urls.join(' ')
    const read = models.get(name) ?? download(model).then(modelOf)
    models.set(name, read)
    return new Person(copyOf(await read), drums[seat])
  }
  const load = async (model: RemoteFile | null, seat: Seat): Promise<Person> => {
    if (model) {
      try {
        return await personOf(model, seat)
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') throw error
        if (onPersonFailed) onPersonFailed(error, seat)
        else console.warn("The person's own model could not be used; the package's plays instead.", error)
      }
    }
    return personOf({ urls: [`${assets}hands/player.glb`] }, seat)
  }
  const [first, second] = isPair(own) ? own : [own]
  const [person, other, play, net] = await Promise.all([load(first, 1), second === undefined ? null : load(second, 2), picture('play.png'), picture('net.png')])
  const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true })
  renderer.toneMapping = NeutralToneMapping
  renderer.toneMappingExposure = 1
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = PCFShadowMap
  const cabinet = new Cabinet({ play, net }, other ? [1, 2] : [1])
  play.close()
  net.close()
  return new ThreeHands(renderer, cabinet, person, other)
}
