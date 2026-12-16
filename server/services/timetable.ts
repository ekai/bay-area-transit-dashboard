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
 * and many VTA, Golden Gate Transit and Marin Transit buses are half an hour or more apart all day.
 */

export interface ScheduledRun {
  /** The GTFS trip id, which the live feeds use too. On Caltrain it's the train number, "154". */
  trip: string
  /** "Local Weekday", "101", "Blue Line". */
  line: string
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

type Trip = Pick<ScheduledRun, 'trip' | 'line' | 'destination' | 'direction'> & {
  serviceId: string
  /** When it leaves its first stop, "6:05" or "24:05". */
  start: string
}

/** Small, and sharing its trip: VTA has 389,000 of these. */
interface Call {
  trip: Trip
  time: string
  /** Where it says the run goes from here on, when that changes along the way. */
  destination?: string
  dropOffOnly: boolean
}

interface Timetable extends ServiceCalendar {
  /** Stop id → every call there, any day. */
  calls: Map<string, Call[]>
  /** The stops where something can be boarded. */
  stops: TimetableStop[]
}

const timetableCache = createTtlCache<Timetable>({
  ttlMs: 24 * 60 * 60 * 1000,
  maxEntries: 4,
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

async function loadTimetable(download: () => Promise<Buffer>): Promise<Timetable> {
  const zip = await download()
  const { trips, stops, services } = await readGtfs(zip, ['trips', 'stops'])
  const tripOf = new Map(
    trips.map((t): [string, Trip] => [
      t.trip_id,
      {
        trip: t.trip_id,
        line: t.route_id,
        destination: t.trip_headsign,
        direction: t.direction_id ?? '',
        serviceId: t.service_id,
        start: '',
      },
    ])
  )
  const calls: Timetable['calls'] = new Map()
  const firstSequence = new Map<Trip, number>()
  const lastCall = new Map<Trip, { sequence: number; call: Call }>()
  /** The same few hundred times and destinations over and over: keep one copy of each. */
  const seen = new Map<string, string>()
  const shared = (text: string) => {
    const known = seen.get(text)
    if (known === undefined) seen.set(text, text)
    return known ?? text
  }
  await eachGtfsRow(zip, 'stop_times', CALL_COLUMNS, (st) => {
    const trip = tripOf.get(st.trip_id ?? '')
    const time = hhmm(st.departure_time || st.arrival_time)
    if (!trip || !time || !st.stop_id) return
    const call: Call = { trip, time: shared(time), dropOffOnly: st.pickup_type === '1' }
    if (st.stop_headsign && st.stop_headsign !== trip.destination) {
      call.destination = shared(st.stop_headsign)
    }
    const list = calls.get(st.stop_id)
    if (list) list.push(call)
    else calls.set(shared(st.stop_id), [call])
    const sequence = Number(st.stop_sequence)
    if (sequence < (firstSequence.get(trip) ?? Infinity)) {
      firstSequence.set(trip, sequence)
      trip.start = call.time
    }
    if (sequence > (lastCall.get(trip)?.sequence ?? -1)) lastCall.set(trip, { sequence, call })
  })
  for (const { call } of lastCall.values()) call.dropOffOnly = true
  return {
    ...services,
    calls,
    stops: stops
      .filter((s) => calls.get(s.stop_id)?.some((c) => !c.dropOffOnly))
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
  const calls = tt.calls.get(stop) ?? []
  return Array.from({ length: daysAhead + 2 }, (_, i) => serviceDate(i - 1))
    .flatMap((date) => {
      const running = activeServices(tt, date)
      return calls
        .filter((c) => running.has(c.trip.serviceId))
        .map(({ trip, time, destination, dropOffOnly }) => ({
          trip: trip.trip,
          line: trip.line,
          destination: destination ?? trip.destination,
          direction: trip.direction,
          dropOffOnly,
          at: pacificWallTime(date.iso, time),
          startsAt: pacificWallTime(date.iso, trip.start),
        }))
    })
    .filter((t) => t.at > around - 6 * 60 * 60 * 1000)
    .sort((a, b) => a.at - b.at)
}
