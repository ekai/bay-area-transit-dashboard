import { createTtlCache } from '../lib/cache.js'
import type { LatLng } from '../lib/settings.js'
import {
  activeServices,
  eachGtfsRow,
  hhmm,
  readGtfs,
  serviceDate,
  type ServiceCalendar,
} from '../lib/gtfs.js'
import { pacificWallTime } from '../lib/pacific.js'

/**
 * Operators' published timetables, for the departures beyond the live feed, which only lists
 * vehicles running or about to: in the evening that can be fewer Caltrains than the popup needs,
 * many VTA, Golden Gate Transit and Marin Transit buses are half an hour or more apart all day, and
 * late at night SF Muni's morning is hours beyond it.
 */

export interface ScheduledRun {
  /** The GTFS trip id, which the live feeds use too. On Caltrain it's the train number, "154". */
  trip: string
  /** "Local Weekday", "101", "Blue Line". */
  line: string
  /** The route's full name, as published: "JUDAH". */
  name: string
  /** "San Jose Diridon", "San Rafael". */
  destination: string
  /** GTFS direction_id, "0" or "1". */
  direction: string
  /** It only lets people off here, most often because the run finishes. */
  dropOffOnly: boolean
  /** Epoch ms. */
  at: number
  /** When the run leaves its first stop, epoch ms. */
  startsAt: number
}

export interface TimetableStop {
  id: string
  name: string
  point: LatLng | null
}

type Trip = Pick<ScheduledRun, 'trip' | 'line' | 'name' | 'destination' | 'direction'> & {
  serviceId: string
  /** When it leaves its first stop, in minutes; past midnight counts on from 1440. */
  start: number
}

/**
 * One vehicle's call at one stop, as two numbers: SF Muni has 1.6 million of them, which as objects
 * take 100 MB. The first is its trip's place in `trips`. The second is the minute it leaves, whether
 * it only lets people off, and which of `destinations` it shows from here on (0: its trip's own).
 */
const CALL_SIZE = 2
const MINUTE_BITS = 12
const MINUTES = (1 << MINUTE_BITS) - 1
const DROP_OFF_ONLY = 1 << MINUTE_BITS
const DESTINATION_SHIFT = MINUTE_BITS + 1

interface Timetable extends ServiceCalendar {
  trips: Trip[]
  /** Destinations that a run changes to along the way; the first is empty. */
  destinations: string[]
  /** Stop id → every call there, any day. */
  calls: Map<string, Uint32Array>
  /** The stops where something can be boarded. */
  stops: TimetableStop[]
}

const timetableCache = createTtlCache<Timetable>({
  ttlMs: 24 * 60 * 60 * 1000,
  /** Room for every operator shown from one (see AGENCIES), or they'd push each other out. */
  maxEntries: 6,
})

/** A failed download isn't tried again for a while: each try spends a 511 request. */
const RETRY_AFTER_MS = 10 * 60 * 1000
const failures = new Map<string, { at: number; err: unknown }>()

const CALL_COLUMNS = [
  'trip_id',
  'arrival_time',
  'departure_time',
  'stop_id',
  'stop_sequence',
  'stop_headsign',
  'pickup_type',
] as const

/** "6:05:30" → 365 */
function minuteOf(time: string): number | null {
  const [h, m] = (hhmm(time) ?? '').split(':').map(Number)
  return m === undefined ? null : h * 60 + m
}

async function loadTimetable(download: () => Promise<Buffer>): Promise<Timetable> {
  const zip = await download()
  const tables = await readGtfs(zip, ['trips', 'stops', 'routes'])
  const { stops, services } = tables
  const routeName = new Map(tables.routes.map((r) => [r.route_id, r.route_long_name ?? '']))
  const trips = tables.trips.map((t): Trip => ({
    trip: t.trip_id,
    line: t.route_id,
    name: routeName.get(t.route_id) ?? '',
    destination: t.trip_headsign,
    direction: t.direction_id ?? '',
    serviceId: t.service_id,
    start: 0,
  }))
  const tripAt = new Map(trips.map((t, i) => [t.trip, i]))
  const destinations = ['']
  const destinationAt = new Map([['', 0]])
  const stopIds: string[] = []
  const stopAt = new Map<string, number>()
  const placeOf = (text: string, list: string[], at: Map<string, number>) => {
    const known = at.get(text)
    if (known !== undefined) return known
    at.set(text, list.length)
    return list.push(text) - 1
  }
  /** Every call in the file's order, with its stop's place in `stopIds`; then sorted out by stop. */
  let all = new Uint32Array(3 * 65536)
  let size = 0
  const firstSequence = new Map<number, number>()
  const lastCall = new Map<number, { sequence: number; call: number }>()
  await eachGtfsRow(
    zip,
    'stop_times',
    CALL_COLUMNS,
    ([tripId, arrival, departure, stop, order, headsign, pickup]) => {
      const trip = tripAt.get(tripId)
      const minute = minuteOf(departure || arrival)
      if (trip === undefined || minute === null || !stop) return
      const turnsTo = headsign === trips[trip].destination ? '' : headsign
      if (size === all.length) {
        const bigger = new Uint32Array(size * 2)
        bigger.set(all)
        all = bigger
      }
      all[size] = placeOf(stop, stopIds, stopAt)
      all[size + 1] = trip
      all[size + 2] =
        Math.min(minute, MINUTES) |
        (pickup === '1' ? DROP_OFF_ONLY : 0) |
        (placeOf(turnsTo, destinations, destinationAt) << DESTINATION_SHIFT)
      const sequence = Number(order)
      if (sequence < (firstSequence.get(trip) ?? Infinity)) {
        firstSequence.set(trip, sequence)
        trips[trip].start = minute
      }
      if (sequence > (lastCall.get(trip)?.sequence ?? -1)) {
        lastCall.set(trip, { sequence, call: size })
      }
      size += 3
    }
  )
  for (const { call } of lastCall.values()) all[call + 2] |= DROP_OFF_ONLY

  const counts = new Uint32Array(stopIds.length)
  const boards = new Set<string>()
  for (let i = 0; i < size; i += 3) {
    counts[all[i]]++
    if (!(all[i + 2] & DROP_OFF_ONLY)) boards.add(stopIds[all[i]])
  }
  const lists = [...counts].map((n) => new Uint32Array(n * CALL_SIZE))
  const filled = new Uint32Array(stopIds.length)
  for (let i = 0; i < size; i += 3) {
    const stop = all[i]
    lists[stop][filled[stop]++] = all[i + 1]
    lists[stop][filled[stop]++] = all[i + 2]
  }
  return {
    ...services,
    trips,
    destinations,
    calls: new Map(stopIds.map((id, i) => [id, lists[i]])),
    stops: stops
      .filter((s) => boards.has(s.stop_id))
      .map((s) => {
        const point = { lat: Number(s.stop_lat), lng: Number(s.stop_lon) }
        return {
          id: s.stop_id,
          name: s.stop_name.trim(),
          point: point.lat && point.lng ? point : null,
        }
      }),
  }
}

