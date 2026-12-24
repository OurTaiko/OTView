// The arcade cabinet, built here from its photographs and to the drawings in its service manual
// (1.62 × 0.96 × 2.3 m over all): two drums lying back on carved cradles on a red and white chest,
// a desk for the player's card between them, the screen behind between two paper lamps, and the
// cut-out boards around it. Not a copy: the shapes are the cabinet's, what is printed on it is ours
// (art.ts).

import {
  Box3,
  type BufferGeometry,
  BoxGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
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
  SphereGeometry,
  SRGBColorSpace,
  type Texture,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
} from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { DESIGN_H, DESIGN_W, LANE_HEIGHT, LANE_TOP, layouts } from '../engine/layout'
import type { Seat } from '../engine/seat'
import {
  cardArt,
  chestArt,
  clothArt,
  deskArt,
  flankArt,
  glowArt,
  housingArt,
  lacquerArt,
  lampArt,
  nameArt,
  readerArt,
  sideArt,
  signArt,
  skinArt,
  slopeArt,
  speakerArt,
  touchArt,
  voiceArt,
  type CutOut,
  type Marks,
} from './art'
import { FACE_RADIUS, RIM_RADIUS, STICK_LENGTH, STICK_RADIUS, TILT, drums, landing, type Drum } from './drum'
import { FULL, along, extrude, laid, mirrored, ribbon, sheet, slab, solid, turned, type Detail, type Point } from './shapes'

const CHEST_TOP = 0.6
const CHEST_BOTTOM = 0.07
const CHEST_FRONT = 0
const CHEST_BACK = -0.8
/** The chest's plan: round corners before, cut ones behind. */
const CHEST = mirrored([
  ...along((path) => {
    path.moveTo(0, CHEST_FRONT)
    path.lineTo(0.523, CHEST_FRONT)
    path.bezierCurveTo(0.58, CHEST_FRONT, 0.624, -0.05, 0.624, -0.112)
    path.lineTo(0.624, -0.61)
  }, 16),
  [0.435, CHEST_BACK],
  [0, CHEST_BACK],
])
/** Its top swells out under each drum. */
const TOP = mirrored([
  ...along((path) => {
    path.moveTo(0, 0.016)
    path.lineTo(0.091, 0.016)
    path.bezierCurveTo(0.14, 0.016, 0.14, 0.081, 0.2, 0.081)
    path.bezierCurveTo(0.26, 0.081, 0.42, 0.044, 0.5, 0.016)
    path.bezierCurveTo(0.605, -0.02, 0.637, -0.045, 0.637, -0.13)
    path.lineTo(0.637, -0.615)
  }, 16),
  [0.442, -0.81],
  [0, -0.81],
])
/** The housing the screen is in, and the slope under it, which leans back from its foot. */
const HOUSING = { front: -0.569, bottom: 1.055, top: 1.702 }
const SLOPE = { front: -0.5, bottom: 0.662, back: -0.643, top: HOUSING.bottom }
/** The screen: 32 inches, 16:9. */
export const SCREEN = { width: 0.708, height: 0.398, y: 1.34, z: -0.552 }

/** How deep a drum is behind its face, and its widest. */
const DRUM_DEPTH = 0.43
const BELLY = 0.256

/** How long a struck place is lit. */
export const GLOW = 0.16

type Lit = { material: MeshBasicMaterial; strength: number }
type At = readonly [number, number, number]

export class Cabinet {
  readonly view = new Group()
  /** The struck places of each played drum by the game's key: left ka, left don, right don, right ka. */
  private readonly lit: Lit[][] = []
  /** What the sticks in the right drum's pocket are made of. */
  private readonly waiting: Material[] = []
  private readonly lamps: MeshStandardMaterial
  private readonly screen: MeshBasicMaterial
  private picture: CanvasTexture | null = null
  private readonly owned = new Set<{ dispose(): void }>()
  private readonly white = this.paint(0xf1ede5, 0.45)
  private readonly red = this.paint(0xc92f22, 0.32)
  private readonly dark = this.paint(0x1b1a1d, 0.5)
  private readonly gold = this.paint(0xd9a63a, 0.35, 0.5)
  private readonly steel = this.paint(0x9a9ca2, 0.35, 0.8)

  /**
   * `seats`: whose drums are played, and light up. With `parts` it is left in its parts, for
   * tools/cabinet to make models of; what a model has as a mesh of its own has that one's name,
   * or is of a material that has it.
   */
  constructor(marks: Marks, seats: readonly Seat[], private readonly detail: Detail = FULL, parts = false) {
    const lamp = this.own(lampArt())
    this.lamps = this.own(new MeshStandardMaterial({ map: lamp, emissiveMap: lamp, emissive: 0xffffff, emissiveIntensity: 0.62, roughness: 0.5, side: DoubleSide }))
    this.lamps.name = 'lamps'
    // Dark until the lane's picture comes.
    this.screen = this.own(new MeshBasicMaterial({ color: 0x15100e, toneMapped: false }))
    this.chest(marks)
    this.desk(marks)
    this.housing()
    this.boards(marks)
    const drumParts = this.drumParts()
    for (const drum of [drums[1], drums[2]]) {
      this.pocket(drum.side)
      this.drum(drum, drumParts)
    }
    if (!parts) this.join()
    for (const seat of seats) this.glows(drums[seat])
  }

