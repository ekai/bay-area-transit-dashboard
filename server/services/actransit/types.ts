export type ActransitAlert = {
  header: string
  description?: string
  /** The alert's own page on actransit.org. */
  url?: string
}

/** Stop-by-stop progress from 511 SIRI (StopMonitoring); absent when data is from actransit.org only. */
export type ActransitJourneyDetail = {
  monitoredStopName: string
  monitoredExpectedAt: string | null
  lastPassedStopName?: string
  onward: { stopName: string; expectedAt: string | null }[]
}

/**
 * Identifies one bus run so its full stop list can be fetched. The two prediction sources number
 * runs differently: actransit.org gives `tripId`, 511 gives the GTFS-style `tripNumber`. The AC
 * Transit timetable carries both, so either one is enough.
 */
export type TripRef = { route: string; tripId?: number; tripNumber?: string }

export type ActransitPayload = {
  route: string
  /** The one line shown; absent when the panel covers every line at the stop. */
  line?: string
  stopName: string
  stopCode: string
  departures: {
    minutes: number
    departureTime: string
    destination: string
    line?: string
    journeyDetail?: ActransitJourneyDetail
    trip?: TripRef
  }[]
  alerts?: ActransitAlert[]
  /** Departures work, but alerts need a 511 key. */
  alertsNeedKey?: KeyName
  error?: string
  /** With `error`: a key that would likely help. */
  needsKey?: KeyName
  source?: string
}

import type { KeyName } from '../../lib/keys.js'
export type { BusPanel } from '../../lib/settings.js'

export interface ActransitProfile {
  cacheKey: string
  stopCode: string
  line?: string
  /** Route codes to show; empty matches any. */
  lineFilters: string[]
  routeDisplay: string
  stopLabel: string
}

export interface PredictionRow {
  at: number
  destination: string
  line: string
  journeyDetail?: ActransitJourneyDetail | null
  trip?: TripRef
}
