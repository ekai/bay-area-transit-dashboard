import { createTtlCache } from '../lib/cache.js'
import {
  defaultFerryTrip,
  FERRY_CHOICES,
  FERRY_OPERATORS,
  membersOf,
  operatorFor,
  terminal,
  terminalForStop,
  type FerryOperator,
} from '../lib/ferry-network.js'
import { safeAlertUrl } from '../lib/gtfs-alerts.js'
import {
  activeServices,
  hhmm,
  readGtfs,
  serviceDate,
  serviceDateOf,
  type GtfsRow,
  type ServiceCalendar,
  type ServiceDate,
} from '../lib/gtfs.js'
import { fetchWithTimeout } from '../lib/http.js'
import { apiKey, requireKey, type KeyName } from '../lib/keys.js'
import { getSettings } from '../lib/settings.js'
import { fetchFerryAlerts, type FerryAlert } from './ferry-alerts.js'

const CACHE_MS = 24 * 60 * 60 * 1000
const GTFS_TIMEOUT_MS = 45_000
const TZ = 'America/Los_Angeles'

/**
 * An operator's GTFS feed, as a zip, from 511: one request a day against the shared hourly quota,
 * and only for the operator on the card. There's deliberately no second source. Trillium still
 * serves SF Bay Ferry's schedule from before November 2026, dated as if it were current, and boats
 * that don't exist are worse than none.
 */
async function downloadGtfs(operator: FerryOperator): Promise<Buffer> {
  const key = requireKey('API_511_TOKEN')
  const resp = await fetchWithTimeout(
    `https://api.511.org/transit/datafeeds?api_key=${encodeURIComponent(key)}&operator_id=${operator}`,
    {},
    GTFS_TIMEOUT_MS
  )
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
  return Buffer.from(await resp.arrayBuffer())
}

/** One stop of one boat. Times are "HH:MM" and may exceed 24:00. */
interface Call {
  terminal: string | undefined
  stopName: string
  arrive: string
  depart: string
  boards: boolean
  alights: boolean
}

interface Boat {
  serviceId: string
  routeId: string
  /** Short name as 511's alerts use it, e.g. "SEA" (Alameda Seaplane). */
  route: string
  calls: Call[]
}

interface Timetable extends ServiceCalendar {
  boats: Boat[]
  /** Every route's short name → long name, e.g. "VJO" → "Vallejo", for matching untagged alerts. */
  routeNames: Record<string, string>
  /** Short name → the operator's page for it, which lists its current notices. */
  routePages: Record<string, string>
}

const timetableCache = createTtlCache<Timetable>({ ttlMs: CACHE_MS, maxEntries: 3 })
/**
 * After a failed load, wait this long before trying again. Failures aren't cached, so without it
 * every ferry refresh from every device would download again, on a quota that's shared.
 */
const RETRY_AFTER_FAILURE_MS = 15 * 60 * 1000
const failedAt = new Map<FerryOperator, number>()

/** The operator's timetable, or null while it can't be had. */
async function getTimetable(operator: FerryOperator): Promise<Timetable | null> {
  if (Date.now() - (failedAt.get(operator) ?? 0) < RETRY_AFTER_FAILURE_MS) return null
  try {
    return await timetableCache.get(operator, () => loadTimetable(operator))
  } catch (err) {
    failedAt.set(operator, Date.now())
    console.error(`[ferry] ${operator} load failed:`, err instanceof Error ? err.message : err)
    return null
  }
}

