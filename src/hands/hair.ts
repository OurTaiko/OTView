// The hair of the person who plays, where their model has bones for it (`hair_…`): each lock stirs a
// little, its tip after its root, whatever is played. It is no simulation (that is cloth.ts, for
// what a model says hangs) but a sum of waves of the time.

import type { Bone, Object3D } from 'three'

export const HAIR = 'hair_'
/** How far a bone turns to the front and back, slowly and with a quicker ripple, and to the sides; radians, a second. */
const SWAY = { far: 0.008, fast: 1.9 }
const RIPPLE = { far: 0.003, fast: 4.1 }
const ASIDE = { far: 0.006, fast: 1.25 }
/** The locks about the face, which would go into it, do so less. */
const FRINGE = { names: /前髪|横髪|もみあげ/, much: 0.35 }
/** How far behind the bone above it each is. */
const BEHIND = 0.55

/** Any phase, but always the same for a name. */
function phaseOf(name: string): number {
  let hash = 0
  for (const letter of name) hash = (hash * 31 + letter.charCodeAt(0)) >>> 0
  return ((hash % 1000) / 1000) * Math.PI * 2
}

export class Hair {
  private readonly bones: { bone: Bone; phase: number; much: number }[]

  /** `bones`: the model's hair, unturned at rest; `who`: which of two people it is. */
  constructor(bones: readonly Bone[], who = 0) {
    const all = new Set<Object3D>(bones)
    this.bones = bones.map((bone) => {
      let root: Object3D = bone
      let depth = 0
      for (; root.parent && all.has(root.parent); root = root.parent) depth++
      return { bone, phase: phaseOf(root.name) + who * 2 + depth * BEHIND, much: FRINGE.names.test(bone.name) ? FRINGE.much : 1 }
    })
  }

  pose(time: number): void {
    for (const { bone, phase, much } of this.bones)
      bone.rotation.set(
        (Math.sin(time * SWAY.fast + phase) * SWAY.far + Math.sin(time * RIPPLE.fast + phase * 1.7) * RIPPLE.far) * much,
        0,
        Math.sin(time * ASIDE.fast + phase * 0.7) * ASIDE.far * much,
      )
  }
}
