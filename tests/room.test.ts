// What the cabinet stands in (src/hands/room.ts).

import { BoxGeometry, Group, Mesh, MeshStandardMaterial } from 'three'
import { describe, expect, it } from 'vitest'
import { roomOf } from '../src/hands/room'

function hall(): Group {
  const model = new Group()
  for (const name of ['walls', 'island']) model.add(Object.assign(new Mesh(new BoxGeometry(), new MeshStandardMaterial()), { name }))
  return model
}

describe('a room of the page', () => {
  it('is put where it says, without what it says, and takes shadows', () => {
    const room = roomOf(hall(), { at: [-1, 0, 2], without: ['island'] })
    expect(room.position.toArray()).toEqual([-1, 0, 2])
    expect(room.children.map(({ name, receiveShadow }) => [name, receiveShadow])).toEqual([['walls', true]])
  })

  it('says which part it does not have', () => {
    expect(() => roomOf(hall(), { without: ['stairs'] })).toThrow(/no part named stairs/)
  })
})