  /** Of the segments something round has here, those it has in this detail. */
  private round(segments: number, least = 3): number {
    return Math.max(least, Math.round(segments * this.detail.round))
  }

  private own<T extends { dispose(): void }>(thing: T): T {
    this.owned.add(thing)
    return thing
  }

  private paint(color: number, roughness = 0.6, metalness = 0): MeshStandardMaterial {
    return this.own(new MeshStandardMaterial({ color, roughness, metalness }))
  }

  private printed(map: Texture, roughness = 0.5): MeshStandardMaterial {
    return this.own(new MeshStandardMaterial({ map: this.own(map), roughness }))
  }

  private add(geometry: BufferGeometry, material: Material | Material[], [x, y, z]: At = [0, 0, 0], to: Group = this.view): Mesh {
    const mesh = new Mesh(this.own(geometry), material)
    mesh.position.set(x, y, z)
    mesh.castShadow = mesh.receiveShadow = true
    to.add(mesh)
    return mesh
  }

  /** Nothing of it moves: what is of one material is made one mesh, to be drawn at once. */
  private join(): void {
    this.view.updateMatrixWorld(true)
    const alike = new Map<string, Mesh<BufferGeometry, Material>[]>()
    this.view.traverse((part) => {
      if (!(part instanceof Mesh) || part instanceof InstancedMesh || Array.isArray(part.material)) return
      const kind = `${part.material.uuid} ${part.castShadow}`
      alike.set(kind, [...(alike.get(kind) ?? []), part])
    })
    for (const parts of alike.values()) {
      if (parts.length < 2) continue
      const pieces = parts.map((part) => {
        const piece = part.geometry.clone().applyMatrix4(part.matrixWorld)
        if (!piece.index) piece.setIndex(Array.from({ length: piece.getAttribute('position').count }, (_, i) => i))
        return piece
      })
      const whole = this.add(mergeGeometries(pieces), parts[0].material)
      whole.castShadow = parts[0].castShadow
      for (const piece of pieces) piece.dispose()
      for (const part of parts) {
        part.removeFromParent()
        part.geometry.dispose()
        this.owned.delete(part.geometry)
      }
    }
  }

  private chest(marks: Marks): void {
    const { white, red, dark, steel, detail } = this
    this.add(slab(CHEST, CHEST_BOTTOM - 0.012, CHEST_TOP - CHEST_BOTTOM, 0, detail), white)
    // What is printed goes round the front from corner to corner.
    const front = CHEST.filter(([, z]) => z > -0.115).map(([x, z]): Point => [x * 1.0025, z + 0.0015])
    const start = front.findIndex(([x], i) => x > 0 && (front[i + 1]?.[0] ?? 0) < 0)
    // (the outline starts in the middle: from the left corner on)
    this.add(sheet([...front.slice(start + 1), ...front.slice(0, start + 1)], CHEST_BOTTOM, CHEST_TOP - 0.014), this.printed(chestArt(marks), 0.42))
    for (const side of [-1, 1]) {
      const flank = this.add(new PlaneGeometry(0.46, CHEST_TOP - 0.014 - CHEST_BOTTOM), this.printed(flankArt(side < 0 ? marks.play : marks.net, side < 0 ? '#c9303f' : '#2f7fb8'), 0.42), [
        side * 0.6255,
        (CHEST_TOP - 0.014 + CHEST_BOTTOM) / 2,
        -0.361,
      ])
      flank.rotation.y = (side * Math.PI) / 2
    }
    // The top: a red lip round dark wood.
    this.add(slab(TOP, CHEST_TOP - 0.024, 0.03, 0.013, detail), red)
    const wood = deskArt()
    this.add(laid(extrude(TOP.map(([x, z]): Point => [x * 0.985, -z * 0.985 - 0.004]), 0.001, 0, detail)).rotateX(-Math.PI / 2), this.printed(wood, 0.7), [0, CHEST_TOP + 0.0062, 0])

    // The small screen that takes a card, and the slot under it.
    const touch = new Group()
    touch.position.set(0, CHEST_TOP - 0.092, CHEST_FRONT + 0.024)
    touch.rotation.x = -0.12
    this.add(extrude(rounded(0.176, 0.112, 0.008), 0.026, 0.005, detail), dark, [0, 0, -0.013], touch)
    const shining = this.own(new MeshStandardMaterial({ map: this.own(touchArt()), emissive: 0xffffff, emissiveIntensity: 0.55, roughness: 0.25 }))
    shining.emissiveMap = shining.map
    shining.name = 'lamps'
    this.add(new PlaneGeometry(0.158, 0.094), shining, [0, 0.002, 0.0186], touch)
    this.view.add(touch)
    this.add(extrude(rounded(0.112, 0.022, 0.004), 0.012, 0.003, detail), dark, [0, CHEST_TOP - 0.182, CHEST_FRONT + 0.002])
    this.add(new BoxGeometry(0.086, 0.004, 0.002), steel, [0, CHEST_TOP - 0.182, CHEST_FRONT + 0.0175])

    // Castors, turned a little each its own way.
    for (const x of [-0.396, 0.396]) {
      for (const z of [-0.085, -0.72]) {
        const castor = new Group()
        castor.position.set(x, 0, z)
        castor.rotation.y = 0.5 + x * z
        castor.scale.setScalar(CHEST_BOTTOM / 0.084)
        this.add(new CylinderGeometry(0.037, 0.037, 0.028, this.round(24, 5)), dark, [0, 0.037, 0], castor).rotation.z = Math.PI / 2
        this.add(new CylinderGeometry(0.017, 0.017, 0.032, this.round(16, 5)), steel, [0, 0.037, 0], castor).rotation.z = Math.PI / 2
        for (const side of [-1, 1]) this.add(new BoxGeometry(0.004, 0.05, 0.034), steel, [side * 0.02, 0.054, 0], castor)
        this.add(new BoxGeometry(0.06, 0.006, 0.06), steel, [0, 0.081, 0], castor)
        this.view.add(castor)
      }
    }
  }

