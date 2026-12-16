import { createTtlCache } from '../../lib/cache.js'
import { fetchWithTimeout } from '../../lib/http.js'

/** One line at a stop, going one way. */
export interface StopLine {
  line: string
  /** "To Rockridge BART". */
  destination: string
}

/** Lines move between stops with service changes, not daily. */
const linesCache = createTtlCache<StopLine[] | null>({
  ttlMs: 24 * 60 * 60 * 1000,
  maxEntries: 32,
  shouldCache: (v) => v !== null,
})

/** The lines AC Transit runs from a stop; empty without ACTRANSIT_API_TOKEN, or if it's down. */
export async function linesAtStop(stop: string): Promise<StopLine[]> {
  const token = process.env.ACTRANSIT_API_TOKEN?.trim()
  if (!token) return []
  const lines = await linesCache.get(stop, async () => {
    try {
      const res = await fetchWithTimeout(
        `https://api.actransit.org/transit/stop/${encodeURIComponent(stop)}/destinations?token=${encodeURIComponent(token)}`
      )
      /** An unknown stop is a stable answer. */
      if (res.status === 404) return []
      if (!res.ok) return null
      const { RouteDestinations: rows } = (await res.json()) as {
        RouteDestinations?: { RouteId?: string; Destination?: string }[]
      }
      const found = (rows ?? []).flatMap((r) =>
        r.RouteId ? [{ line: r.RouteId, destination: r.Destination?.trim() ?? '' }] : []
      )
      return [...new Map(found.map((l) => [`${l.line}|${l.destination}`, l])).values()]
    } catch {
      return null
    }
  })
  return lines ?? []
}
