// Pictures to judge the models by: the cabinet as the player draws it, and each of its two models,
// side by side from the same places.

import { AmbientLight, Color, DirectionalLight, NeutralToneMapping, PMREMGenerator, PerspectiveCamera, Scene, Vector3, WebGLRenderer, type Object3D } from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import type { Marks } from '../../src/hands/art'
import { Cabinet } from '../../src/hands/cabinet'

const [WIDTH, HEIGHT] = [760, 900]
const VIEWS: Record<string, [from: Vector3, to: Vector3, view: number]> = {
  front: [new Vector3(0, 1.45, 3.4), new Vector3(0, 1.12, 0), 42],
  aslant: [new Vector3(2.1, 1.7, 2.3), new Vector3(0, 1.08, -0.3), 42],
  back: [new Vector3(-1.9, 1.7, -3.2), new Vector3(0, 1.08, -0.3), 42],
  drum: [new Vector3(-0.75, 1.6, 0.75), new Vector3(-0.3, 0.92, -0.15), 48],
  desk: [new Vector3(0.05, 1.5, 0.7), new Vector3(0.05, 0.75, -0.3), 50],
  far: [new Vector3(1.6, 1.6, 7), new Vector3(0, 1.1, 0), 20],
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
  const shown: Object3D[] = [new Cabinet(marks, []).view, await load('cabinet.glb'), await load('cabinet_far.glb')]
  const camera = new PerspectiveCamera(42, WIDTH / HEIGHT, 0.05, 20)
  for (const [name, [from, to, view]] of Object.entries(VIEWS)) {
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
    yield { name: `cabinet-${name}.png`, data: await new Promise<Blob>((done) => sheet.toBlob((blob) => done(blob as Blob))) }
  }
}