  /** Between the drums: where a card is laid, the speaker over it and the reader behind. */
  private desk(marks: Marks): void {
    const { red, gold, dark, detail } = this
    const top = CHEST_TOP + 0.007
    this.add(slab([[-0.12, -0.19], [0.12, -0.19], [0.12, -0.066], [0.09, -0.017], [-0.09, -0.017], [-0.12, -0.066]], top, 0.014, 0.003, detail), red)
    const card = this.add(laid(extrude([[-0.085, 0.187], [0.085, 0.187], [0.085, 0.023], [-0.085, 0.023]], 0.0006, 0, detail)), this.printed(cardArt(marks), 0.3), [0, top + 0.0142, 0])
    card.rotation.x = -Math.PI / 2
    // Both lean back, one before the other, on one body.
    const lean = 0.67
    this.add(solid([[-0.197, top], [-0.197, 0.615], [-0.322, 0.768], [-0.393, 0.849], [-0.4, 0.845], [-0.4, top]], 0.17, 0, detail), red)
    const plate = (width: number, height: number, art: Texture, edge: Material, y: number, z: number) => {
      const group = new Group()
      group.position.set(0, y, z)
      group.rotation.x = -lean
      const shape = arched(width, height, 0.045)
      this.add(extrude(shape, 0.014, 0.004, detail), edge, [0, 0, -0.014], group)
      const face = laid(extrude(arched(width - 0.006, height - 0.004, 0.043), 0.0006, 0, detail))
      this.add(face, this.printed(art, 0.32), [0, 0, 0.0042], group)
      this.view.add(group)
      return group
    }
    const voice = plate(0.2, 0.2, voiceArt(), red, 0.627, -0.181)
    this.add(new TorusGeometry(0.061, 0.003, this.round(8), this.round(40, 8)), dark, [0, 0.1085, 0.005], voice)
    plate(0.18, 0.148, readerArt(), gold, 0.745, -0.285)
  }

