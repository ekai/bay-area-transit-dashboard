import { createHash, timingSafeEqual } from 'crypto'
import { createTtlCache, type CachedResponse } from '../../lib/cache.js'
import { resolve511AcAgency } from './agency.js'
import { busProfiles, ordered511Agencies } from './profiles.js'
import { fetch511StopMonitoring } from './siri.js'

export function debugTokenMatches(provided: string, expected: string): boolean {
  const a = createHash('sha256').update(provided).digest()
  const b = createHash('sha256').update(expected).digest()
  return timingSafeEqual(a, b)
}

/** Repeat calls must not multiply 511 quota usage, and single-flight collapses concurrent ones. */
const DEBUG_CACHE_MS = 30 * 1000
const debugCache = createTtlCache<CachedResponse>({
  ttlMs: DEBUG_CACHE_MS,
  shouldCache: (r) => r.status === 200,
})

/** `panel` counts the card's sections from 0. */
export function cached511Debug(panel: number): Promise<CachedResponse> {
  return debugCache.get(String(panel), () => run511Debug(panel))
}

export async function run511Debug(panel: number): Promise<CachedResponse> {
  const apiKey = process.env.API_511_TOKEN
  if (!apiKey?.trim()) {
    return {
      status: 400,
      body: {
        ok: false,
        error: 'API_511_TOKEN is not set on the server process (check .env and restart).',
      },
    }
  }

  const agencyConfigured = process.env.ACTRANSIT_511_AGENCY?.trim() ?? null
  const resolved = await resolve511AcAgency(apiKey)
  const agencies = ordered511Agencies(resolved, agencyConfigured ?? undefined)

  const profile = (await busProfiles())[panel]
  if (!profile) return { status: 404, body: { ok: false, error: 'No such panel' } }

  const attempts: {
    agency: string
    visitsInSiriPayload: number
    rowsMatchingLineFilters: number
  }[] = []

  for (const agency of agencies) {
    const { rows, visits } = await fetch511StopMonitoring(
      apiKey,
      agency,
      profile.stopCode,
      profile.lineFilters
    )
    attempts.push({
      agency,
      visitsInSiriPayload: visits,
      rowsMatchingLineFilters: rows.length,
    })
  }

  const best = attempts.reduce<(typeof attempts)[number] | null>((winner, b) => {
    if (!winner) return b
    return b.rowsMatchingLineFilters > winner.rowsMatchingLineFilters ? b : winner
  }, null)

  return {
    status: 200,
    body: {
      ok: true,
      panel,
      note: 'agency must match operator_id from GET /transit/gtfsoperators (yours may be the string "AC" for AC Transit—this endpoint shows what works). Production tries resolved AC Transit id first, then ACTRANSIT_511_AGENCY.',
      docsGtfsOperators: 'https://api.511.org/transit/gtfsoperators?api_key=(your token)',
      resolvedAcTransitOperatorId: resolved,
      actransit511AgencyFromEnv: agencyConfigured,
      agencyOrderTried: agencies,
      stopCode: profile.stopCode,
      lineFilters: profile.lineFilters,
      attempts,
      interpretation: attempts.some(
        (x) => x.visitsInSiriPayload > 0 && x.rowsMatchingLineFilters === 0
      )
        ? '511 returned vehicles at this stop but none matched this panel’s lines.'
        : attempts.every((x) => x.visitsInSiriPayload === 0)
          ? 'No MonitoredStopVisit in the response: wrong agency, wrong stopcode for 511, or 511 returned an error body (check server logs for non-JSON / Invalid Agency).'
          : best && best.rowsMatchingLineFilters > 0
            ? `Use agency "${best.agency}" — it produced matching predictions. Set ACTRANSIT_511_AGENCY=${best.agency} if you want to lock it.`
            : 'See attempts above.',
    },
  }
}
