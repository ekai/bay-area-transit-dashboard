import { createUrlCache } from '../../lib/http.js'
import { lineWanted } from './lines.js'
import type { ActransitJourneyDetail, PredictionRow, TripRef } from './types.js'
import { firstString, toIso } from './util.js'

/** Both panels (and the enrichment pass) can query the same stop; share one 511 call between them. */
const fetchStopMonitoring = createUrlCache(30 * 1000)

export function extractMonitoredVisits(data: unknown): Record<string, unknown>[] {
  const visits: Record<string, unknown>[] = []
  const walk = (node: unknown): void => {
    if (node == null) return
    if (Array.isArray(node)) {
      for (const x of node) walk(x)
      return
    }
    if (typeof node !== 'object') return
    const o = node as Record<string, unknown>
    const ms = o.MonitoredStopVisit ?? o.monitoredStopVisit
    if (ms != null) {
      if (Array.isArray(ms)) {
        for (const v of ms) {
          if (v && typeof v === 'object') visits.push(v as Record<string, unknown>)
        }
      } else if (typeof ms === 'object') {
        visits.push(ms as Record<string, unknown>)
      }
    }
    for (const k of Object.keys(o)) {
      if (k === 'MonitoredStopVisit' || k === 'monitoredStopVisit') continue
      walk(o[k])
    }
  }
  walk(data)
  return visits
}

export function parseSiriTime(iso: string | undefined): number | null {
  if (!iso) return null
  const t = Date.parse(iso)
  return Number.isNaN(t) ? null : t
}

export function lineFromJourney(journey: Record<string, unknown>): string {
  const candidates = [
    journey.PublishedLineName,
    journey.publishedLineName,
    journey.LineRef,
    journey.lineRef,
    journey.RouteRef,
    journey.routeRef,
    journey.DirectionRef,
    journey.directionRef,
  ]
  for (const c of candidates) {
    const s = firstString(c)
    if (s) {
      const stripped = s.replace(/^[^:]+:\s*/, '').trim()
      if (stripped) return stripped
    }
  }
  return ''
}

export function timeFromJourney(journey: Record<string, unknown>): number | null {
  const call = (journey.MonitoredCall ?? journey.monitoredCall) as
    Record<string, unknown> | undefined
  if (call) {
    const iso =
      firstString(call.ExpectedDepartureTime ?? call.expectedDepartureTime) ||
      firstString(call.ExpectedArrivalTime ?? call.expectedArrivalTime) ||
      firstString(call.AimedDepartureTime ?? call.aimedDepartureTime) ||
      firstString(call.AimedArrivalTime ?? call.aimedArrivalTime)
    const t = parseSiriTime(iso)
    if (t != null) return t
  }

  const onward = journey.OnwardCalls ?? journey.onwardCalls
  const oc = onward as Record<string, unknown> | undefined
  const first = oc?.OnwardCall ?? oc?.onwardCall
  const arr = Array.isArray(first) ? first : first ? [first] : []
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    const iso =
      firstString(o.ExpectedDepartureTime ?? o.expectedDepartureTime) ||
      firstString(o.ExpectedArrivalTime ?? o.expectedArrivalTime) ||
      firstString(o.AimedDepartureTime ?? o.aimedDepartureTime)
    const t = parseSiriTime(iso)
    if (t != null) return t
  }

  return null
}

/** The run's route + trip number, for looking up its full stop list (see TripRef). */
export function tripFromJourney(journey: Record<string, unknown>): TripRef | undefined {
  const route = firstString(journey.LineRef ?? journey.lineRef)
  const framed = (journey.FramedVehicleJourneyRef ?? journey.framedVehicleJourneyRef) as
    Record<string, unknown> | undefined
  const tripNumber = firstString(framed?.DatedVehicleJourneyRef ?? framed?.datedVehicleJourneyRef)
  return route && tripNumber ? { route, tripNumber } : undefined
}

export function destinationFromJourney(journey: Record<string, unknown>): string {
  return (
    firstString(journey.DestinationName ?? journey.destinationName) ||
    firstString(journey.DestinationDisplay ?? journey.destinationDisplay) ||
    '—'
  )
}

export function lastPassedStopFromJourney(journey: Record<string, unknown>): string | undefined {
  const prev = (journey.PreviousCalls ?? journey.previousCalls) as
    Record<string, unknown> | undefined
  if (!prev) return undefined
  const first = prev.PreviousCall ?? prev.previousCall
  const arr = Array.isArray(first) ? first : first ? [first] : []
  if (arr.length === 0) return undefined
  const last = arr[arr.length - 1] as Record<string, unknown>
  const n = firstString(last.StopPointName ?? last.stopPointName)
  return n || undefined
}

