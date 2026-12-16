import { createRequire } from 'module'
import { createTtlCache } from '../../lib/cache.js'
import { createUrlCache, fetchWithTimeout } from '../../lib/http.js'
import type { TripRef } from './types.js'

const require = createRequire(import.meta.url)
const gtfs = require('gtfs-realtime-bindings')

const API = 'https://api.actransit.org/transit'
const TZ = 'America/Los_Angeles'

/** One stop of one run, from `route/{route}/tripstops` (today's timetable for the route). */
type TimetableRow = {
  TripId: number
  TripNumber: number
  PositionNumber: number
  StopId: number
  /** The stop id the GTFS-Realtime feed uses, which differs from StopId. */
  StopNumber1: number
  StopDescription: string
  /** Time of day on a dummy date; runs past midnight roll onto 2000-01-02. */
  PassingTime: string
  Headsign?: string
  Direction?: string
}

export type TripStop = {
  stopId: number
  name: string
  scheduled: string
  /** Live estimate from GTFS-Realtime; only for stops the bus hasn't reached yet. */
  live?: string
  /** Already served — inferred from the live feed, which only lists stops still ahead. */
  passed: boolean
}

export type TripSchedule = {
  route: string
  headsign: string
  direction: string
  stops: TripStop[]
  /** False when the live feed had nothing for this run (not started, or no data). */
  hasLive: boolean
  canceled: boolean
}

/**
 * The timetable is a whole day of runs (7,000+ rows for 51A), so it's cached per route per
 * service day and filtered per request rather than re-downloaded for every tap.
 */
const timetableCache = createTtlCache<TimetableRow[]>({
  ttlMs: 60 * 60 * 1000,
  maxEntries: 6,
})

/** Live positions change by the minute; short enough to stay current, long enough to share. */
const fetchTripUpdates = createUrlCache(30 * 1000)

async function loadTimetable(token: string, route: string): Promise<TimetableRow[]> {
  const day = new Date().toLocaleDateString('en-CA', { timeZone: TZ })
  return timetableCache.get(`${route}|${day}`, async () => {
    const res = await fetchWithTimeout(
      `${API}/route/${encodeURIComponent(route)}/tripstops?token=${encodeURIComponent(token)}`
    )
    /** An unknown route (e.g. a retired code like "OX") is a stable answer: cache it as empty. */
    if (res.status === 404) return []
    if (!res.ok) throw new Error(`timetable HTTP ${res.status}`)
    const data = (await res.json()) as unknown
    return Array.isArray(data) ? (data as TimetableRow[]) : []
  })
}

type StopTimeUpdate = {
  stopId?: string
  arrival?: { time?: unknown }
  departure?: { time?: unknown }
}
type LiveTrip = { canceled: boolean; updates: StopTimeUpdate[] }

async function loadLiveTrip(token: string, tripNumber: number): Promise<LiveTrip | null> {
  try {
    const res = await fetchTripUpdates(
      `${API}/gtfsrt/tripupdates?token=${encodeURIComponent(token)}`
    )
    if (!res.ok) return null
    const feed = gtfs.transit_realtime.FeedMessage.decode(res.body)
    const want = String(tripNumber)
    for (const entity of feed.entity ?? []) {
      const tu = entity.tripUpdate
      if (!tu || tu.trip?.tripId !== want) continue
      return {
        canceled:
          tu.trip.scheduleRelationship ===
          gtfs.transit_realtime.TripDescriptor.ScheduleRelationship.CANCELED,
        updates: tu.stopTimeUpdate ?? [],
      }
    }
    return null
  } catch (err) {
    /** Live data is a bonus on top of the timetable; never fail the schedule over it. */
    console.log('[actransit] trip updates unavailable:', err instanceof Error ? err.message : err)
    return null
  }
}

/** "2000-01-02T00:15:00" → "12:15 AM" (the date part only encodes past-midnight rollover). */
function formatPassingTime(passing: string): string {
  const h = Number(passing.slice(11, 13))
  const m = passing.slice(14, 16)
  return `${h % 12 || 12}:${m} ${h < 12 ? 'AM' : 'PM'}`
}

function formatEpochSeconds(sec: number): string {
  return new Date(sec * 1000).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: TZ,
  })
}

/** protobufjs decodes int64 as a Long object (or a number); either converts via Number(). */
function updateTime(u: StopTimeUpdate): number | null {
  const t = Number(u.departure?.time ?? u.arrival?.time ?? NaN)
  return Number.isFinite(t) && t > 0 ? t : null
}

/**
 * Every stop the route serves today. Service alerts are often tagged with stop ids only — a stop
 * closed for construction names no route — so this is how they're tied back to a line.
 */
export async function routeStopIds(token: string, route: string): Promise<Set<string>> {
  try {
    const rows = await loadTimetable(token, route)
    return new Set(rows.map((r) => String(r.StopId)))
  } catch (err) {
    console.log(
      '[actransit] route stops unavailable:',
      route,
      err instanceof Error ? err.message : err
    )
    return new Set()
  }
}

export async function getTripSchedule(token: string, ref: TripRef): Promise<TripSchedule | null> {
  const timetable = await loadTimetable(token, ref.route)
  const rows = timetable
    .filter((r) =>
      ref.tripId !== undefined ? r.TripId === ref.tripId : String(r.TripNumber) === ref.tripNumber
    )
    .sort((a, b) => a.PositionNumber - b.PositionNumber)
  if (rows.length === 0) return null

  const live = await loadLiveTrip(token, rows[0].TripNumber)
  const liveByStop = new Map(
    (live?.updates ?? []).flatMap((u) => {
      const t = updateTime(u)
      return u.stopId && t ? [[u.stopId, t] as const] : []
    })
  )
  /** The feed lists only stops still ahead, so everything before the first listed one is behind. */
  const firstAhead =
    liveByStop.size > 0 ? rows.findIndex((r) => liveByStop.has(String(r.StopNumber1))) : -1

  return {
    route: ref.route,
    headsign: rows[0].Headsign ?? '',
    direction: rows[0].Direction ?? '',
    stops: rows.map((r, i) => {
      const liveSec = liveByStop.get(String(r.StopNumber1))
      return {
        stopId: r.StopId,
        name: r.StopDescription,
        scheduled: formatPassingTime(r.PassingTime),
        ...(liveSec ? { live: formatEpochSeconds(liveSec) } : {}),
        passed: firstAhead > 0 && i < firstAhead,
      }
    }),
    hasLive: liveByStop.size > 0,
    canceled: live?.canceled ?? false,
  }
}
