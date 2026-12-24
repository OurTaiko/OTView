// Pictures to judge the models by: the cabinet as the player draws it, and each of its two models,
// side by side from the same places.

import { AmbientLight, Color, DirectionalLight, NeutralToneMapping, PMREMGenerator, PerspectiveCamera, Scene, Vector3, WebGLRenderer, type Object3D } from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import type { Marks } from '../../src/hands/art'
import { Cabinet } from '../../src/hands/cabinet'
import { drums } from '../../src/hands/drum'
import { strokesOf } from '../../src/hands/motion'
import { Person } from '../../src/hands/person'

const [WIDTH, HEIGHT] = [760, 900]
const VIEWS: Record<string, [from: Vector3, to: Vector3, view: number]> = {
  front: [new Vector3(0, 1.45, 3.4), new Vector3(0, 1.12, 0), 42],
  aslant: [new Vector3(2.1, 1.7, 2.3), new Vector3(0, 1.08, -0.3), 42],
  back: [new Vector3(-1.9, 1.7, -3.2), new Vector3(0, 1.08, -0.3), 42],
  drum: [new Vector3(-0.75, 1.6, 0.75), new Vector3(-0.3, 0.92, -0.15), 48],
  desk: [new Vector3(0.05, 1.5, 0.7), new Vector3(0.05, 0.75, -0.3), 50],
  far: [new Vector3(1.6, 1.6, 7), new Vector3(0, 1.1, 0), 20],
}

/** Of the person: from the feet's place, by the side they stand at. */
const PEOPLE: typeof VIEWS = {
  front: [new Vector3(0, 1.3, -3), new Vector3(0, 0.86, 0), 36],
  aslant: [new Vector3(1.9, 1.5, -2.2), new Vector3(0, 0.86, 0), 36],
  back: [new Vector3(-1.2, 1.5, 2.7), new Vector3(0, 0.86, 0), 36],
  face: [new Vector3(0.3, 1.6, -0.75), new Vector3(0, 1.5, 0), 32],
}
const DRUMMING: typeof VIEWS = {
  drumming: [new Vector3(1.35, 1.75, 1.3), new Vector3(-0.35, 1, 0.2), 42],
  hands: [new Vector3(-0.75, 1.5, -0.55), new Vector3(-0.45, 1.08, 0.25), 40],
}

export async function* shotsOf(marks: Marks): AsyncGenerator<{ name: string; data: Blob }> {
  const renderer = new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
  renderer.setSize(WIDTH, HEIGHT)
  renderer.toneMapping = NeutralToneMapping
  const scene = new Scene()
  scene.background = new Color(0x77747c)
  scene.environment = new PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture
  scene.environmentIntensity = 0.5
  const sun = new DirectionalLight(0xffffff, 1.6)
  sun.position.set(-1, 3, 2.5)
  scene.add(sun, new AmbientLight(0xffffff, 0.4))
  const load = async (file: string) => (await new GLTFLoader().loadAsync(`/made/${file}`)).scene
  const camera = new PerspectiveCamera(42, WIDTH / HEIGHT, 0.05, 20)
  const sheets = async function* (kind: string, views: typeof VIEWS, shown: readonly Object3D[]) {
  for (const [name, [from, to, view]] of Object.entries(views)) {
    const sheet = document.createElement('canvas')
    sheet.width = WIDTH * shown.length
    sheet.height = HEIGHT
    for (const [i, model] of shown.entries()) {
      scene.add(model)
      camera.position.copy(from)
      camera.fov = view
      camera.updateProjectionMatrix()
      camera.lookAt(to)
      renderer.render(scene, camera)
      sheet.getContext('2d')?.drawImage(renderer.domElement, i * WIDTH, 0)
      model.removeFromParent()
    }
    yield { name: `${kind}-${name}.png`, data: await new Promise<Blob>((done) => sheet.toBlob((blob) => done(blob as Blob))) }
  }
  }
  yield* sheets('cabinet', VIEWS, [new Cabinet(marks, []).view, await load('cabinet.glb'), await load('cabinet_far.glb')])
  const people = async () => [(await new GLTFLoader().loadAsync('/hands/player.glb')).scene, await load('player_low.glb')]
  yield* sheets('person', PEOPLE, await people())
  const strokes = strokesOf([{ time: 1, key: 1 }, { time: 1.3, key: 2 }, { time: 1.6, key: 1 }])
  const drumming = (await people()).map((model) => {
    const person = new Person(model, drums[1])
    person.pose(strokes, 1.17)
    return person.view
  })
  yield* sheets('person', DRUMMING, drumming)
}