async function loadTimetable(operator: FerryOperator): Promise<Timetable> {
  const files = await readGtfs(await downloadGtfs(operator), [
    'stops',
    'trips',
    'routes',
    'stop_times',
  ])
  const stopNames = new Map(files.stops.map((s) => [s.stop_id, s.stop_name ?? '']))
  const shortName = (r: GtfsRow) => r.route_short_name || r.route_id
  const routeOf = new Map(files.routes.map((r) => [r.route_id, shortName(r)]))

  const callsOf = new Map<string, GtfsRow[]>()
  for (const st of files.stop_times) {
    callsOf.set(st.trip_id, [...(callsOf.get(st.trip_id) ?? []), st])
  }
  const boats = files.trips.map((t): Boat => {
    const rows = callsOf.get(t.trip_id) ?? []
    rows.sort((a, b) => Number(a.stop_sequence) - Number(b.stop_sequence))
    return {
      serviceId: t.service_id,
      routeId: t.route_id,
      route: routeOf.get(t.route_id) ?? t.route_id,
      calls: rows.map((c) => {
        const stopName = stopNames.get(c.stop_id) ?? c.stop_id
        return {
          terminal: terminalForStop(operator, stopName),
          stopName,
          arrive: hhmm(c.arrival_time || c.departure_time) ?? '',
          depart: hhmm(c.departure_time || c.arrival_time) ?? '',
          /** GTFS's 1 means none. */
          boards: c.pickup_type !== '1',
          alights: c.drop_off_type !== '1',
        }
      }),
    }
  })

  return {
    ...files.services,
    boats,
    routeNames: Object.fromEntries(
      files.routes.map((r) => [shortName(r), r.route_long_name ?? ''])
    ),
    routePages: Object.fromEntries(
      files.routes.flatMap((r) => {
        const page = safeAlertUrl(r.route_url ?? '', FERRY_OPERATORS[operator].hosts)
        return page ? [[shortName(r), page]] : []
      })
    ),
  }
}

/**
 * A feed only runs a few weeks ahead (and may lapse before the next one is posted). Past its end,
 * use the same weekday from its final weeks rather than showing no ferries at all.
 */
function servicesFor(tt: Timetable, date: ServiceDate): Set<string> {
  const direct = activeServices(tt, date)
  const lastDay = tt.calendar.reduce((m, c) => (c.end > m ? c.end : m), '')
  if (direct.size > 0 || date.ymd <= lastDay) return direct
  const last = new Date(
    `${lastDay.slice(0, 4)}-${lastDay.slice(4, 6)}-${lastDay.slice(6)}T12:00:00Z`
  )
  const back = ((last.getUTCDay() + 6) % 7) - date.weekday
  last.setUTCDate(last.getUTCDate() - ((back + 7) % 7))
  for (let week = 0; week < 4; week++, last.setUTCDate(last.getUTCDate() - 7)) {
    const ymd = last.toISOString().slice(0, 10).replace(/-/g, '')
    /** Skip a holiday-adjusted week; it isn't representative. */
    if (tt.exceptions.some((x) => x.date === ymd)) continue
    return activeServices(tt, { ...date, ymd })
  }
  return direct
}

/** One sailing in a day's timetable. */
export interface FerrySailing {
  /** "HH:MM" leaving; may exceed 24:00. */
  time: string
  arrive: string
  /** Stops called at in between, short names: ["Oakland"]. */
  via: string[]
  route: string
}

/** A boat's ride between two terminals, if it makes one: boarding at one and landing later on. */
function rideOn(boat: Boat, from: string, to: string): FerrySailing | null {
  const end = boat.calls.findIndex(
    (c, i) =>
      c.terminal === to &&
      c.alights &&
      boat.calls.slice(0, i).some((b) => b.terminal === from && b.boards)
  )
  if (end < 0) return null
  /** The last call at `from` before it: a loop can pass through twice. */
  let start = end - 1
  while (boat.calls[start].terminal !== from || !boat.calls[start].boards) start--
  const { depart } = boat.calls[start]
  if (!depart) return null
  return {
    time: depart,
    arrive: boat.calls[end].arrive,
    via: boat.calls
      .slice(start + 1, end)
      .map((c) => terminal(c.terminal ?? '')?.name ?? c.stopName),
    route: boat.route,
  }
}

/** One day's sailings each way between the chosen ends, with the actual terminals for that day. */
interface Day {
  date: ServiceDate
  from: string
  to: string
  out: FerrySailing[]
  back: FerrySailing[]
}

