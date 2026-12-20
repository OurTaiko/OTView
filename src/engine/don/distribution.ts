// Stands in for the website's `kit/distribution.ts` when its 3D Don sources are bundled here.
// `don3d/catalog.ts` imports `../distribution` for two functions that join a path to a root; the
// real file also asks the site which mirror a visitor reads and has React hooks, neither of which
// this player has. vite.config.ts sends that one import here (see the plugin it needs in the
// hand-over note); nothing in this player imports this file by itself.

/** The two roots a file can be read from; here both are the same. */
export type FileRoot = { baseUrl: string; canonicalBaseUrl: string }

export const canonicalBaseUrl = 'https://distrib.ourtaiko.org/'

// A path as the API gives it: relative to the root, never starting with a slash.
const clean = (path: string) => path.replace(/^\/+/, '')

/** The address of the file at `path` on the visitor's root; empty when there is no file. */
export function fileUrl(path: string | null | undefined, source: Pick<FileRoot, 'baseUrl'>): string {
  return path ? source.baseUrl + clean(path) : ''
}

/** The address of the file at `path` on the canonical root; empty when there is no file. */
export function canonicalFileUrl(
  path: string | null | undefined,
  source: Pick<FileRoot, 'canonicalBaseUrl'> = { canonicalBaseUrl },
): string {
  return path ? source.canonicalBaseUrl + clean(path) : ''
}
