/** A route code ("O", "51A", "30") as opposed to a route name ("Broadway - Santa Clara"). */
const ROUTE_CODE_RE = /^[A-Z0-9]{1,4}$/

/**
 * Route codes must match as a whole code. Substring matching made the filter "O" match any line
 * containing the letter O — e.g. 511's "Dimond - Fruitvale - South Shore" (route 30) landed in the
 * Line O panel, as did alerts mentioning "Oakland". Route names still match as substrings.
 */
export function lineMatches(line: string, want: string): boolean {
  const W = want.toUpperCase().replace(/\s/g, '')
  if (!W) return true
  if (ROUTE_CODE_RE.test(W)) {
    return new RegExp(`(^|[^A-Z0-9])${W}([^A-Z0-9]|$)`).test(line.toUpperCase())
  }
  return line.toUpperCase().replace(/\s/g, '').includes(W)
}

/** Whether a panel shows this line; one with no line list shows them all. */
export const lineWanted = (line: string, wants: string[]) =>
  wants.length === 0 || lineMatchesAny(line, wants)

export function lineMatchesAny(line: string, wants: string[]): boolean {
  return wants.some((w) => lineMatches(line, w))
}

export function lineNormForMerge(s: string | undefined): string {
  return (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
}