function dayFor(tt: Timetable, trip: { from: string; to: string }, date: ServiceDate): Day {
  const services = servicesFor(tt, date)
  const running = tt.boats.filter((b) => services.has(b.serviceId))
  const sailings = (from: string, to: string) => {
    const byTime = new Map<string, FerrySailing>()
    for (const boat of running) {
      const ride = rideOn(boat, from, to)
      if (ride && !byTime.has(ride.time)) byTime.set(ride.time, ride)
    }
    /** Zero-padded "HH:MM", so string order is time order, after-midnight ("24:30") last. */
    return [...byTime.values()].sort((a, b) => a.time.localeCompare(b.time))
  }
  /** Of Alameda's two, the first with any boats that day. */
  const days = membersOf(trip.from).flatMap((from) =>
    membersOf(trip.to).map((to): Day => ({
      date,
      from,
      to,
      out: sailings(from, to),
      back: sailings(to, from),
    }))
  )
  return days.find((d) => d.out.length > 0 || d.back.length > 0) ?? days[days.length - 1]
}

function pacificMinutesNow(): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: TZ,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value])
  )
  return Number(parts.hour) * 60 + Number(parts.minute)
}

/** A day's whole timetable one way, as the card lists it. */
export interface FerryDay {
  /** "Today", "Tomorrow", or "Monday" when there's nothing sooner. */
  label: string
  /** Short weekday: "Thu". */
  day: string
  /** "YYYY-MM-DD", for looking up its sailings. */
  date: string
  /** The ends' short names that day. */
  from: string
  to: string
  /** The boarding terminal in full. */
  place: string
  times: string[]
}

export interface FerryDirection {
  /** The next few, all on `on`'s day. */
  departures: string[]
  on: FerryDay
  today: FerryDay
  /** The next day with boats, for when few of today's remain. */
  next?: FerryDay
}

export interface FerryBoard {
  /** The chosen ends; `from` can be "Alameda", which is one of two terminals on any given day. */
  from: { id: string; name: string }
  to: { id: string; name: string }
  operator: string
  out?: FerryDirection
  back?: FerryDirection
  alerts: FerryAlert[]
  /** A page with the route's current notices. */
  alertsUrl: string
  error?: string
  /** There is no schedule for want of this. */
  needsKey?: KeyName
}

/** A departure stays listed this long: boats leave a little late. */
const GRACE_MIN = 5
const UPCOMING = 5
/** Some routes only run on weekdays, and holidays can make that four days without. */
const LOOK_AHEAD_DAYS = 6

function direction(days: Day[], way: 'out' | 'back'): FerryDirection {
  const listed = days.map((d, i): FerryDay => {
    const [from, to] = way === 'out' ? [d.from, d.to] : [d.to, d.from]
    return {
      label:
        i === 0
          ? 'Today'
          : i === 1
            ? 'Tomorrow'
            : new Date(`${d.date.iso}T12:00:00Z`).toLocaleDateString('en-US', {
                weekday: 'long',
                timeZone: 'UTC',
              }),
      day: d.date.label,
      date: d.date.iso,
      from: terminal(from)?.name ?? from,
      to: terminal(to)?.name ?? to,
      place: terminal(from)?.place ?? from,
      times: d[way].map((s) => s.time),
    }
  })
  const [today, ...later] = listed
  const next = later.find((d) => d.times.length > 0)
  const now = pacificMinutesNow()
  const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3))
  const upcoming = today.times.filter((t) => minutes(t) >= now - GRACE_MIN)
  const on = upcoming.length > 0 || !next ? today : next
  return {
    departures: (on === today ? upcoming : on.times).slice(0, UPCOMING),
    on,
    today,
    ...(next ? { next } : {}),
  }
}

/** The household's terminals, or ones picked from home. */
function currentTrip() {
  const { ferry, home } = getSettings()
  const trip = ferry ?? defaultFerryTrip(home)
  return { trip, operator: operatorFor(trip.from, trip.to) ?? 'SB' }
}

