// What a person sees of themselves: their hands and forearms, which fade out towards the elbows. The
// rest of a body looks cut open from where its head would be, however it is cut; so it is left to
// its shadow. (And a model may have no skin under its sleeves, so nothing above the elbow is shown.)

import { BufferAttribute, BufferGeometry, type Bone, type Material, MathUtils, type SkinnedMesh, Vector3 } from 'three'

/** Between these parts of the way from the elbow to the wrist an arm comes into sight. */
const FADE = [0.05, 0.45] as const

/** An arm's bones at the joints; `sleeve`: the forearm's of a wide sleeve, if the model has one. */
export type ArmBones = { elbow: Bone; wrist: Bone; sleeve?: Bone }

/** A forearm at rest: its bones from the elbow on, and from where to where it goes. */
class Forearm {
  private readonly bones = new Set<Bone>()
  private readonly elbow: Vector3
  private readonly along: Vector3

  constructor({ elbow, wrist, sleeve }: ArmBones) {
    for (const from of [elbow, sleeve]) from?.traverse((bone) => this.bones.add(bone as Bone))
    this.elbow = elbow.getWorldPosition(new Vector3())
    this.along = wrist.getWorldPosition(new Vector3()).sub(this.elbow)
  }

  /** How much of a vertex goes with it. */
  holds({ geometry, skeleton }: SkinnedMesh, vertex: number): number {
    const { skinIndex, skinWeight } = geometry.attributes
    let held = 0
    for (let k = 0; k < 4; k++) if (this.bones.has(skeleton.bones[skinIndex.getComponent(vertex, k)])) held += skinWeight.getComponent(vertex, k)
    return held
  }

  /** How much of a place on it is seen. */
  shows(point: Vector3): number {
    return MathUtils.smoothstep(point.clone().sub(this.elbow).dot(this.along) / this.along.lengthSq(), ...FADE)
  }
}

/** The arms of a mesh as whoever has them sees them, in a mesh of their own; null where it has none. */
export function armsOf(mesh: SkinnedMesh, arms: readonly ArmBones[]): SkinnedMesh | null {
  const forearms = arms.map((arm) => new Forearm(arm))
  const { geometry } = mesh
  const { position, color } = geometry.attributes
  const shades = new Float32Array(position.count * 4)
  const point = new Vector3()
  for (let i = 0; i < position.count; i++) {
    const forearm = forearms.find((each) => each.holds(mesh, i) > 0.5)
    for (let k = 0; k < 3; k++) shades[i * 4 + k] = color ? color.getComponent(i, k) : 1
    if (forearm) shades[i * 4 + 3] = forearm.shows(mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld))
  }
  const seen = (vertex: number) => shades[vertex * 4 + 3] > 0
  const triangles: number[] = []
  const count = geometry.index?.count ?? position.count
  for (let i = 0; i + 2 < count; i += 3) {
    const corners = [i, i + 1, i + 2].map((at) => geometry.index?.getX(at) ?? at)
    if (corners.some(seen)) triangles.push(...corners)
  }
  if (!triangles.length) return null

  const part = mesh.clone()
  part.geometry = new BufferGeometry()
  for (const [name, attribute] of Object.entries(geometry.attributes)) part.geometry.setAttribute(name, attribute)
  part.geometry.setAttribute('color', new BufferAttribute(shades, 4))
  part.geometry.setIndex(triangles)
  // What is all but gone hides nothing behind it.
  part.material = Object.assign((mesh.material as Material).clone(), { vertexColors: true, transparent: true, depthWrite: true, alphaTest: 0.02 })
  return part
}
