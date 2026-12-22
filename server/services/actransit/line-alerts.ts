import { resolve511AcAgency } from './agency.js'
import { fetch511RouteAlertsMultiAgency } from './alerts.js'
import { ordered511Agencies } from './profiles.js'
import { routeStopIds } from './trip.js'
import type { ActransitAlert, ActransitProfile } from './types.js'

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

/** A line's service alerts, for the alert watcher. null when there's no 511 key to fetch them with. */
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
