// The virtual hands' camera (src/hands/camera.ts): the views' own places, the free camera moved
// from them, and whether the cabinet's screen (src/hands/cabinet.ts) is seen, which it is only drawn for.

import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { handsViews } from '../src/engine/hands'
import { screenBox } from '../src/hands/cabinet'
import { HandsCamera } from '../src/hands/camera'
import { drums } from '../src/hands/drum'

const facing = ({ camera }: HandsCamera) => camera.getWorldDirection(new Vector3())
const middle = screenBox.getCenter(new Vector3())

/** A camera straight before the screen, level, so far from it. */
function beforeScreen(away: number): HandsCamera {
  const hands = new HandsCamera()
  hands.camera.position.copy(middle).setZ(middle.z + away)
  hands.camera.rotation.set(0, 0, 0)
  hands.move({})
  return hands
}

describe('the free camera', () => {
  it('goes where it looks, and to its own right', () => {
    for (const view of handsViews) {
      const hands = new HandsCamera()
      hands.setView(view, false)
      const from = hands.camera.position.clone()
      const ahead = facing(hands)
      hands.move({ forward: 0.2 })
      expect(hands.camera.position.distanceTo(from.clone().addScaledVector(ahead, 0.2))).toBeCloseTo(0, 9)
      hands.setView(view, false)
      hands.move({ right: 0.2 })
      const side = hands.camera.position.clone().sub(from)
      expect(side.y).toBeCloseTo(0, 9)
      expect(side.dot(ahead)).toBeCloseTo(0, 9)
      expect(side.clone().cross(ahead).y).toBeGreaterThan(0)
    }
  })

  it('goes straight up and down whichever way it looks', () => {
    const hands = new HandsCamera()
    hands.move({ yaw: 1, pitch: -0.6 })
    const from = hands.camera.position.clone()
    hands.move({ up: 0.2 })
    expect(hands.camera.position.distanceTo(from.add(new Vector3(0, 0.2, 0)))).toBeCloseTo(0, 9)
  })

  it('turns without leaning or going over the top', () => {
    const hands = new HandsCamera()
    for (let i = 0; i < 40; i++) hands.move({ yaw: 0.3, pitch: 0.2 })
    const right = new Vector3(1, 0, 0).applyQuaternion(hands.camera.quaternion)
    expect(right.y).toBeCloseTo(0, 9)
    expect(facing(hands).y).toBeLessThan(1)
    expect(new Vector3(0, 1, 0).applyQuaternion(hands.camera.quaternion).y).toBeGreaterThan(0)
  })

  it('looks as its view does again from where it stands, and goes back with the view', () => {
    const hands = new HandsCamera()
    hands.setView('side', false)
    const [place, ahead, fov] = [hands.camera.position.clone(), facing(hands), hands.camera.fov]
    hands.move({ forward: 0.5, right: 0.3, yaw: 1, pitch: -0.4, zoom: 25 })
    const stands = hands.camera.position.clone()
    hands.aim()
    expect(hands.camera.position.equals(stands)).toBe(true)
    expect(facing(hands).distanceTo(ahead)).toBeCloseTo(0, 9)
    expect(hands.camera.fov).toBe(fov)
    hands.setView('side', false)
    expect(hands.camera.position.equals(place)).toBe(true)
  })

  it('stays in the room and within its widths', () => {
    const hands = new HandsCamera()
    hands.move({ pitch: -9, zoom: 999 })
    hands.move({ forward: 100 })
    expect(hands.camera.position.y).toBeGreaterThan(0)
    expect(hands.camera.fov).toBe(120)
    hands.move({ zoom: -999 })
    expect(hands.camera.fov).toBe(10)
  })

  it('is in the head until it has left it, whichever way it looks', () => {
    const hands = new HandsCamera()
    expect(hands.inHead).toBe(true)
    hands.move({ yaw: 1 })
    expect(hands.inHead).toBe(true)
    hands.move({ forward: 0.4 })
    expect(hands.inHead).toBe(false)
    hands.move({ forward: -0.4 })
    expect(hands.inHead).toBe(true)
  })
})

