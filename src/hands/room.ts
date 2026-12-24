// What the cabinet stands in: a model the page gives (hands/README.md), or a bare floor.

import { CircleGeometry, Mesh, MeshStandardMaterial, type Material, type Object3D, Texture } from 'three'
import type { RemoteFile } from '../engine/downloads'

export type Room = {
  /** A .glb with all it needs in it, in metres. The cabinet stands in the middle of the floor, its screen towards +z. */
  model: RemoteFile
  /** Where the model's origin goes, so that the cabinet comes to stand where it should; the middle of the floor unless given. */
  at?: readonly [number, number, number]
  /** The names of the parts to leave out, such as what is where the cabinet goes. */
  without?: readonly string[]
}

export function emptyRoom(): Object3D {
  const floor = new Mesh(new CircleGeometry(9, 48), new MeshStandardMaterial({ color: 0x514a58, roughness: 0.6 }))
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  return floor
}

export function roomOf(model: Object3D, { at = [0, 0, 0], without = [] }: Omit<Room, 'model'>): Object3D {
  for (const name of without) {
    const part = model.getObjectByName(name)
    if (!part) throw new Error(`The room has no part named ${name}.`)
    part.removeFromParent()
    disposeOf(part)
  }
  model.position.set(...at)
  model.traverse((part) => void (part.receiveShadow = true))
  return model
}

/** Lets go of what the graphics card holds of a model and its pictures. */
export function disposeOf(model: Object3D): void {
  model.traverse((part) => {
    if (!(part instanceof Mesh)) return
    part.geometry.dispose()
    for (const material of [part.material].flat() as Material[]) {
      for (const value of Object.values(material)) if (value instanceof Texture) value.dispose()
      material.dispose()
    }
  })
}
