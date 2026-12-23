// The catalog of what a Don can wear, and the look this page dresses it in.

import type { DonCatalog, DonLook, DonRoot } from '@don3d/catalog'
import type { Seat } from '../engine/seat'

/** Parts of a look by the catalog's ids, as the page's address gives them. */
export type DonLookChoice = {
  /** A whole costume; chosen, it is worn instead of a head and a body. */
  costume?: string
  head?: string
  body?: string
  /** The companion; none without it. */
  puchi?: string
  /** Makeup and the background the Don stands in. */
  paint?: string
  background?: string
  /** Body, face and rim as "#RRGGBB"; the seat's without them. */
  colors?: readonly string[]
}

export const defaultCatalogUrl = 'https://net.ourtaiko.org/api/v2/don/catalog'
export const defaultRoot = 'https://distrib.ourtaiko.org/'

/**
 * The catalog as the site's API answers it (public, readable from any origin). The website reads it
 * through its own API client (don3d/catalog-request.ts), which this page does not have.
 */
export async function fetchCatalog(url: string): Promise<DonCatalog> {
  const response = await fetch(url, { headers: { Accept: 'application/json' }, credentials: 'omit' })
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
  const answer = (await response.json()) as Partial<DonCatalog> | null
  const base = answer?.base
  const items = answer?.items
  if (!base?.animations?.path || !base.face?.path || !base.faceAnimations?.path || !Array.isArray(items?.cos) || !answer?.defaultColors?.p1)
    throw new Error(`${url}: not a Don catalog`)
  return answer as DonCatalog
}

/** Where the catalog's files are read: one root, with no mirror to try first. */
export function rootAt(address: string): DonRoot {
  const baseUrl = address.endsWith('/') ? address : address + '/'
  return { baseUrl, canonicalBaseUrl: baseUrl }
}

/** A part's number as an address gives it; null for anything else. */
function id(text: string | undefined): number | null {
  if (text === undefined || !/^\d{1,9}$/.test(text.trim())) return null
  return Number(text.trim())
}

/**
 * The look to draw. Nobody is signed in here, so it starts as a guest's: the game's
 * DonLook.Default(0) and the plain Don of the website, which is costume 0 (the Don itself) with no
 * companion, no makeup, no background, in its seat's colours (the catalog's defaultColors: null is
 * 1P's). `choice` replaces parts of it; a number the catalog does not have is the plain part
 * (resolveDonLook).
 */
export function chooseLook(choice: DonLookChoice, catalog: DonCatalog, seat: Seat): DonLook {
  const look: DonLook = { costume: true, cos: 0, head: 0, body: 0, puchi: 0, paint: 0, background: 0, colors: seat === 2 ? catalog.defaultColors.p2 : null }
  const costume = id(choice.costume)
  const head = id(choice.head)
  const body = id(choice.body)
  if (costume !== null) look.cos = costume
  else if (head !== null || body !== null) {
    // a head and a body are worn instead of a costume
    look.costume = false
    look.head = head ?? 0
    look.body = body ?? 0
  }
  look.puchi = id(choice.puchi) ?? 0
  look.paint = id(choice.paint) ?? 0
  look.background = id(choice.background) ?? 0
  const colors = (choice.colors ?? []).map((color) => /^#?([0-9a-f]{6})$/i.exec(color.trim())?.[1])
  const [bodyColor, faceColor, rimColor] = colors
  if (colors.length === 3 && bodyColor && faceColor && rimColor)
    look.colors = [`#${bodyColor.toUpperCase()}`, `#${faceColor.toUpperCase()}`, `#${rimColor.toUpperCase()}`]
  return look
}