/** Extract boarding stop, last passed (if any), and onward ETAs from SIRI MonitoredVehicleJourney. */
export function extractJourneyDetailFromSiri(
  journey: Record<string, unknown>
): ActransitJourneyDetail | null {
  const monitoredCall = (journey.MonitoredCall ?? journey.monitoredCall) as
    Record<string, unknown> | undefined
  let monitoredStopName = ''
  let monitoredExpectedAt: string | null = null
  if (monitoredCall) {
    monitoredStopName =
      firstString(monitoredCall.StopPointName ?? monitoredCall.stopPointName) || ''
    const iso =
      firstString(monitoredCall.ExpectedDepartureTime ?? monitoredCall.expectedDepartureTime) ||
      firstString(monitoredCall.ExpectedArrivalTime ?? monitoredCall.expectedArrivalTime) ||
      firstString(monitoredCall.AimedDepartureTime ?? monitoredCall.aimedDepartureTime)
    monitoredExpectedAt = toIso(parseSiriTime(iso))
  }

  const lastPassedStopName = lastPassedStopFromJourney(journey)

  const onward: ActransitJourneyDetail['onward'] = []
  const onwardWrapper = (journey.OnwardCalls ?? journey.onwardCalls) as
    Record<string, unknown> | undefined
  const oc = onwardWrapper?.OnwardCall ?? onwardWrapper?.onwardCall
  const oArr = Array.isArray(oc) ? oc : oc ? [oc] : []
  for (const item of oArr) {
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    const stopName =
      firstString(o.StopPointName ?? o.stopPointName) ||
      firstString(o.TimingPointName ?? o.timingPointName) ||
      'Stop'
    const iso =
      firstString(o.ExpectedArrivalTime ?? o.expectedArrivalTime) ||
      firstString(o.ExpectedDepartureTime ?? o.expectedDepartureTime) ||
      firstString(o.AimedArrivalTime ?? o.aimedArrivalTime)
    onward.push({
      stopName,
      expectedAt: toIso(parseSiriTime(iso)),
    })
  }

  if (!monitoredStopName && onward.length === 0 && !lastPassedStopName) return null
  return {
    monitoredStopName: monitoredStopName || 'This stop',
    monitoredExpectedAt,
    ...(lastPassedStopName ? { lastPassedStopName } : {}),
    onward,
  }
}

export async function fetch511StopMonitoring(
  apiKey: string,
  agency: string,
  stopCode: string,
  lineFilters: string[]
): Promise<{ rows: PredictionRow[]; visits: number }> {
  const url = `https://api.511.org/transit/StopMonitoring?api_key=${encodeURIComponent(apiKey)}&agency=${encodeURIComponent(agency)}&stopcode=${encodeURIComponent(stopCode)}&format=json`
  const resp = await fetchStopMonitoring(url)
  const trimmed = resp.body.toString('utf8').trim()
  let raw: Record<string, unknown>
  if (!trimmed) {
    console.log('[actransit] 511 StopMonitoring: empty body', resp.status, agency)
    return { rows: [], visits: 0 }
  }
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    const hint = trimmed.length > 120 ? `${trimmed.slice(0, 120)}…` : trimmed
    console.log('[actransit] 511 StopMonitoring (non-JSON):', resp.status, agency, hint)
    return { rows: [], visits: 0 }
  }
  try {
    raw = JSON.parse(trimmed) as Record<string, unknown>
  } catch {
    console.log('[actransit] 511 StopMonitoring: invalid JSON', resp.status, agency)
    return { rows: [], visits: 0 }
  }

  const siriError = firstString(
    (raw as { ErrorMessage?: string }).ErrorMessage ??
      (raw as { error_message?: string }).error_message
  )
  if (!resp.ok || siriError) {
    console.log('[actransit] 511 StopMonitoring:', siriError || resp.status, agency)
    return { rows: [], visits: 0 }
  }

  const visits = extractMonitoredVisits(raw)
  const rows: PredictionRow[] = []

  for (const visit of visits) {
    const journey = (visit.MonitoredVehicleJourney ?? visit.monitoredVehicleJourney) as
      Record<string, unknown> | undefined
    if (!journey) continue
    const line = lineFromJourney(journey)
    const trip = tripFromJourney(journey)
    /**
     * `line` is the published name ("Santa Clara - Encinal Transbay"), which a route-code filter
     * like "O" can't match on its own; LineRef carries the code itself.
     */
    const lineRef = firstString(journey.LineRef ?? journey.lineRef)
    if (!lineWanted(line, lineFilters) && !(lineRef && lineWanted(lineRef, lineFilters))) {
      continue
    }
    const at = timeFromJourney(journey)
    if (at == null) continue
    const journeyDetail = extractJourneyDetailFromSiri(journey)
    rows.push({
      at,
      destination: destinationFromJourney(journey),
      line: line || lineFilters[0] || '',
      ...(journeyDetail ? { journeyDetail } : {}),
      ...(trip ? { trip } : {}),
    })
  }

  return { rows, visits: visits.length }
}
