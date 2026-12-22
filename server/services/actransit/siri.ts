import { firstString } from './util.js'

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

export function destinationFromJourney(journey: Record<string, unknown>): string {
  return (
    firstString(journey.DestinationName ?? journey.destinationName) ||
    firstString(journey.DestinationDisplay ?? journey.destinationDisplay) ||
    '—'
  )
}
