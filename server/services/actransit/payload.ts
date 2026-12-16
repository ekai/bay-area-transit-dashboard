import { describeFetchError } from '../../lib/http.js'
import { resolve511AcAgency } from './agency.js'
import { fetch511RouteAlertsMultiAgency } from './alerts.js'
import {
  enrichDeparturesWith511Journey,
  fetchAcTransitOfficial,
  rowsToDepartures,
} from './departures.js'
import { ordered511Agencies } from './profiles.js'
import { routeStopIds } from './trip.js'
import { fetch511StopMonitoring } from './siri.js'
import type { ActransitAlert, ActransitPayload, ActransitProfile } from './types.js'

export const CACHE_MS = 60 * 1000

/** Separate cache per profile. */
export const cacheByKey = new Map<string, { payload: ActransitPayload; cachedAt: number }>()

/**
 * The stops whose alerts count for this line: the boarding stop always, plus every stop the line
 * serves when the AC Transit timetable is available (it needs ACTRANSIT_API_TOKEN).
 */
async function alertStops(
  acToken: string | undefined,
  lineFilters: string[],
  stopCode: string
): Promise<Set<string>> {
  const stops = new Set([stopCode])
  if (!acToken) return stops
  for (const set of await Promise.all(lineFilters.map((r) => routeStopIds(acToken, r)))) {
    for (const id of set) stops.add(id)
  }
  return stops
}

/**
 * Just a line's service alerts, without its departures — for the alert watcher, which must not
 * spend 511 quota on stop predictions. null when alerts can't be fetched (no 511 key).
 */
export async function fetchActransitAlerts(
  profile: ActransitProfile
): Promise<ActransitAlert[] | null> {
  const api511 = process.env.API_511_TOKEN
  if (!api511) return null
  const acToken = process.env.ACTRANSIT_API_TOKEN?.trim()
  const agencies = ordered511Agencies(
    await resolve511AcAgency(api511),
    process.env.ACTRANSIT_511_AGENCY?.trim()
  )
  const stops = await alertStops(acToken, profile.lineFilters, profile.stopCode)
  return fetch511RouteAlertsMultiAgency(api511, agencies, profile.lineFilters, stops)
}

export async function buildActransitPayload(profile: ActransitProfile): Promise<ActransitPayload> {
  const api511 = process.env.API_511_TOKEN
  const acToken = process.env.ACTRANSIT_API_TOKEN?.trim()
  const agencyConfigured = process.env.ACTRANSIT_511_AGENCY?.trim()
  const { stopCode, line, lineFilters, routeDisplay, stopLabel, cacheKey } = profile

  if (!api511 && !acToken) {
    return {
      route: routeDisplay,
      ...(line ? { line } : {}),
      stopName: stopLabel,
      stopCode,
      departures: [],
      alerts: [],
      error: 'No key for departures',
      needsKey: 'ACTRANSIT_API_TOKEN',
    }
  }

  const hit = cacheByKey.get(cacheKey)
  if (hit && Date.now() - hit.cachedAt < CACHE_MS) {
    return hit.payload
  }

  const now = Date.now()
  let departures: ActransitPayload['departures'] = []
  let source = ''
  let error: string | undefined

  let resolved511: string | null = null
  let alertsPromise: Promise<ActransitAlert[]> = Promise.resolve([])
  if (api511) {
    resolved511 = await resolve511AcAgency(api511)
    const agencies = ordered511Agencies(resolved511, agencyConfigured)
    alertsPromise = alertStops(acToken, lineFilters, stopCode).then((stops) =>
      fetch511RouteAlertsMultiAgency(api511, agencies, lineFilters, stops)
    )
  }

  /** Whether AC Transit's own feed answered (even with nothing due), for the empty-state message. */
  let acAnswered = false
  if (acToken) {
    const rows = await fetchAcTransitOfficial(acToken, Number(stopCode), lineFilters)
    acAnswered = rows !== null
    if (rows !== null && rows.length > 0) {
      departures = rowsToDepartures(rows, now, lineFilters)
      source = 'actransit.org'
    }
  }

  if (api511 && departures.length > 0 && departures.some((d) => !d.journeyDetail)) {
    departures = await enrichDeparturesWith511Journey(
      api511,
      departures,
      resolved511,
      agencyConfigured,
      stopCode,
      now,
      lineFilters
    )
  }

  if (departures.length === 0 && api511) {
    const uniqueAgencies = ordered511Agencies(resolved511, agencyConfigured)
    /** Buses of other lines at the stop mean 511 is working — this line just has none due. */
    let stopHasOtherLines = false

    for (const agency of uniqueAgencies) {
      const { rows, visits } = await fetch511StopMonitoring(api511, agency, stopCode, lineFilters)
      if (rows.length > 0) {
        departures = rowsToDepartures(rows, now, lineFilters)
        source = `511.org (${agency})`
        error = undefined
        break
      }
      if (visits > 0) stopHasOtherLines = true
    }

    if (departures.length === 0 && !error && !stopHasOtherLines && !acAnswered) {
      error = acToken
        ? 'Neither AC Transit’s real-time feed nor 511 answered for this stop — try again shortly.'
        : '511 has no live times for this stop right now.'
      console.log(
        '[actransit] Exhausted 511 StopMonitoring agencies',
        uniqueAgencies.join(', '),
        'stopcode',
        stopCode
      )
    }
  }

  const alerts = await alertsPromise

  const payload: ActransitPayload = {
    route: routeDisplay,
    ...(line ? { line } : {}),
    stopName: stopLabel,
    stopCode,
    departures,
    alerts,
    ...(acToken && !api511
      ? {
          alertsNeedKey: 'API_511_TOKEN' as const,
        }
      : {}),
    ...(source ? { source } : {}),
    ...(error && departures.length === 0
      ? { error, ...(acToken ? {} : { needsKey: 'ACTRANSIT_API_TOKEN' as const }) }
      : {}),
  }
  cacheByKey.set(cacheKey, { payload, cachedAt: Date.now() })
  return payload
}

/**
 * A failure on one panel must not take out the others. Degrades to an empty payload carrying an error the card can display.
 */
export async function buildActransitPayloadSafe(
  profile: ActransitProfile
): Promise<ActransitPayload> {
  try {
    return await buildActransitPayload(profile)
  } catch (err) {
    console.error(`[actransit] ${profile.cacheKey} payload failed:`, describeFetchError(err))
    return {
      route: profile.routeDisplay,
      ...(profile.line ? { line: profile.line } : {}),
      stopName: profile.stopLabel,
      stopCode: profile.stopCode,
      departures: [],
      alerts: [],
      error: 'AC Transit upstream unavailable',
    }
  }
}
