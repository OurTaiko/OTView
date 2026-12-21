// The arcade cabinet, built here from its photographs and its published size (1.27 m wide, 0.97 m
// deep, 2.06 m tall): two drums lying back on their stands on a red and white chest, the screen
// behind them between two bars of light, and the cut-out boards around it. Not a copy: the
// proportions are the cabinet's, what is printed on it is ours (art.ts).

import {
  type BufferGeometry,
  BoxGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  LatheGeometry,
  type Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  RingGeometry,
  Shape,
  SphereGeometry,
  SRGBColorSpace,
  type Texture,
  TorusGeometry,
  Vector2,
  Vector3,
} from 'three'
import { chestArt, consoleArt, glowArt, lacquerArt, panelArt, sideArt, signArt, speakerArt, type Marks } from './art'
import { DRUM_X, FACE_RADIUS, RIM_RADIUS, STICK_LENGTH, STICK_RADIUS, centre, faceMatrix, landing } from './drum'

const WIDTH = 1.27
const CHEST_TOP = 0.56
const CHEST_FRONT = 0.03
const CHEST_BACK = -0.8
/** The screen: 32 inches, 16:9. */
const SCREEN = { width: 0.708, height: 0.398, y: 1.385, z: -0.555 }

/** How long a struck place is lit. */
const GLOW = 0.16

const extrude = (shape: Shape, depth: number, bevel = 0) =>
  new ExtrudeGeometry(shape, { depth, curveSegments: 20, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3 })

/** The texture laid over a flat shape's bounding box, whatever the shape. */
function laid(geometry: BufferGeometry): BufferGeometry {
  geometry.computeBoundingBox()
  const box = geometry.boundingBox
  if (!box) return geometry
  const at = geometry.getAttribute('position')
  const uv: number[] = []
  for (let i = 0; i < at.count; i++) uv.push((at.getX(i) - box.min.x) / (box.max.x - box.min.x), (at.getY(i) - box.min.y) / (box.max.y - box.min.y))
  return geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2))
}

function roundedBox(width: number, depth: number, r: number): Shape {
  const [x, y] = [width / 2, depth]
  const shape = new Shape()
  shape.moveTo(-x, y)
  shape.lineTo(-x, r)
  shape.quadraticCurveTo(-x, 0, -x + r, 0)
  shape.lineTo(x - r, 0)
  shape.quadraticCurveTo(x, 0, x, r)
  shape.lineTo(x, y)
  shape.closePath()
  return shape
}

/** A cut-out like a cloud: round lobes along a path of points. */
function cloud(points: readonly (readonly [number, number])[]): Shape {
  const shape = new Shape()
  shape.moveTo(points[0][0], points[0][1])
  for (let i = 1; i <= points.length; i++) {
    const [ax, ay] = points[i - 1]
    const [bx, by] = points[i % points.length]
    // Each lobe bulges to the outside of the path, which runs clockwise.
    const [dx, dy] = [bx - ax, by - ay]
    const out = 0.42
    shape.bezierCurveTo(ax - dy * out, ay + dx * out, bx - dy * out, by + dx * out, bx, by)
  }
  return shape
}

type Lit = { material: MeshBasicMaterial; strength: number }

export class Cabinet {
  readonly view = new Group()
  /** Struck places of the left drum by the game's key: left ka, left don, right don, right ka. */
  private readonly lit: Lit[] = []
  private readonly bars: MeshStandardMaterial
  private readonly screen: MeshBasicMaterial
  private picture: CanvasTexture | null = null
  private readonly skin = new Group()
  private readonly owned = new Set<{ dispose(): void }>()