async function timetable(operator: string, download: () => Promise<Buffer>): Promise<Timetable> {
  const failed = failures.get(operator)
  if (failed && Date.now() - failed.at < RETRY_AFTER_MS) throw failed.err
  try {
    const tt = await timetableCache.get(operator, () => loadTimetable(download))
    failures.delete(operator)
    return tt
  } catch (err) {
    failures.set(operator, { at: Date.now(), err })
    throw err
  }
}

/** The stops where an operator's passengers can board. */
export const getTimetableStops = async (operator: string, download: () => Promise<Buffer>) =>
  (await timetable(operator, download)).stops

export interface TimetableLine {
  line: string
  direction: string
  /** Most often first. */
  destinations: string[]
}

/** The lines that can be boarded at a stop, each way they go from it. */
export async function getTimetableLines(
  operator: string,
  stop: string,
  download: () => Promise<Buffer>
): Promise<TimetableLine[]> {
  const tt = await timetable(operator, download)
  const calls = tt.calls.get(stop) ?? new Uint32Array()
  const found = new Map<string, { line: string; direction: string; counts: Map<string, number> }>()
  for (let i = 0; i < calls.length; i += CALL_SIZE) {
    const packed = calls[i + 1]
    if (packed & DROP_OFF_ONLY) continue
    const { line, direction, destination } = tt.trips[calls[i]]
    const key = `${line}:${direction}`
    const entry = found.get(key) ?? { line, direction, counts: new Map<string, number>() }
    const to = tt.destinations[packed >>> DESTINATION_SHIFT] || destination
    entry.counts.set(to, (entry.counts.get(to) ?? 0) + 1)
    found.set(key, entry)
  }
  return [...found.values()].map(({ counts, ...l }) => ({
    ...l,
    destinations: [...counts].sort((a, b) => b[1] - a[1]).map(([to]) => to),
  }))
}

/** How long after a run starts it's due at a stop, in ms; null if it doesn't call there. */
export async function timeIntoRun(
  operator: string,
  trip: string,
  stop: string,
  download: () => Promise<Buffer>
): Promise<number | null> {
  const tt = await timetable(operator, download)
  const calls = tt.calls.get(stop) ?? new Uint32Array()
  let first: number | null = null
  for (let i = 0; i < calls.length; i += CALL_SIZE) {
    const run = tt.trips[calls[i]]
    if (run.trip !== trip) continue
    const minutes = (calls[i + 1] & MINUTES) - run.start
    first = Math.min(minutes, first ?? Infinity)
  }
  return first === null ? null : first * 60 * 1000
}

/** Minutes into a service day → epoch ms. Only the two days a year the clocks change need working out. */
function clockOn(date: string): (minute: number) => number {
  const clock = (minute: number) =>
    pacificWallTime(date, `${Math.floor(minute / 60)}:${minute % 60}`)
  const midnight = clock(0)
  const steady = clock(MINUTES) === midnight + MINUTES * 60 * 1000
  return (minute) => (steady ? midnight + minute * 60 * 1000 : clock(minute))
}

/**
 * Runs due at a stop from the hours before `around` to the end of the day `daysAhead` from now, in
 * order. Yesterday's service counts too: its last runs go past midnight, written as "24:05".
 */
export async function getScheduledRuns(
  operator: string,
  stop: string,
  around: number,
  download: () => Promise<Buffer>,
  daysAhead = 1
): Promise<ScheduledRun[]> {
  const tt = await timetable(operator, download)
  const calls = tt.calls.get(stop) ?? new Uint32Array()
  return Array.from({ length: daysAhead + 2 }, (_, i) => serviceDate(i - 1))
    .flatMap((date) => {
      const running = activeServices(tt, date)
      const timeOf = clockOn(date.iso)
      const runs: ScheduledRun[] = []
      for (let i = 0; i < calls.length; i += CALL_SIZE) {
        const { serviceId, start, ...trip } = tt.trips[calls[i]]
        if (!running.has(serviceId)) continue
        const packed = calls[i + 1]
        runs.push({
          ...trip,
          destination: tt.destinations[packed >>> DESTINATION_SHIFT] || trip.destination,
          dropOffOnly: Boolean(packed & DROP_OFF_ONLY),
          at: timeOf(packed & MINUTES),
          startsAt: timeOf(start),
        })
      }
      return runs
    })
    .filter((t) => t.at > around - 6 * 60 * 60 * 1000)
    .sort((a, b) => a.at - b.at)
}
