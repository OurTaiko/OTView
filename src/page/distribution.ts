// What `catalog.ts` needs of the website's `kit/distribution.ts`: two functions that join a path
// to a root. The website's file also asks the site which mirror a visitor reads and has React
// hooks, neither of which this page has. (vite.config.ts gives the website's don3d sources this
// file in place of theirs.)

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