describe("the 2P seat's views", () => {
  it('are the 1P seat\'s in a mirror, but for those of everyone', () => {
    for (const view of handsViews)
      for (const close of [false, true]) {
        const [one, two] = [new HandsCamera(), new HandsCamera()]
        one.setView(view, close, 1, true)
        two.setView(view, close, 2, true)
        const over = view === 'cabinet' || view === 'behind' ? 1 : -1
        const mirrored = (v: Vector3) => v.setX(v.x * over)
        expect(two.camera.position.distanceTo(mirrored(one.camera.position.clone())), `${view} ${close}`).toBeCloseTo(0, 9)
        expect(facing(two).distanceTo(mirrored(facing(one))), `${view} ${close}`).toBeCloseTo(0, 9)
        expect(two.camera.fov).toBe(one.camera.fov)
        expect(two.sees(screenBox)).toBe(one.sees(screenBox))
      }
  })

  it('are what the free camera is turned and put back to', () => {
    const hands = new HandsCamera()
    hands.setView('side', false, 2)
    const [place, ahead] = [hands.camera.position.clone(), facing(hands)]
    hands.move({ forward: 0.5, right: 0.3, yaw: 1 })
    hands.aim()
    expect(facing(hands).distanceTo(ahead)).toBeCloseTo(0, 9)
    hands.setView('side', false, 2)
    expect(hands.camera.position.equals(place)).toBe(true)
  })
})

describe('the views of a person', () => {
  const people = ['face', 'profile'] as const

  it('are from before them, by where their eyes are', () => {
    for (const view of people)
      for (const eyes of [{ up: 1.2, away: 0.45 }, { up: 1.6, away: 0.6 }]) {
        const hands = new HandsCamera({ 1: eyes })
        hands.setView(view, false)
        const at = drums[1].before(0, eyes.up, eyes.away)
        const to = at.clone().sub(hands.camera.position)
        expect(to.angleTo(facing(hands)), view).toBeLessThan(0.3)
        // The person faces the drum: the camera has to be on that side of them.
        expect(to.dot(drums[1].before(0, 0, 1).sub(drums[1].before(0, 0, 0))), view).toBeGreaterThan(0.5)
      }
  })

  it('and of their hands are not hidden by whoever is at the other drum', () => {
    for (const view of [...people, 'hands'] as const) {
      const hands = new HandsCamera()
      hands.setView(view, false, 1, true)
      const from = hands.camera.position
      const other = drums[2].before(0, 0, 0.55)
      // As far as their own person, and no further.
      const far = from.distanceTo(drums[1].before(0, from.y, 0.5))
      for (let on = 0; on < far; on += 0.02) {
        const point = from.clone().addScaledVector(facing(hands), on).setY(0)
        expect(point.distanceTo(other), view).toBeGreaterThan(0.35)
      }
    }
  })
})

describe("the cabinet's screen", () => {
  it('is seen in every view towards it but the small one from the player\'s eyes', () => {
    const away = ['face', 'profile', 'hands']
    for (const view of handsViews)
      for (const close of [false, true]) {
        const hands = new HandsCamera()
        for (const two of [false, true]) {
          hands.setView(view, close, 1, two)
          expect(hands.sees(screenBox), `${view} ${close} ${two}`).toBe(!(view === 'player' && close) && !away.includes(view))
        }
      }
  })

  it('is seen when its lower edge is not', () => {
    const near = beforeScreen(0.6)
    near.move({ pitch: 0.15 })
    expect(near.sees(screenBox)).toBe(true)
    const narrow = beforeScreen(1.2)
    narrow.move({ zoom: -999 })
    expect(narrow.sees(screenBox)).toBe(true)
  })

  it('is not seen from behind it or with the back to it', () => {
    expect(beforeScreen(-0.5).sees(screenBox)).toBe(false)
    const away = beforeScreen(1)
    away.move({ yaw: Math.PI })
    expect(away.sees(screenBox)).toBe(false)
  })
})
