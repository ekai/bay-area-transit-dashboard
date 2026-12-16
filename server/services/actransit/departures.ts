import { createUrlCache } from '../../lib/http.js'
import { lineMatchesAny, lineNormForMerge, lineWanted } from './lines.js'
import { ordered511Agencies } from './profiles.js'
import { fetch511StopMonitoring } from './siri.js'
import type { ActransitJourneyDetail, ActransitPayload, PredictionRow } from './types.js'

export function rowsToDepartures(rows: PredictionRow[], now: number, preferLines?: string[]) {
  rows.sort((a, b) => {
    if (preferLines?.length) {
      const ap = lineMatchesAny(a.line, preferLines) ? 0 : 1
      const bp = lineMatchesAny(b.line, preferLines) ? 0 : 1
      if (ap !== bp) return ap - bp
    }
    return a.at - b.at
  })
  const byKey = new Map<string, PredictionRow>()
  for (const r of rows) {
    const key = `${r.line}|${Math.floor(r.at / 60000)}`
    const prev = byKey.get(key)
    if (!prev) {
      byKey.set(key, { ...r })
    } else {
      if (!prev.journeyDetail && r.journeyDetail) prev.journeyDetail = r.journeyDetail
      if (!prev.trip && r.trip) prev.trip = r.trip
    }
  }
  const unique = [...byKey.values()].slice(0, 10)
  return unique.map((r) => {
    const diffMin = Math.round((r.at - now) / 60000)
    const minutes = Math.max(0, diffMin)
    const departureTime = new Date(r.at).toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone: 'America/Los_Angeles',
    })
    return {
      minutes,
      departureTime,
      destination: r.destination,
      line: r.line,
      ...(r.journeyDetail ? { journeyDetail: r.journeyDetail } : {}),
      ...(r.trip ? { trip: r.trip } : {}),
    }
  })
}

/** Short: long enough to share one fetch between the two panels, not to serve stale predictions. */
const fetchPredictions = createUrlCache(30 * 1000)

/**
 * "20261026 07:15", Pacific wall time as BusTime writes it, to epoch ms. The offset is read for
 * that moment, so it stays right on either side of a DST change.
 */
function parseBusTime(s: string | undefined): number | null {
  const m = /^(\d{4})(\d{2})(\d{2}) (\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s?.trim() ?? '')
  if (!m) return null
  const [y, mo, d, h, mi, se] = m.slice(1).map((v) => Number(v ?? 0))
  const asUtc = Date.UTC(y, mo - 1, d, h, mi, se)
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
      .formatToParts(new Date(asUtc))
      .map((p) => [p.type, Number(p.value)])
  )
  const shownAsUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second
  )
  return asUtc - (shownAsUtc - asUtc)
}

/**
 * Predictions from AC Transit's BusTime feed (actrealtime/prediction). The older
 * /transit/stops/{id}/predictions endpoint was retired in October 2026 and answers 404.
 * Returns [] when BusTime says no buses are due, null when the feed fails.
 */
export async function fetchAcTransitOfficial(
  token: string,
  stopId: number,
  lineFilters: string[]
): Promise<PredictionRow[] | null> {
  const url = `https://api.actransit.org/transit/actrealtime/prediction?stpid=${stopId}&token=${encodeURIComponent(token)}`
  const res = await fetchPredictions(url)
  if (!res.ok) {
    console.log('[actransit] AC Transit API HTTP', res.status)
    return null
  }
  let body: {
    'bustime-response'?: {
      prd?: {
        rt?: string
        des?: string
        prdtm?: string
        tripid?: string
      }[]
      error?: { msg?: string }[]
    }
  }
  try {
    body = JSON.parse(res.body.toString('utf8'))
  } catch {
    console.log('[actransit] AC Transit API: not JSON')
    return null
  }
  const reply = body['bustime-response']
  if (!reply) {
    console.log('[actransit] AC Transit API: no bustime-response')
    return null
  }
  if (!reply.prd) {
    const msg = reply.error?.[0]?.msg ?? ''
    /** BusTime's way of saying nothing is due — a real answer, not a failure. */
    if (/no arrival times|no service scheduled/i.test(msg)) return []
    console.log('[actransit] AC Transit API error:', msg || 'no predictions')
    return null
  }
  const now = Date.now()
  const rows: PredictionRow[] = []
  for (const p of reply.prd) {
    const route = p.rt ?? ''
    if (!lineWanted(route, lineFilters)) continue
    const at = parseBusTime(p.prdtm)
    if (at == null || at < now - 120000) continue
    rows.push({
      at,
      destination: p.des ?? '',
      line: route,
      /**
       * BusTime's `tripid` is the GTFS trip, which the timetable calls TripNumber. Its `tatripid`
       * looks similar but matches nothing in the timetable.
       */
      ...(route && p.tripid ? { trip: { route, tripNumber: p.tripid } } : {}),
    })
  }
  return rows
}

/** When predictions come from actransit.org, attach SIRI onward-call data from 511 when possible. */
export async function enrichDeparturesWith511Journey(
  apiKey: string,
  departures: ActransitPayload['departures'],
  resolved511: string | null,
  agencyConfigured: string | undefined,
  stopCode: string,
  now: number,
  lineFilters: string[]
): Promise<ActransitPayload['departures']> {
  if (!departures.some((d) => !d.journeyDetail)) return departures

  const uniqueAgencies = ordered511Agencies(resolved511, agencyConfigured)

  const map511 = new Map<string, ActransitJourneyDetail>()
  for (const agency of uniqueAgencies) {
    const { rows } = await fetch511StopMonitoring(apiKey, agency, stopCode, lineFilters)
    if (rows.length === 0) continue
    const enriched = rowsToDepartures(rows, now, lineFilters)
    for (const e of enriched) {
      if (!e.journeyDetail) continue
      map511.set(`${e.departureTime}|${lineNormForMerge(e.line)}`, e.journeyDetail)
      map511.set(`${e.minutes}|${lineNormForMerge(e.line)}`, e.journeyDetail)
    }
    if (map511.size > 0) break
  }

  if (map511.size === 0) return departures

  return departures.map((d) => {
    if (d.journeyDetail) return d
    const j =
      map511.get(`${d.departureTime}|${lineNormForMerge(d.line)}`) ??
      map511.get(`${d.minutes}|${lineNormForMerge(d.line)}`)
    return j ? { ...d, journeyDetail: j } : d
  })
}
