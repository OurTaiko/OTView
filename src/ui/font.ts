// A font of the visitor's own for what the player writes over the lane, chosen in its settings:
// one their system has, or a font file. The file is read here and sent nowhere; the last one is
// kept in this browser (IndexedDB: it is too large for localStorage, where the choice itself is).

import type { Fonts } from '../engine/lettering'

const DATABASE = 'OTViewPlayer'
const STORE = 'fonts'
const KEY = 'own'

/** One font for everything that is written. */
export function fontsOf(family: string): Fonts {
  // As a CSS string, whatever is in the name.
  const name = `"${family.replace(/["\\]/g, '\\$&')}"`
  return { title: name, numbers: name, lyrics: name }
}

/** A font file's font, and the name the page writes in it by. */
export type OwnFont = { face: FontFace; family: string }

let read = 0

/**
 * Makes a font file's font one the page can write in. Rejects if it is none the browser can read.
 * Every file has a family of its own: what is measured in a font is remembered by its name.
 */
export async function readFont(data: ArrayBuffer): Promise<OwnFont> {
  const family = `OTView Own Font ${++read}`
  const face = await new FontFace(family, data).load()
  document.fonts.add(face)
  return { face, family }
}

type LocalFonts = { queryLocalFonts?: () => Promise<{ family: string }[]> }

/** Whether the browser can say which fonts the system has (Chromium, on a computer). */
export const canListFonts = (): boolean => typeof (window as LocalFonts).queryLocalFonts === 'function'

/** The families the system has, by name. The browser asks the visitor first; none if they say no. */
export async function systemFonts(): Promise<string[]> {
  const fonts = await (window as LocalFonts).queryLocalFonts?.().catch(() => [])
  return [...new Set((fonts ?? []).map((font) => font.family))].sort((a, b) => a.localeCompare(b))
}

/** Asks something of the store the font file is kept in. */
async function ask<T>(mode: IDBTransactionMode, request: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const opening = indexedDB.open(DATABASE, 1)
    opening.onupgradeneeded = () => opening.result.createObjectStore(STORE)
    opening.onsuccess = () => resolve(opening.result)
    opening.onerror = () => reject(opening.error)
  })
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(STORE, mode)
      const asked = request(transaction.objectStore(STORE))
      // Not the request's own success: what is written is only there once the transaction is done.
      transaction.oncomplete = () => resolve(asked.result)
      transaction.onerror = transaction.onabort = () => reject(transaction.error)
    })
  } finally {
    database.close()
  }
}

/** Keeps a font file for the next visit, in place of the one before. Rejects where the browser keeps nothing. */
export const keepFont = (data: ArrayBuffer): Promise<unknown> => ask('readwrite', (store) => store.put(data, KEY))

/** The font file that was kept; undefined if there is none. */
export const keptFont = (): Promise<ArrayBuffer | undefined> => ask('readonly', (store) => store.get(KEY) as IDBRequest<ArrayBuffer | undefined>)