  constructor(marks: Marks) {
    const own = <T extends { dispose(): void }>(thing: T) => {
      this.owned.add(thing)
      return thing
    }
    const paint = (color: number, roughness = 0.6, metalness = 0) => own(new MeshStandardMaterial({ color, roughness, metalness }))
    const printed = (map: Texture, roughness = 0.5) => own(new MeshStandardMaterial({ map: own(map), roughness }))
    const add = (geometry: BufferGeometry, material: Material | Material[], x = 0, y = 0, z = 0, to: Group = this.view) => {
      const mesh = new Mesh(own(geometry), material)
      mesh.position.set(x, y, z)
      mesh.castShadow = mesh.receiveShadow = true
      to.add(mesh)
      return mesh
    }

    const white = paint(0xf3f0ea, 0.45)
    const red = paint(0xc8281c, 0.4)
    const dark = paint(0x1b1a1d, 0.5)
    const gold = paint(0xd9a63a, 0.35, 0.5)
    const steel = paint(0x9a9ca2, 0.35, 0.8)

    // ---- the chest ----
    const depth = CHEST_FRONT - CHEST_BACK
    const slab = (height: number, y: number, grow: number, material: Material) => {
      const mesh = add(extrude(roundedBox(WIDTH + grow * 2, depth + grow, 0.09), height), material, 0, y + height, CHEST_FRONT + grow)
      mesh.rotation.x = Math.PI / 2
      mesh.scale.y = -1
      return mesh
    }
    // (turned over by the scale: both sides are drawn)
    for (const material of [white, red, dark]) material.side = DoubleSide
    slab(CHEST_TOP - 0.13, 0.09, 0, white)
    slab(0.035, 0.075, 0.006, red)
    slab(0.045, CHEST_TOP - 0.045, 0.01, red)
    slab(0.006, CHEST_TOP, 0.002, dark)
    for (const [side, mark, colour] of [[-1, marks.play, '#e23d25'], [1, marks.net, '#5a3c9c']] as const) {
      add(new PlaneGeometry(0.44, 0.37), printed(chestArt(mark, colour)), side * 0.325, 0.3125, CHEST_FRONT + 0.002)
    }
    // The coin door between them.
    add(new BoxGeometry(0.17, 0.4, 0.012), white, 0, 0.31, CHEST_FRONT)
    add(new BoxGeometry(0.17, 0.004, 0.014), steel, 0, 0.29, CHEST_FRONT)
    add(new BoxGeometry(0.05, 0.12, 0.016), dark, 0.025, 0.41, CHEST_FRONT + 0.001)
    for (const y of [0.42, 0.2]) add(new CylinderGeometry(0.012, 0.012, 0.012, 16), steel, -0.045, y, CHEST_FRONT + 0.006).rotation.x = Math.PI / 2
    for (const x of [-0.5, 0.5]) for (const z of [CHEST_FRONT - 0.08, CHEST_BACK + 0.1]) add(new CylinderGeometry(0.038, 0.038, 0.03, 20), dark, x, 0.038, z).rotation.z = Math.PI / 2

    // The nets the sticks wait in, on the chest's front.
    const net = own(new MeshBasicMaterial({ color: 0xb8281e, wireframe: true, transparent: true, opacity: 0.55 }))
    for (const [x, colour] of [[-0.545, 0xe2b878], [0.1, 0x2f66b0]] as const) {
      const wood = paint(colour, 0.6)
      for (const [dx, dz] of [[-0.016, 0], [0.016, 0.004]]) add(new CylinderGeometry(STICK_RADIUS, STICK_RADIUS, STICK_LENGTH, 10), wood, x + dx, 0.34, CHEST_FRONT + 0.035 + dz)
      const bag = add(new CylinderGeometry(0.036, 0.034, 0.32, 14, 18, true), net, x, 0.31, CHEST_FRONT + 0.036)
      bag.castShadow = false
      add(new TorusGeometry(0.037, 0.0035, 8, 24), red, x, 0.47, CHEST_FRONT + 0.036).rotation.x = Math.PI / 2
    }

    // ---- the back: the screen's housing ----
    add(new BoxGeometry(0.86, 1.14, 0.22), [white, white, white, white, printed(panelArt()), white], 0, CHEST_TOP + 0.57, SCREEN.z - 0.125)
    add(new BoxGeometry(SCREEN.width + 0.075, SCREEN.height + 0.085, 0.024), red, 0, SCREEN.y, SCREEN.z - 0.013)
    add(new BoxGeometry(SCREEN.width + 0.02, SCREEN.height + 0.02, 0.008), dark, 0, SCREEN.y, SCREEN.z + 0.0005)
    // Dark until the lane's picture comes.
    this.screen = own(new MeshBasicMaterial({ color: 0x15100e, toneMapped: false }))
    const glass = add(new PlaneGeometry(SCREEN.width, SCREEN.height), this.screen, 0, SCREEN.y, SCREEN.z + 0.006)
    glass.castShadow = glass.receiveShadow = false
    // The camera over the screen.
    add(new CylinderGeometry(0.017, 0.017, 0.012, 24), dark, 0, SCREEN.y + 0.268, SCREEN.z - 0.012).rotation.x = Math.PI / 2

    this.bars = own(new MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.9, roughness: 0.4 }))
    for (const side of [-1, 1]) {
      const bar = add(new BoxGeometry(0.05, 0.86, 0.03), this.bars, side * 0.462, 1.33, SCREEN.z - 0.02)
      bar.castShadow = false
      add(new BoxGeometry(0.012, 0.9, 0.034), gold, side * 0.494, 1.33, SCREEN.z - 0.02)
    }

    // ---- the boards ----
    const board = (shape: Shape, art: Texture, x: number, y: number, z: number) => {
      const mesh = add(laid(extrude(shape, 0.012)), [printed(art, 0.42), white], x, y, z)
      mesh.castShadow = false
      return mesh
    }
    const sign = board(
      cloud([[-0.62, 0.02], [-0.7, 0.22], [-0.56, 0.4], [-0.34, 0.5], [-0.1, 0.56], [0.1, 0.56], [0.34, 0.5], [0.56, 0.4], [0.7, 0.22], [0.62, 0.02], [0.3, 0.0], [-0.3, 0.0]]),
      signArt(marks),
      0, 1.745, SCREEN.z - 0.01,
    )
    sign.scale.set(0.92, 0.88, 1)
    for (const side of [-1, 1]) {
      const outline: [number, number][] = [[0.02, 0.0], [0.1, -0.02], [0.24, 0.03], [0.31, 0.19], [0.32, 0.4], [0.31, 0.6], [0.24, 0.78], [0.02, 0.82]]
      // Clockwise on either side.
      const points = side > 0 ? [...outline].reverse() : outline.map(([x, y]) => [-x, y] as [number, number])
      board(cloud(points), sideArt(side > 0), side * 0.47, 0.9, SCREEN.z - 0.035)
      // The sound drums on the boards' shoulders.
      const drum = new Group()
      const body = own(new MeshStandardMaterial({ color: 0xf2eee6, roughness: 0.5 }))
      add(new CylinderGeometry(0.082, 0.095, 0.13, 32), body, 0, 0, 0, drum).rotation.x = Math.PI / 2
      add(new CircleGeometry(0.074, 32), printed(speakerArt(side > 0 ? '#3f9fa8' : '#d8552e')), 0, 0, 0.0665, drum)
      drum.position.set(side * 0.6, 1.665, SCREEN.z + 0.06)
      drum.rotation.set(0.25, side * -0.3, 0)
      this.view.add(drum)
    }

    // ---- between the drums ----
    const desk = add(new BoxGeometry(0.19, 0.3, 0.05), [red, red, red, red, printed(consoleArt()), red], 0, CHEST_TOP + 0.13, -0.24)
    desk.rotation.x = -0.75

    // ---- the drums ----
    this.drum(add, own, printed, dark, steel, -1)
    this.drum(add, own, printed, dark, steel, 1)
    this.glows(own)
    this.view.add(this.skin)
  }

  private drum(
    add: (geometry: BufferGeometry, material: Material, x?: number, y?: number, z?: number, to?: Group) => Mesh,
    own: <T extends { dispose(): void }>(thing: T) => T,
    printed: (map: Texture, roughness?: number) => MeshStandardMaterial,
    dark: Material,
    steel: Material,
    side: number,
  ): void {
    const drum = new Group()
    // The lathe turns about y; the drum's y is out of its face.
    drum.applyMatrix4(new Matrix4().multiplyMatrices(faceMatrix, new Matrix4().makeRotationX(Math.PI / 2)))
    if (side > 0) drum.position.x = DRUM_X
    const skin = own(new MeshStandardMaterial({ color: 0xe9d9b8, roughness: 0.75 }))
    const profile = [new Vector2(0, 0), new Vector2(FACE_RADIUS, 0)]
    for (let i = 1; i <= 8; i++) {
      const a = (i / 8) * (Math.PI / 2)
      profile.push(new Vector2(FACE_RADIUS + (RIM_RADIUS - FACE_RADIUS) * Math.sin(a), -0.022 * (1 - Math.cos(a))))
    }
    profile.push(new Vector2(RIM_RADIUS + 0.002, -0.066), new Vector2(RIM_RADIUS - 0.003, -0.07))
    // (a lathe's profile runs upwards for its faces to look out)
    add(new LatheGeometry(profile.reverse(), 72), skin, 0, 0, 0, drum)
    const body: Vector2[] = []
    for (let i = 0; i <= 20; i++) {
      const u = i / 20
      body.push(new Vector2(0.222 + 0.036 * Math.sin(u * Math.PI) ** 0.8, -0.4 + u * 0.35))
    }
    const wood = printed(lacquerArt(), 0.28)
    add(new LatheGeometry(body, 72), wood, 0, 0, 0, drum)
    add(new CircleGeometry(0.224, 48), dark, 0, -0.399, 0, drum).rotation.x = Math.PI / 2
    const tacks = new InstancedMesh(own(new SphereGeometry(0.0052, 10, 8)), dark, 56)
    const place = new Matrix4()
    for (let i = 0; i < 56; i++) {
      const a = (i / 56) * Math.PI * 2
      tacks.setMatrixAt(i, place.makeTranslation(Math.cos(a) * (RIM_RADIUS + 0.0015), -0.05, Math.sin(a) * (RIM_RADIUS + 0.0015)))
    }
    drum.add(tacks)
    // The ring handles at its sides.
    for (const x of [-1, 1]) {
      const plate = add(new BoxGeometry(0.016, 0.075, 0.07), dark, x * 0.256, -0.2, 0, drum)
      plate.castShadow = false
      add(new TorusGeometry(0.026, 0.005, 8, 24), steel, x * 0.268, -0.212, 0, drum).rotation.y = Math.PI / 2
    }
    this.view.add(drum)

    // The stand: two carved cradles across the drum.
    const cradle = new Shape()
    cradle.moveTo(-0.235, 0)
    cradle.bezierCurveTo(-0.215, 0.045, -0.255, 0.06, -0.245, 0.115)
    cradle.bezierCurveTo(-0.2, 0.125, -0.19, 0.1, -0.165, 0.092)
    cradle.quadraticCurveTo(0, 0.012, 0.165, 0.092)
    cradle.bezierCurveTo(0.19, 0.1, 0.2, 0.125, 0.245, 0.115)
    cradle.bezierCurveTo(0.255, 0.06, 0.215, 0.045, 0.235, 0)
    cradle.lineTo(0.1, 0)
    cradle.quadraticCurveTo(0, 0.026, -0.1, 0)
    cradle.closePath()
    const rust = own(new MeshStandardMaterial({ color: 0x8c3a20, roughness: 0.5 }))
    for (const [z, scale] of [[-0.075, 1], [-0.33, 0.8]] as const) {
      const stand = add(extrude(cradle, 0.045, 0.006), rust, side * DRUM_X, CHEST_TOP + 0.006, z)
      stand.scale.set(1, scale, 1)
    }
    for (const x of [-0.17, 0.17]) add(new BoxGeometry(0.05, 0.03, 0.3), rust, side * DRUM_X + x, CHEST_TOP + 0.02, -0.19)
  }

  /** The light on the struck places: spots on the skin, arcs along the rim. */
  private glows(own: <T extends { dispose(): void }>(thing: T) => T): void {
    this.skin.applyMatrix4(faceMatrix)
    const spot = own(glowArt())
    const at = new Vector3()
    for (const key of [0, 1, 2, 3]) {
      const hand = key >= 2 ? 1 : 0
      const rim = key === 0 || key === 3
      const material = own(
        new MeshBasicMaterial({ color: rim ? 0x2f9dff : 0xff3a1c, map: rim ? null : spot, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }),
      )
      material.visible = false
      // The rim's arc is the upper quarter of its side.
      const middle = hand ? Math.PI / 4 : (Math.PI * 3) / 4
      const mesh = new Mesh(own(rim ? new RingGeometry(FACE_RADIUS - 0.012, RIM_RADIUS + 0.012, 40, 1, middle - 0.62, 1.24) : new PlaneGeometry(0.24, 0.24)), material)
      if (!rim) mesh.position.copy(landing({ time: 0, rim, n: 0 }, hand, at)).setZ(0)
      mesh.position.z = 0.0025
      mesh.renderOrder = 2
      this.skin.add(mesh)
      this.lit.push({ material, strength: rim ? 0.95 : 0.85 })
    }
  }

  /** The lane's picture on the screen; null leaves what is there. */
  show(picture: HTMLCanvasElement | null): void {
    if (!picture) return
    // A texture keeps the size it was first sent with.
    const sized = this.picture?.userData as { width?: number; height?: number } | undefined
    if (!this.picture || this.picture.image !== picture || sized?.width !== picture.width || sized?.height !== picture.height) {
      this.picture?.dispose()
      this.picture = new CanvasTexture(picture)
      this.picture.colorSpace = SRGBColorSpace
      this.picture.anisotropy = 4
      this.picture.userData = { width: picture.width, height: picture.height }
      this.screen.map = this.picture
      this.screen.color.set(0xffffff)
      this.screen.needsUpdate = true
    }
    this.picture.needsUpdate = true
  }

  /** `since`: the seconds since each key was last pressed, by the game's numbers. */
  light(since: readonly number[]): void {
    let red = 0
    let blue = 0
    since.forEach((seconds, key) => {
      const left = seconds >= 0 && seconds < GLOW ? (1 - seconds / GLOW) ** 1.5 : 0
      const { material, strength } = this.lit[key]
      material.visible = left > 0
      material.opacity = left * strength
      if (key === 0 || key === 3) blue = Math.max(blue, left)
      else red = Math.max(red, left)
    })
    // The bars beside the screen take on the colour too, faintly.
    this.bars.emissive.copy(WHITE).lerp(RED, red * 0.6).lerp(BLUE, blue * 0.6)
  }

  dispose(): void {
    this.picture?.dispose()
    for (const thing of this.owned) thing.dispose()
    this.view.traverse((part) => {
      if (part instanceof InstancedMesh) part.dispose()
    })
  }
}

const WHITE = new Color(0xffffff)
const RED = new Color(0xff5a3a)
const BLUE = new Color(0x58b4ff)

/** The middle of the left drum's face. */
export const drumCentre = centre
export const screenCentre = new Vector3(0, SCREEN.y, SCREEN.z)
