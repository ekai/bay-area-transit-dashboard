import { createTtlCache } from '../../lib/cache.js'
import { fetchWithTimeout } from '../../lib/http.js'
import { firstString } from './util.js'

export const AGENCY_CACHE_MS = 24 * 60 * 60 * 1000
/** Both panels resolve this at once on a cold start; share one lookup. Failures are retried. */
const agencyCache = createTtlCache<string | null>({
  ttlMs: AGENCY_CACHE_MS,
  maxEntries: 1,
  shouldCache: (id) => id !== null,
})

export function resolve511AcAgency(apiKey: string): Promise<string | null> {
  return agencyCache.get('ac', () => lookup511AcAgency(apiKey))
}

async function lookup511AcAgency(apiKey: string): Promise<string | null> {
  try {
    const res = await fetchWithTimeout(
      `https://api.511.org/transit/gtfsoperators?api_key=${encodeURIComponent(apiKey)}&format=json`
    )
    const text = await res.text()
    const trimmed = text.trim()
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
      console.log('[actransit] gtfsoperators non-JSON:', res.status, trimmed.slice(0, 80))
      return null
    }
    let raw: unknown
    try {
      raw = JSON.parse(trimmed)
    } catch {
      console.log('[actransit] gtfsoperators invalid JSON', res.status)
      return null
    }
    if (!res.ok) return null
    const walk = (node: unknown, depth = 0): string | null => {
      if (depth > 30 || node == null) return null
      if (Array.isArray(node)) {
        for (const x of node) {
          const r = walk(x, depth + 1)
          if (r) return r
        }
        return null
      }
      if (typeof node !== 'object') return null
      const o = node as Record<string, unknown>
      const name = firstString(
        o.operator_name ?? o.OperatorName ?? o.name ?? o.Name ?? o.agency_name ?? o.AgencyName
      )
      const id = firstString(
        o.operator_id ?? o.OperatorId ?? o.id ?? o.Id ?? o.OperatorRef ?? o.operatorref
      )
      if (name && id && /ac\s+transit|alameda-contra costa/i.test(name)) {
        return id
      }
      for (const v of Object.values(o)) {
        const r = walk(v, depth + 1)
        if (r) return r
      }
      return null
    }
    const id = walk(raw)
    if (id) {
      console.log('[actransit] Resolved 511 AC Transit agency id:', id)
      return id
    }
  } catch {
    /* ignore */
  }
  return null
}
