// This page's Don: the website's, from OurTaikoNet's checkout beside this one (web/src/kit/don3d,
// `@don3d` here), made as a page of the website would make it and handed to the player. three.js
// comes with it, so the page only fetches this once the lane is up.

import { createDonRenderer } from '@don3d/renderer'
import { donFrame, type Don } from '../engine/don'
import type { Seat } from '../engine/seat'
import { chooseLook, defaultCatalogUrl, defaultRoot, fetchCatalog, rootAt, type DonLookChoice } from './look'

/**
 * Fetches the catalog and starts loading the model; the player shows the Don once it can be drawn.
 * Rejects if the catalog cannot be had, or there is no WebGL for the Don's own canvas.
 */
export async function makeDon(choice: DonLookChoice = {}, seat: Seat = 1): Promise<Don> {
  const catalog = await fetchCatalog(defaultCatalogUrl)
  const renderer = createDonRenderer(document.createElement('canvas'), {
    catalog,
    root: rootAt(defaultRoot),
    frame: donFrame,
    // what the player asks of a Don: drawn when it says, on a canvas it can read afterwards
    externalClock: true,
    preserveDrawingBuffer: true,
  })
  void renderer
    .setLook(chooseLook(choice, catalog, seat))
    .then(() => {
      const error = renderer.state.error
      if (error) throw error
    })
    .catch((error: unknown) => console.warn('The 3D Don could not be loaded; the play goes on without it.', error))
  return renderer
}