export async function getFerryBoard(): Promise<FerryBoard> {
  const { trip, operator } = currentTrip()
  const { name, page } = FERRY_OPERATORS[operator]
  const named = (id: string) => ({
    id,
    name: FERRY_CHOICES.find((c) => c.id === id)?.name ?? id,
  })
  const board = { from: named(trip.from), to: named(trip.to), operator: name }

  const tt = await getTimetable(operator)
  if (!tt) {
    return {
      ...board,
      alerts: [],
      alertsUrl: page,
      ...(apiKey('API_511_TOKEN')
        ? { error: 'Couldn’t load the ferry schedule' }
        : { needsKey: 'API_511_TOKEN' }),
    }
  }

  const days = Array.from({ length: LOOK_AHEAD_DAYS + 1 }, (_, i) =>
    dayFor(tt, trip, serviceDate(i))
  )
  const out = direction(days, 'out')
  /** Routes on the days listed, in order, so the first is the one on screen. */
  const listed = [out.on, out.today, out.next].map((d) => days.find((x) => x.date.iso === d?.date))
  const routes = [...new Set(listed.flatMap((d) => [...(d?.out ?? []), ...(d?.back ?? [])]))].map(
    (s) => s.route
  )
  const routeIds = tt.boats.filter((b) => routes.includes(b.route)).map((b) => b.routeId)

  const key = apiKey('API_511_TOKEN')
  const alerts = key
    ? await fetchFerryAlerts(key, operator, {
        routes: [...new Set([...routes, ...routeIds])],
        routeNames: tt.routeNames,
        /** San Francisco is in nearly all of them, so it says nothing about which. */
        places: [trip.from, trip.to]
          .flatMap((id) => [id, ...membersOf(id)])
          .filter((id) => id !== 'sf')
          .map((id) => FERRY_CHOICES.find((c) => c.id === id)?.name ?? id),
      })
    : []

  return {
    ...board,
    out,
    back: direction(days, 'back'),
    alerts,
    alertsUrl: tt.routePages[routes[0]] ?? page,
  }
}

/**
 * Every sailing on `date` ("YYYY-MM-DD") one way between the card's terminals, for its popup: the
 * same choice of terminal as the card, so both list the same sailings.
 */
export async function getFerryDay(
  date: string,
  way: 'out' | 'back'
): Promise<{ from: string; to: string; sailings: FerrySailing[] }> {
  const { trip, operator } = currentTrip()
  const tt = await getTimetable(operator)
  if (!tt) throw new Error('No timetable')
  const day = dayFor(tt, trip, serviceDateOf(new Date(`${date}T12:00:00Z`)))
  const [from, to] = way === 'out' ? [day.from, day.to] : [day.to, day.from]
  return {
    from: terminal(from)?.name ?? from,
    to: terminal(to)?.name ?? to,
    sailings: day[way],
  }
}

/**
 * Every terminal boats call at this season, and those one boat reaches from it, for the picker. An
 * operator whose timetable can't be had is left out.
 */
export async function getFerryTerminals() {
  const operators = Object.keys(FERRY_OPERATORS) as FerryOperator[]
  const timetables = await Promise.all(operators.map(getTimetable))
  const direct = new Set<string>()
  for (const tt of timetables) {
    for (const boat of tt?.boats ?? []) {
      const called = [...new Set(boat.calls.flatMap((c) => c.terminal ?? []))]
      for (const a of called) {
        for (const b of called) if (a !== b && rideOn(boat, a, b)) direct.add(`${a}>${b}`)
      }
    }
  }
  const reaches = (a: string, b: string) =>
    operatorFor(a, b) !== undefined &&
    !membersOf(a).some((x) => membersOf(b).includes(x)) &&
    membersOf(a).some((x) =>
      membersOf(b).some((y) => direct.has(`${x}>${y}`) || direct.has(`${y}>${x}`))
    )
  return FERRY_CHOICES.map(({ id, place }) => ({
    id,
    name: place,
    direct: FERRY_CHOICES.filter((c) => reaches(id, c.id)).map((c) => c.id),
  }))
    .filter((c) => c.direct.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name))
}
