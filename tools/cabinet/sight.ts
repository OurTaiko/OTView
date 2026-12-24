// Which triangles of a model can be seen at all: each is drawn in a colour of its own from many
// places around it, and what no picture has is inside it or under it.

import { BufferAttribute, BufferGeometry, Mesh, PerspectiveCamera, Scene, ShaderMaterial, Vector3, WebGLRenderTarget, type WebGLRenderer } from 'three'

const SIZE = 1024

/** A place eyes can be in, and what they look at from there. */
export type Look = [from: Vector3, to: Vector3]

/** Those of someone in the hall. */
export function* cabinetLooks(): Generator<Look> {
  const targets = [new Vector3(0, 0.45, -0.3), new Vector3(-0.4, 0.95, -0.1), new Vector3(0.4, 0.95, -0.1), new Vector3(0, 1.35, -0.6), new Vector3(0, 2, -0.6)]
  // All around, near and further off, from the knee to over the sign.
  for (const [radius, around] of [[1.35, 28], [2.4, 20]]) {
    for (const height of [0.25, 0.8, 1.3, 1.8, 2.4, 3.2]) {
      for (let i = 0; i < around; i++) {
        const angle = ((i + height) / around) * Math.PI * 2
        for (const target of targets) yield [new Vector3(Math.sin(angle) * radius, height, Math.cos(angle) * radius - 0.35), target]
      }
    }
  }
  // Over the drums and into the gaps between them, as a camera behind the players may be.
  for (const x of [-0.9, -0.5, -0.15, 0.15, 0.5, 0.9]) for (const y of [0.9, 1.3, 1.7]) for (const z of [0.25, 0.6]) for (const target of targets) yield [new Vector3(x, y, z), target]
}

/** Those around a person of any height, standing at the origin. */
export function* personLooks(): Generator<Look> {
  for (const height of [0.03, 0.4, 0.8, 1.2, 1.6, 2]) {
    for (let i = 0; i < 24; i++) {
      const angle = ((i + height) / 24) * Math.PI * 2
      const from = new Vector3(Math.sin(angle), height, Math.cos(angle)).multiply(new Vector3(0.9, 1, 0.9))
      for (const at of [0.15, 0.6, 1.05, 1.5]) yield [from, new Vector3(0, at, 0)]
    }
  }
}

/** For each geometry (not indexed), whether each of its triangles is seen. */
export function seen(renderer: WebGLRenderer, geometries: readonly BufferGeometry[], looks: Iterable<Look>): Uint8Array[] {
  const count = geometries.reduce((sum, geometry) => sum + geometry.getAttribute('position').count, 0)
  const position = new Float32Array(count * 3)
  const id = new Uint8Array(count * 4)
  let at = 0
  for (const geometry of geometries) {
    const { array } = geometry.getAttribute('position')
    position.set(array, at * 3)
    at += array.length / 3
  }
  for (let i = 0; i < count; i++) {
    const triangle = Math.floor(i / 3) + 1
    id.set([triangle & 255, (triangle >> 8) & 255, triangle >> 16, 255], i * 4)
  }
  const all = new BufferGeometry()
  all.setAttribute('position', new BufferAttribute(position, 3))
  all.setAttribute('id', new BufferAttribute(id, 4, true))
  const material = new ShaderMaterial({
    vertexShader: 'attribute vec4 id; varying vec4 which; void main() { which = id; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'varying vec4 which; void main() { gl_FragColor = which; }',
  })
  const scene = new Scene()
  const mesh = new Mesh(all, material)
  mesh.frustumCulled = false
  scene.add(mesh)
  const target = new WebGLRenderTarget(SIZE, SIZE)
  const camera = new PerspectiveCamera(70, 1, 0.05, 8)
  const pixels = new Uint8Array(SIZE * SIZE * 4)
  const words = new Uint32Array(pixels.buffer)
  const found = new Uint8Array(count / 3 + 1)
  renderer.setClearColor(0, 1)
  renderer.setRenderTarget(target)
  for (const [from, to] of looks) {
    camera.position.copy(from)
    camera.lookAt(to)
    renderer.render(scene, camera)
    renderer.readRenderTargetPixels(target, 0, 0, SIZE, SIZE, pixels)
    for (const word of words) found[word & 0xffffff] = 1
  }
  renderer.setRenderTarget(null)
  for (const thing of [target, all, material]) thing.dispose()
  let start = 1
  return geometries.map((geometry) => {
    const triangles = geometry.getAttribute('position').count / 3
    start += triangles
    return found.slice(start - triangles, start)
  })
}
