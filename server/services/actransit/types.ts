export type ActransitAlert = {
  header: string
  description?: string
  /** The alert's own page on actransit.org. */
  url?: string
}

/**
 * Identifies one bus run so its full stop list can be fetched. Departures carry the GTFS trip id,
 * which AC Transit's timetable calls `TripNumber`; its own feed uses `tripId`. Either is enough.
 */
export type TripRef = { route: string; tripId?: number; tripNumber?: string }

export type { BusPanel } from '../../lib/settings.js'

export interface ActransitProfile {
  stopCode: string
  /** Absent for every line at the stop. */
  line?: string
  /** Route codes it covers; empty matches any. */
  lineFilters: string[]
  routeDisplay: string
}