  private housing(): void {
    const { white, dark, gold, steel, detail } = this
    this.add(
      solid([[SLOPE.front, CHEST_TOP], [SLOPE.front, SLOPE.bottom], [SLOPE.back, SLOPE.top], [SLOPE.back, HOUSING.bottom + 0.01], [CHEST_BACK, HOUSING.bottom + 0.01], [CHEST_BACK, CHEST_TOP]], 0.87, 0, detail),
      white,
    )
    const rise = SLOPE.top - SLOPE.bottom
    const run = SLOPE.front - SLOPE.back
    const slope = this.add(new PlaneGeometry(0.866, Math.hypot(rise, run)), this.printed(slopeArt(), 0.45), [0, (SLOPE.top + SLOPE.bottom) / 2 + 0.001, (SLOPE.front + SLOPE.back) / 2 + 0.0015])
    slope.rotation.x = -Math.atan2(run, rise)
    // Its shoulders stand back, for the lamps before them.
    const shoulder = HOUSING.front - 0.115
    this.add(
      slab([[-0.435, HOUSING.front], [0.435, HOUSING.front], [0.435, shoulder], [0.635, shoulder], [0.635, -0.72], [0.56, CHEST_BACK], [-0.56, CHEST_BACK], [-0.635, -0.72], [-0.635, shoulder], [-0.435, shoulder]], HOUSING.bottom, HOUSING.top - HOUSING.bottom, 0, detail),
      white,
    )
    this.add(new PlaneGeometry(0.87, HOUSING.top - HOUSING.bottom), this.printed(housingArt(), 0.45), [0, (HOUSING.top + HOUSING.bottom) / 2, HOUSING.front + 0.001])

    // The screen in its frame, and the camera over it.
    this.add(extrude(rounded(SCREEN.width + 0.07, SCREEN.height + 0.07, 0.014), 0.012, 0.004, detail), gold, [0, SCREEN.y, SCREEN.z - 0.018])
    this.add(extrude(rounded(SCREEN.width + 0.05, SCREEN.height + 0.05, 0.01), 0.014, 0.004, detail), dark, [0, SCREEN.y, SCREEN.z - 0.014])
    const glass = this.add(new PlaneGeometry(SCREEN.width, SCREEN.height), this.screen, [0, SCREEN.y, SCREEN.z + 0.006])
    glass.name = 'screen'
    glass.castShadow = glass.receiveShadow = false
    this.add(new CylinderGeometry(0.016, 0.019, 0.014, this.round(24, 5)), dark, [0, SCREEN.y + 0.271, HOUSING.front + 0.007]).rotation.x = Math.PI / 2
    this.add(new CylinderGeometry(0.008, 0.008, 0.004, this.round(20, 5)), steel, [0, SCREEN.y + 0.271, HOUSING.front + 0.015]).rotation.x = Math.PI / 2

    // The lamps: half round, folded like a paper lantern.
    const folds = 24
    const [bottom, top] = [HOUSING.bottom + 0.018, HOUSING.top - 0.018]
    // A fold is its crease and its bulge at least; in less detail than that the paper is smooth.
    const steps = this.round(6, 0)
    const rows = steps > 1 ? folds * steps : 1
    const profile: Vector2[] = []
    for (let i = 0; i <= rows; i++) profile.push(new Vector2(steps > 1 ? 0.088 + 0.008 * Math.sqrt(Math.abs(Math.sin((i * Math.PI) / steps))) : 0.095, bottom + ((top - bottom) * i) / rows))
    const lamp = this.own(new LatheGeometry(profile, this.round(28, 6), -Math.PI / 2, Math.PI))
    const uv = lamp.getAttribute('uv')
    for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) * folds)
    for (const side of [-1, 1]) {
      const mesh = this.add(lamp, this.lamps, [side * 0.53, 0, shoulder])
      mesh.scale.z = 1.24
      mesh.castShadow = false
      for (const y of [bottom - 0.004, top + 0.004]) this.add(new CylinderGeometry(0.099, 0.099, 0.012, this.round(32, 6), 1, false, -Math.PI / 2, Math.PI), white, [side * 0.53, y, shoulder]).scale.z = 1.24
    }
  }

  private boards(marks: Marks): void {
    const { white, dark, steel, detail } = this
    const board = ({ texture, outline }: CutOut, width: number, height: number, at: At) => {
      const shape = outline.map(([x, y]): Point => [(x - 0.5) * width, y * height])
      const mesh = this.add(laid(extrude(shape, 0.012, 0.0015, detail), [-width / 2, 0], [width / 2, height]), [this.printed(texture, 0.38), white], at)
      mesh.castShadow = false
      return mesh
    }
    for (const side of [-1, 1]) board(sideArt(side > 0, marks), 0.454, 0.83, [side * 0.583, 0.992, HOUSING.front + 0.012])
    // The sign leans over the player.
    board(signArt(marks), 1.26, 0.489, [0, 1.84, HOUSING.front + 0.078]).rotation.x = 0.17

    // The name leans forward under the sign, bowed like a scroll.
    const bow: Point[] = []
    for (let i = 0; i <= 16; i++) bow.push([0.21 * (1 - Math.cos((i / 16) * 1.2)) * 1.05, 0.275 * (i / 16) ** 0.9])
    const name = this.add(sheet(bow.map(([z, y]): Point => [y, z]), -0.435, 0.435), this.printed(nameArt(), 0.4), [0, 1.68, HOUSING.front - 0.06])
    // (a sheet stands: laid on its side, its length goes up and its picture is turned with it)
    const { position, uv } = name.geometry.attributes
    for (let i = 0; i < position.count; i++) {
      const [y, x, z] = [position.getX(i), position.getY(i), position.getZ(i)]
      position.setXYZ(i, x, y, z)
      const [u, v] = [uv.getX(i), uv.getY(i)]
      uv.setXY(i, v, u)
    }
    name.geometry.setIndex([...(name.geometry.index?.array ?? [])].reverse())
    name.geometry.computeVertexNormals()
    for (const side of [-1, 1]) this.add(new CylinderGeometry(0.009, 0.009, 0.42, this.round(12, 5)), steel, [side * 0.42, HOUSING.top + 0.2, HOUSING.front - 0.05])

    // The sound drums on the housing's shoulders.
    const barrel: Point[] = []
    const bulge = this.round(14, 4)
    for (let i = 0; i <= bulge; i++) barrel.push([0.084 + 0.018 * Math.sin((i / bulge) * Math.PI) ** 0.8, -0.17 + (i / bulge) * 0.15])
    const [skin, holes] = [this.paint(0xe9e6e0, 0.6), this.printed(speakerArt(), 0.6)]
    for (const side of [-1, 1]) {
      const drum = new Group()
      this.add(turned(barrel, this.round(40, 8), detail), this.red, [0, 0, 0], drum)
      this.add(turned([[0.087, -0.03], [0.0885, -0.004], [0.083, 0.004], [0.078, 0.005], [0, 0.005]], this.round(40, 8), detail), skin, [0, 0, 0], drum)
      this.add(new CircleGeometry(0.077, this.round(40, 8)), holes, [0, 0.0056, 0], drum).rotation.x = -Math.PI / 2
      this.add(new CircleGeometry(0.084, this.round(32, 8)), dark, [0, -0.169, 0], drum).rotation.x = Math.PI / 2
      drum.position.set(side * 0.5, 1.8, HOUSING.front + 0.055)
      drum.rotation.set(Math.PI / 2 + 0.16, 0, side * -0.06)
      this.view.add(drum)
      this.add(new BoxGeometry(0.085, 0.045, 0.12), dark, [side * 0.5, HOUSING.top + 0.005, HOUSING.front - 0.05])
    }
  }

  /** The pocket the sticks wait in, hung over the chest's edge. Whoever plays has theirs in hand. */
  private pocket(side: number): void {
    const { detail } = this
    const x = 0.395
    // It hangs square to the edge, which runs askew there. From here on, z is out from the edge.
    const i = TOP.findIndex(([at]) => at > x)
    const [[ax, az], [bx, bz]] = [TOP[i - 1], TOP[i]]
    const pocket = new Group()
    pocket.position.set(side * x, 0, az + ((x - ax) / (bx - ax)) * (bz - az) + 0.013)
    pocket.rotation.y = side * Math.atan2(az - bz, bx - ax)
    this.view.add(pocket)
    const cloth = (across: number, up: number) => {
      const map = clothArt()
      map.repeat.set(across, up)
      return this.printed(map, 0.55)
    }
    const [grain, hem] = [cloth(50, 50), this.paint(0xc4402f, 0.6)]
    const edge = CHEST_TOP + 0.0075
    const strap: Point[] = [[-0.045, edge], [-0.018, edge], [-0.003, edge - 0.006], [0.003, edge - 0.018], [0.001, edge - 0.032], [-0.012, edge - 0.09], [-0.02, edge - 0.17]]
    this.add(ribbon(strap, 0.078, 0.003, detail), grain, [0, 0, 0], pocket)
    for (const at of [-0.0415, 0.0415]) this.add(ribbon(strap, 0.007, 0.0045, detail), hem, [at, 0, 0], pocket)
    const bag: Point[] = []
    const bottom = this.round(8, 2)
    for (let i = 0; i <= bottom; i++) bag.push([0.041 * Math.sin((i / bottom) * (Math.PI / 2)), 0.03 * (1 - Math.cos((i / bottom) * (Math.PI / 2)))])
    bag.push([0.044, 0.215])
    const cup = cloth(14, 50)
    cup.side = DoubleSide
    const [foot, z] = [0.245, 0.026]
    const sack = turned(bag, this.round(32, 8), detail)
    // The cloth's grain is as big all the way up.
    const [at, uv] = [sack.getAttribute('position'), sack.getAttribute('uv')]
    for (let i = 0; i < uv.count; i++) uv.setY(i, at.getY(i))
    this.add(sack, cup, [0, foot, z], pocket)
    this.add(new TorusGeometry(0.044, 0.004, this.round(8), this.round(32, 8)), hem, [0, foot + 0.215, z], pocket).rotation.x = Math.PI / 2
    if (side < 0) return
    const [wood, grip, cord] = [this.paint(0xdcae6c, 0.55), this.paint(0x2743b8, 0.5), this.paint(0x9a5a2c, 0.8)]
    this.waiting.push(wood, grip, cord)
    for (const material of this.waiting) material.name = 'sticks'
    for (const [i, dx] of [-0.0145, 0.0145].entries()) {
      const stick = new Group()
      this.add(new CylinderGeometry(STICK_RADIUS, STICK_RADIUS, STICK_LENGTH, this.round(14, 5)), grip, [0, 0, 0], stick)
      this.add(new CylinderGeometry(STICK_RADIUS * 1.08, STICK_RADIUS * 1.08, 0.045, this.round(14, 5)), wood, [0, STICK_LENGTH / 2, 0], stick)
      this.add(new SphereGeometry(STICK_RADIUS * 1.08, this.round(14, 5), this.round(8)), wood, [0, STICK_LENGTH / 2 + 0.0225, 0], stick)
      stick.position.set(dx, foot + 0.02 + STICK_LENGTH / 2, z + 0.006)
      stick.rotation.set(0.05, 0, -dx * 1.6)
      pocket.add(stick)
      // The cord it is tied with, hanging before the pocket.
      const [head, low] = [foot + STICK_LENGTH + 0.02, foot + 0.06 + i * 0.05]
      const loop = new CatmullRomCurve3([[dx, head, 0.024], [dx * 1.5, head - 0.08, 0.038], [dx * 1.9, low + 0.06, 0.052], [0, low, 0.054], [-dx * 1.2, low + 0.07, 0.052], [-dx * 0.9, head - 0.09, 0.04], [-dx * 0.2, head - 0.02, 0.026]].map(([a, b, c]) => new Vector3(a, b, z + c)))
      this.add(new TubeGeometry(loop, this.round(60), 0.0024, this.round(6)), cord, [0, 0, 0], pocket)
    }
  }

  /** What the two drums and their cradles are both made of. */
  private drumParts() {
    const { detail } = this
    // Out of the face is up, as what is turned is turned about y.
    const rim: Point[] = [[RIM_RADIUS - 0.004, -0.074], [RIM_RADIUS + 0.0035, -0.07], [RIM_RADIUS + 0.003, -0.034], [RIM_RADIUS + 0.0005, -0.03]]
    // (it is what is seen most, and never made very coarse)
    const round = this.round(96, 22)
    const over = this.round(8, 2)
    for (let i = over; i >= 0; i--) {
      const a = (i / over) * (Math.PI / 2)
      rim.push([FACE_RADIUS + (RIM_RADIUS - FACE_RADIUS) * Math.sin(a), -0.022 * (1 - Math.cos(a))])
    }
    // (on under the face, for no crack between the two)
    rim.push([FACE_RADIUS - 0.01, -0.001])
    const barrel: Point[] = [[0.2, -DRUM_DEPTH - 0.004]]
    const staves = this.round(24, 5)
    for (let i = 0; i <= staves; i++) {
      const u = i / staves
      barrel.push([0.211 + (0.222 - 0.211) * u + (BELLY - 0.2165) * Math.sin(u * Math.PI) ** 0.85, -DRUM_DEPTH + u * (DRUM_DEPTH - 0.055)])
    }
    const hide = this.printed(skinArt(), 0.72)

    // The cradle: the drum lies in its upper edge, which is the cut through the barrel where its
    // back stands. Its foot and shoulders are carved.
    const at = -0.02
    const lift = drums[1].centre.y + at * Math.tan(TILT) - CHEST_TOP
    const bed = (x: number) => lift - (BELLY / Math.cos(TILT)) * Math.sqrt(1 - (x / BELLY) ** 2) - 0.003
    const half: Point[] = []
    for (let i = 0; i <= 12; i++) half.push([(i / 12) * 0.186, bed((i / 12) * 0.186)])
    half.push(
      ...along((path) => {
        const [x, y] = [0.186, bed(0.186)]
        path.moveTo(x + 0.004, y + 0.008)
        path.bezierCurveTo(x + 0.02, y + 0.014, x + 0.032, y - 0.004, x + 0.024, y - 0.024)
        path.bezierCurveTo(x + 0.034, y - 0.06, x - 0.004, y - 0.086, x - 0.034, y - 0.092)
        path.bezierCurveTo(x - 0.06, y - 0.1, x - 0.068, 0.062, x - 0.056, 0.05)
        path.bezierCurveTo(x - 0.03, 0.05, x - 0.022, 0.034, x + 0.002, 0.034)
        path.bezierCurveTo(x + 0.02, 0.034, x + 0.026, 0.022, x + 0.026, 0)
        path.lineTo(0.09, 0)
        path.quadraticCurveTo(0.05, 0.012, 0, 0.012)
      }, 10),
    )
    return {
      face: this.own(new CircleGeometry(FACE_RADIUS, round)),
      rim: this.own(turned(rim, round, detail)),
      barrel: this.own(turned(barrel, round, detail)),
      cradle: this.own(extrude(mirrored(half), 0.03, 0.006, detail)),
      hide,
      leather: this.paint(0xe9e0ce, 0.7),
      wood: this.printed(lacquerArt(), 0.3),
      carved: this.paint(0xa9552c, 0.55),
      worked: this.paint(0x8c4120, 0.6),
      // How far up the carving goes: with the drum it is under.
      raise: bed(0) - 0.06,
      iron: this.paint(0x17161a, 0.38, 0.55),
      at,
    }
  }

  private drum({ side, face: faces, centre, turn: turned }: Drum, parts: ReturnType<Cabinet['drumParts']>): void {
    const { iron, carved, worked, raise } = parts
    const { detail } = this
    const drum = new Group()
    drum.applyMatrix4(new Matrix4().multiplyMatrices(faces, new Matrix4().makeRotationX(Math.PI / 2)))
    const seat = side < 0 ? 1 : 2
    const skin = this.add(parts.face, parts.hide, [0, 0, 0], drum)
    skin.name = `skin_${seat}p`
    skin.rotation.x = -Math.PI / 2
    this.add(parts.rim, parts.leather, [0, 0, 0], drum).name = `rim_${seat}p`
    this.add(parts.barrel, parts.wood, [0, 0, 0], drum)
    this.add(new CircleGeometry(0.2, this.round(48, 8)), this.dark, [0, -DRUM_DEPTH - 0.004, 0], drum).rotation.x = Math.PI / 2
    // The cord the skin is drawn down with, and the tacks under it.
    this.add(new TorusGeometry(RIM_RADIUS + 0.002, 0.0028, this.round(8), this.round(96, 8)), parts.leather, [0, -0.032, 0], drum).rotation.x = Math.PI / 2
    const count = 44
    const tacks = new InstancedMesh(this.own(new SphereGeometry(0.0072, this.round(12, 5), this.round(8))), iron, count)
    const place = new Matrix4()
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2
      tacks.setMatrixAt(i, place.makeTranslation(Math.cos(a) * (RIM_RADIUS + 0.0022), -0.052, Math.sin(a) * (RIM_RADIUS + 0.0022)))
    }
    drum.add(tacks)
    // The ring handles at its sides: a plate, a flower on it, the ring through its heart.
    for (const x of [-1, 1]) {
      const handle = new Group()
      handle.position.set(x * (BELLY - 0.004), -0.225, 0)
      // (turned for its ring to hang down)
      handle.rotation.set(0, (x * Math.PI) / 2, (-x * Math.PI) / 4)
      this.add(extrude(rounded(0.108, 0.108, 0.006), 0.008, 0.002, detail), iron, [0, 0, 0], handle)
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2
        this.add(new SphereGeometry(0.0135, this.round(12, 5), this.round(8)), iron, [Math.cos(a) * 0.0235, Math.sin(a) * 0.0235, 0.012], handle).scale.z = 0.55
      }
      this.add(new SphereGeometry(0.0125, this.round(16, 5), this.round(10)), iron, [0, 0, 0.017], handle)
      this.add(new TorusGeometry(0.026, 0.0042, this.round(10), this.round(32, 8)), iron, [0, -0.024, 0.024], handle).rotation.x = -0.18
      drum.add(handle)
    }
    this.view.add(drum)

    // What it lies on is turned as it is.
    const bench = new Group()
    bench.position.x = centre.x
    bench.rotation.y = turned
    const cradle = new Group()
    cradle.position.set(0, CHEST_TOP + 0.007, parts.at)
    this.add(parts.cradle, carved, [0, 0, 0.006], cradle)
    // Its carving: a boss in the middle, a scroll to either side.
    const face = 0.043
    const boss = this.add(new CylinderGeometry(0.0235, 0.0255, 0.008, this.round(36, 5)), carved, [0, 0.042 + raise, face], cradle)
    boss.rotation.x = Math.PI / 2
    for (const [r, thick] of [[0.0245, 0.0026], [0.0165, 0.002]]) this.add(new TorusGeometry(r, thick, this.round(8), this.round(36, 8)), worked, [0, 0.042 + raise, face + 0.0035], cradle)
    for (const turn of [-1, 1]) {
      const scroll: Vector3[] = []
      for (let i = 0; i <= 22; i++) {
        const a = i * 0.42
        const r = 0.021 * (1 - i / 26)
        scroll.push(new Vector3(turn * (0.168 - Math.cos(a) * r), 0.128 + Math.sin(a) * r, face - 0.0005))
      }
      const stem = [[0.034, 0.03], [0.06, 0.024], [0.092, 0.036], [0.116, 0.07], [0.138, 0.098]].map(([x, y]) => new Vector3(turn * x, y, face - 0.0005))
      this.add(new TubeGeometry(new CatmullRomCurve3([...stem, ...scroll]), this.round(90), 0.0032, this.round(6)), worked, [0, raise, 0], cradle)
      const leaf = [[0.034, 0.054], [0.054, 0.062], [0.066, 0.05], [0.06, 0.04]].map(([x, y]) => new Vector3(turn * x, y, face - 0.0005))
      this.add(new TubeGeometry(new CatmullRomCurve3(leaf), this.round(24), 0.0028, this.round(6)), worked, [0, raise, 0], cradle)
    }
    bench.add(cradle)
    this.view.add(bench)
    // The iron rest its back leans on.
    const rest = CHEST_TOP + 0.006
    this.add(solid([[-0.25, rest], [-0.3, 0.688], [-0.332, 0.729], [-0.371, 0.7], [-0.371, rest]], 0.17, 0.003, detail), this.dark, [0, 0, 0], bench)
  }

  /** The light on a drum's struck places: spots on the skin, arcs along the rim. */
  private glows({ face }: Drum): void {
    const skin = new Group()
    skin.applyMatrix4(face)
    this.view.add(skin)
    const lit: Lit[] = []
    this.lit.push(lit)
    const spot = this.own(glowArt())
    const at = new Vector3()
    for (const key of [0, 1, 2, 3]) {
      const hand = key >= 2 ? 1 : 0
      const rim = key === 0 || key === 3
      const material = this.own(
        new MeshBasicMaterial({ color: rim ? 0x2f9dff : 0xff3a1c, map: rim ? null : spot, transparent: true, opacity: 0, depthWrite: false, toneMapped: false }),
      )
      material.visible = false
      // The rim's arc is the upper quarter of its side.
      const middle = hand ? Math.PI / 4 : (Math.PI * 3) / 4
      const mesh = new Mesh(this.own(rim ? new RingGeometry(FACE_RADIUS - 0.012, RIM_RADIUS + 0.012, 40, 1, middle - 0.62, 1.24) : new PlaneGeometry(0.24, 0.24)), material)
      if (!rim) mesh.position.copy(landing({ rim, n: 0, arm: 1 }, hand, at)).setZ(0)
      mesh.position.z = 0.0025
      mesh.renderOrder = 2
      skin.add(mesh)
      lit.push({ material, strength: rim ? 0.95 : 0.85 })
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

  /** Whether the right drum's sticks wait in their pocket: nobody has them in hand. */
  set sticksWait(on: boolean) {
    for (const material of this.waiting) material.visible = on
  }

  /** `since`: for each played drum, the seconds since each key was last pressed, by the game's numbers. */
  light(since: readonly (readonly number[])[]): void {
    let red = 0
    let blue = 0
    this.lit.forEach((lit, drum) =>
      lit.forEach(({ material, strength }, key) => {
        const seconds = since[drum][key]
        const left = seconds >= 0 && seconds < GLOW ? (1 - seconds / GLOW) ** 1.5 : 0
        material.visible = left > 0
        material.opacity = left * strength
        if (key === 0 || key === 3) blue = Math.max(blue, left)
        else red = Math.max(red, left)
      }),
    )
    // The lamps beside the screen take on the colour too, faintly.
    this.lamps.emissive.copy(WHITE).lerp(RED, red * 0.6).lerp(BLUE, blue * 0.6)
  }

  dispose(): void {
    this.picture?.dispose()
    for (const thing of this.owned) thing.dispose()
    this.view.traverse((part) => {
      if (part instanceof InstancedMesh) part.dispose()
    })
  }
}

/** A rectangle about the middle with round corners. */
const rounded = (width: number, height: number, r: number): Point[] => {
  const [x, y] = [width / 2, height / 2]
  return mirrored([
    [0, y],
    ...along((path) => {
      path.moveTo(x - r, y)
      path.quadraticCurveTo(x, y, x, y - r)
      path.lineTo(x, r - y)
      path.quadraticCurveTo(x, -y, x - r, -y)
    }, 6),
    [0, -y],
  ])
}

/** A plate standing on y = 0, round at its upper corners. */
const arched = (width: number, height: number, r: number): Point[] =>
  mirrored([
    [0, height],
    ...along((path) => {
      path.moveTo(width / 2 - r, height)
      path.quadraticCurveTo(width / 2, height, width / 2, height - r)
      path.lineTo(width / 2, 0)
    }, 10),
    [0, 0],
  ])

const WHITE = new Color(0xffffff)
const RED = new Color(0xff5a3a)
const BLUE = new Color(0x58b4ff)

/** Where the screen's picture is. */
export const screenBox = new Box3().setFromCenterAndSize(new Vector3(0, SCREEN.y, SCREEN.z), new Vector3(SCREEN.width, SCREEN.height, 0))

/** The middle of a seat's lane on the screen, so far along it: `x` in the picture's own 1920. */
export function onLane(seat: Seat, x: number, into = new Vector3()): Vector3 {
  const y = LANE_TOP + layouts[seat].down + LANE_HEIGHT / 2
  return into.set((x / DESIGN_W - 0.5) * SCREEN.width, SCREEN.y + (0.5 - y / DESIGN_H) * SCREEN.height, SCREEN.z)
}
