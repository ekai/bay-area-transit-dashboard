import { createRequire } from 'module'
import { createTtlCache } from '../lib/cache.js'
import { fetchWithTimeout } from '../lib/http.js'
import { milesBetween } from '../lib/geo.js'
import { requireKey } from '../lib/keys.js'
import { runsNear } from '../lib/relevance.js'
import { getSettings, settingsSaved, type LatLng } from '../lib/settings.js'
import {
  destinationFromJourney,
  extractMonitoredVisits,
  lineFromJourney,
  timeFromJourney,
} from './actransit/siri.js'
import { firstString } from './actransit/util.js'
import {
  getScheduledRuns,
  getTimetableLines,
  getTimetableStops,
  timeIntoRun,
  type TimetableLine,
  type TimetableStop,
} from './timetable.js'

const require = createRequire(import.meta.url)
const gtfs = require('gtfs-realtime-bindings')

/**
 * Departures from any 511 transit operator's stops, for the Buses & Light Rail and Caltrain cards.
 * Stops are chosen per device, so this serves any stop rather than fixed ones.
 *
 * 511 allows 60 requests an hour per key, shared with traffic, alerts and AC Transit. Every 511
 * response carries a RateLimit-Remaining header; departures are cached for longer as that runs
 * low, so these cards slow down rather than starve the rest of the dashboard.
 */

export const AGENCIES = {
  SF: 'SF Muni',
  CT: 'Caltrain',
  AC: 'AC Transit',
  GG: 'Golden Gate Transit',
  MA: 'Marin Transit',
  SC: 'VTA',
} as const
export type Agency = keyof typeof AGENCIES
/**
 * Shown from the timetable with live times over it, rather than live alone: many of their buses are
 * too far apart, and it says which only let people off. One request covers all of an operator's
 * stops, where StopMonitoring takes one each.
 */
export const fromTimetable = (agency: Agency) => ['SF', 'AC', 'GG', 'MA', 'SC'].includes(agency)
export const isAgency = (v: unknown): v is Agency =>
  typeof v === 'string' && Object.keys(AGENCIES).includes(v)

/** A stop and whose it is, "SF:16992": operators number their stops separately. */
export type StopRef = `${Agency}:${string}`

/** Stop ids are numeric in 511. */
export function parseRef(ref: string): { agency: Agency; id: string } | null {
  const [, agency, id] = /^([A-Z]{2}):(\d{1,7})$/.exec(ref) ?? []
  return isAgency(agency) ? { agency, id } : null
}

export interface StopChoice {
  /**
   * One name can cover several stops: both platforms of "Metro Embarcadero Station", or a corner
   * where two operators' buses call.
   */
  name: string
  ids: StopRef[]
  /** The lines to show there, "AC:51A:0"; all of them when absent. */
  lines?: string[]
}

export interface Departure {
  /** The route's short id for a badge: "14", "N", "Local". */
  line: string
  /** Its name, when that says more than the id: "Mission", "Judah". */
  name?: string
  destination: string
  /** GTFS direction_id, where there's a timetable to say. */
  direction?: string
  /** Epoch ms. */
  at: number
  /** Predicted from vehicle positions, rather than the timetable. */
  live: boolean
  /** The run's GTFS trip id, which finds it in the trip updates feed (see getNextDepartures). */
  trip?: string
}

export interface StopDepartures {
  id: StopRef
  departures: Departure[]
  error?: string
}

const BASE = 'https://api.511.org/transit'
const MAX_DEPARTURES = 8
/** Of each line, for a stop where only some lines are wanted. */
const MAX_PER_LINE = 5

/** The most recent RateLimit-Remaining 511 reported, and when. */
const budget = { remaining: 60, at: 0 }

/** Cache departures for longer as the hourly quota runs down. */
function departuresTtl(): number {
  const fresh = Date.now() - budget.at < 60 * 60 * 1000
  const left = fresh ? budget.remaining : 60
  if (left > 30) return 2 * 60 * 1000
  if (left > 15) return 5 * 60 * 1000
  return 10 * 60 * 1000
}

export const quotaLow = () => departuresTtl() > 2 * 60 * 1000

class RateLimited extends Error {}

export const describe511Error = (err: unknown) =>
  err instanceof RateLimited
    ? 'Paused: 511’s hourly limit was reached'
    : 'Couldn’t reach 511 for live times'

export async function fetch511(path: string) {
  const key = requireKey('API_511_TOKEN')
  const sep = path.includes('?') ? '&' : '?'
  const res = await fetchWithTimeout(
    `${BASE}/${path}${sep}api_key=${encodeURIComponent(key)}`,
    {},
    20_000
  )
  const remaining = Number(res.headers.get('ratelimit-remaining'))
  if (Number.isFinite(remaining)) Object.assign(budget, { remaining, at: Date.now() })
  if (res.status === 429) throw new RateLimited('511 rate limit reached')
  if (!res.ok) throw new Error(`511 HTTP ${res.status}`)
  return res
}

async function get511(path: string): Promise<unknown> {
  const res = await fetch511(`${path}${path.includes('?') ? '&' : '?'}format=json`)
  /** 511 prefixes its JSON with a byte-order mark. */
  return JSON.parse((await res.text()).replace(/^\uFEFF/, ''))
}

// ---------------------------------------------------------------- stops

type StopRow = TimetableStop

/** Stop lists change with service changes, not daily; one call per operator per day. */
const stopsCache = createTtlCache<StopRow[] | null>({
  ttlMs: 24 * 60 * 60 * 1000,
  maxEntries: Object.keys(AGENCIES).length,
  shouldCache: (r) => r !== null,
})

/** An operator's stops, from 511's list of them. */
async function listedStops(agency: Agency): Promise<StopRow[]> {
  const data = (await get511(`stops?operator_id=${agency}`)) as {
    Contents?: {
      dataObjects?: {
        ScheduledStopPoint?: {
          id?: string
          Name?: string
          Location?: { Latitude?: string; Longitude?: string }
        }[]
      }
    }
  }
  return (data.Contents?.dataObjects?.ScheduledStopPoint ?? []).flatMap((s): StopRow[] => {
    if (!s.id || !s.Name) return []
    const point = { lat: Number(s.Location?.Latitude), lng: Number(s.Location?.Longitude) }
    return [{ id: s.id, name: s.Name.trim(), point: point.lat && point.lng ? point : null }]
  })
}

/**
 * "Palo Alto Caltrain Station Northbound" and "… Southbound" are one station, and so are "San Rafael
 * Transit Center-Platform A" and "… B", and "Milpitas BART (Bay 3)" and "… (Bay 5)".
 */
const stationName = (name: string) =>
  name.replace(/ (North|South)bound$|-(Platform|Bay|Bus Plaza Bay) \w+$| \(Bay \w+\)$/i, '')

async function loadStops(agency: Agency): Promise<StopRow[] | null> {
  try {
    /** A timetable that's loaded anyway says where its buses can be boarded. */
    return fromTimetable(agency)
      ? await getTimetableStops(agency, downloadTimetable(agency))
      : await listedStops(agency)
  } catch (err) {
    console.log(`[transit] ${agency} stops failed:`, err instanceof Error ? err.message : err)
    return null
  }
}

/** A bus station's bays are one choice; Caltrain's platforms stay a choice of direction. */
const placeName = (agency: Agency, name: string) =>
  fromTimetable(agency) ? stationName(name) : name

/** Stops of one name farther apart than this aren't two sides of the same street. */
const SAME_PLACE_MI = 0.3

interface Place {
  /** What each operator calls it; the first is the one shown. */
  names: string[]
  stops: (StopRow & { ref: StopRef })[]
}

/**
 * Operators' stops gathered into places: the stops one of them gives the same name, joined with
 * another's when they're close by and share a name or a number. Golden Gate Transit and Marin
 * Transit number their stops alike but often name them differently.
 */
function gatherPlaces(lists: { agency: Agency; rows: StopRow[] }[]): Place[] {
  const places = new Set<Place>()
  const byKey = new Map<string, Set<Place>>()
  const keysOf = (p: Place) => new Set([...p.names, ...p.stops.map((s) => `#${s.id}`)])
  for (const { agency, rows } of lists) {
    const groups = new Map<string, Place>()
    for (const row of rows) {
      const name = placeName(agency, row.name)
      const stop = { ...row, ref: `${agency}:${row.id}` as StopRef }
      const group = groups.get(name)
      if (group) group.stops.push(stop)
      else groups.set(name, { names: [name], stops: [stop] })
    }
    /** Joined to the other operators' places only, so one operator's own names stay apart. */
    for (const place of [...groups.values()]) {
      const close = (other: Place) =>
        other.stops.some((a) =>
          place.stops.some(
            (b) => a.point && b.point && milesBetween(a.point, b.point) <= SAME_PLACE_MI
          )
        )
      const matches = new Set([...keysOf(place)].flatMap((k) => [...(byKey.get(k) ?? [])]))
      const same = [...matches].filter(close)
      const joined: Place = {
        names: [...new Set([...same, place].flatMap((p) => p.names))],
        stops: [...same, place].flatMap((p) => p.stops),
      }
      for (const old of same) {
        places.delete(old)
        for (const k of keysOf(old)) byKey.get(k)?.delete(old)
      }
      places.add(joined)
      for (const k of keysOf(joined)) byKey.set(k, (byKey.get(k) ?? new Set()).add(joined))
    }
  }
  return [...places]
}

/** Long enough for 511 on a good day; a search shouldn't wait on one operator for the others. */
const SEARCH_WAIT_MS = 4000

const within = <T>(ms: number, p: Promise<T>): Promise<T | null> => {
  let timer: NodeJS.Timeout
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms)
  })
  return Promise.race([p, late]).finally(() => clearTimeout(timer))
}

/**
 * The operators' stop lists; `missing` names the ones 511 hasn't given. Those that come after
 * `waitMs` are still kept, for the next time.
 */
async function stopLists(agencies: Agency[], waitMs?: number) {
  requireKey('API_511_TOKEN')
  const all = await Promise.all(
    agencies.map(async (agency) => {
      const rows = stopsCache.get(agency, () => loadStops(agency))
      return { agency, rows: await (waitMs ? within(waitMs, rows) : rows) }
    })
  )
  return {
    lists: all.flatMap(({ agency, rows }) => (rows ? [{ agency, rows }] : [])),
    missing: all.filter((l) => !l.rows).map((l) => AGENCIES[l.agency]),
  }
}

/**
 * Up to `limit` stops whose name matches every word typed, best first: a name starting with the
 * query, then a word starting with it, then any match. `error` says whose stops couldn't be had.
 */
export async function searchStops(
  agencies: Agency[],
  q: string,
  limit = 15
): Promise<{ stops: StopChoice[]; error?: string }> {
  const { lists, missing } = await stopLists(agencies, SEARCH_WAIT_MS)
  const error = missing.length
    ? { error: `511 hasn’t sent the ${missing.join(' or ')} stops yet. Try again in a moment.` }
    : {}
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return { stops: [], ...error }
  const query = words.join(' ')
  const startsWord = new RegExp(`\\b${query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)
  const rank = (name: string) => {
    const n = name.toLowerCase()
    if (n.startsWith(query)) return 0
    return startsWord.test(n) ? 1 : 2
  }
  const stops = gatherPlaces(lists)
    .flatMap((p) => {
      /** Shown by the name that was typed, when operators call it different things. */
      const [name] = p.names
        .filter((n) => words.every((w) => n.toLowerCase().includes(w)))
        .sort((a, b) => rank(a) - rank(b))
      return name ? [{ name, ids: p.stops.map((s) => s.ref).sort() }] : []
    })
    .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name))
    .slice(0, limit)
  return { stops, ...error }
}

function nearestRow(rows: StopRow[], home: LatLng, maxMiles: number) {
  let best: { row: StopRow; point: LatLng; miles: number } | null = null
  for (const row of rows) {
    if (!row.point) continue
    const miles = milesBetween(home, row.point)
    if (miles <= (best?.miles ?? maxMiles)) best = { row, point: row.point, miles }
  }
  return best
}

/** The operator's closest stop to a point, if there's one within `maxMiles`. */
export async function nearestStop(
  agency: Agency,
  home: LatLng,
  maxMiles: number
): Promise<{ id: string; name: string } | null> {
  const { lists } = await stopLists([agency])
  if (!lists[0]) throw new Error(`Couldn’t load the list of ${AGENCIES[agency]} stops from 511`)
  const found = nearestRow(lists[0].rows, home, maxMiles)
  return found && { id: found.row.id, name: found.row.name }
}

/** Stops per card. Those not from a timetable are one 511 request each per refresh, so fewer. */
const MAX_STOPS = 24
const MAX_LIVE_STOPS = 4

/** The stops, in order, that fit on a card. */
export function fitStops(refs: StopRef[]): StopRef[] {
  const live = new Map<string, number>()
  return refs
    .filter((ref) => {
      const agency = parseRef(ref)?.agency
      if (!agency || fromTimetable(agency)) return Boolean(agency)
      live.set(agency, (live.get(agency) ?? 0) + 1)
      return (live.get(agency) ?? 0) <= MAX_LIVE_STOPS
    })
    .slice(0, MAX_STOPS)
}

/** How close a stop has to be for a card to start there; trains and commuter buses are worth
 * going farther for. */
const START_WITHIN_MI: Partial<Record<Agency, number>> = {
  SF: 1,
  AC: 1,
  CT: 6,
  GG: 4,
  MA: 4,
  SC: 2,
}

/** Where a card starts when home isn't near a stop: somewhere everyone passes through. */
const HUBS: (StopChoice & { point: LatLng })[] = [
  {
    name: 'Metro Embarcadero Station',
    ids: ['SF:16992', 'SF:17217'],
    point: { lat: 37.7929, lng: -122.397 },
  },
  {
    name: 'San Rafael Transit Center',
    ids: [
      ...(['GG:44001', 'GG:44002', 'GG:44003'] as const),
      ...(['MA:44001', 'MA:44002', 'MA:44003', 'MA:44005', 'MA:44006'] as const),
    ],
    point: { lat: 37.9711, lng: -122.5226 },
  },
  {
    name: 'Diridon Station',
    ids: ['SC:65374', 'SC:65381'],
    point: { lat: 37.3299, lng: -121.9026 },
  },
  {
    name: 'San Francisco Caltrain Station Southbound',
    ids: ['CT:70012'],
    point: { lat: 37.7764, lng: -122.3947 },
  },
]

/** The stop nearest home, in every direction and whoever's buses call there. */
async function nearestPlace(agencies: Agency[], home: LatLng): Promise<StopChoice | null> {
  /** Operators that are nowhere near aren't worth a download. */
  const { lists } = await stopLists(agencies.filter((a) => a === 'CT' || runsNear(a, home)))
  const nearest = lists
    .flatMap(({ agency, rows }) => {
      const found = nearestRow(rows, home, START_WITHIN_MI[agency] ?? 0)
      return found ? [{ ...found, ref: `${agency}:${found.row.id}` as StopRef }] : []
    })
    .sort((a, b) => a.miles - b.miles)
    .at(0)
  if (!nearest) return null
  /** Here Caltrain's two platforms do go together. */
  const merged = lists.map(({ agency, rows }) => ({
    agency,
    rows: rows.map((r) => ({ ...r, name: stationName(r.name) })),
  }))
  const place = gatherPlaces(merged).find((p) => p.stops.some((s) => s.ref === nearest.ref))
  if (!place) return null
  const away = (s: StopRow) => (s.point ? milesBetween(nearest.point, s.point) : Infinity)
  const near = place.stops
    .filter((s) => away(s) <= SAME_PLACE_MI)
    .sort((a, b) => away(a) - away(b))
    .map((s) => s.ref)
  return { name: place.names[0], ids: fitStops(near).sort() }
}

/**
 * The household's AC Transit stops, which the phone widget and notifications follow, as a card
 * takes them; the nearest to home when none have been chosen.
 */
export async function householdStops(): Promise<StopChoice[]> {
  const { buses, home } = getSettings()
  if (!buses) {
    const stop = await nearestStop('AC', home, START_WITHIN_MI.AC ?? 1)
    return stop ? [{ name: stop.name, ids: [`AC:${stop.id}`] }] : []
  }
  return Promise.all(
    [...new Set(buses.map((b) => b.stop))].map(async (stop): Promise<StopChoice> => {
      const here = buses.filter((b) => b.stop === stop)
      const choice: StopChoice = { name: here[0].stopName, ids: [`AC:${stop}`] }
      if (here.some((b) => !b.line)) return choice
      const known = await getTimetableLines('AC', stop, downloadTimetable('AC')).catch(() => [])
      const lines = here.flatMap(({ line }) => {
        const ways = known.filter((l) => l.line === line).map((l) => l.direction)
        return (ways.length > 0 ? ways : ['0', '1']).map((way) => `AC:${line}:${way}`)
      })
      return { ...choice, lines }
    })
  )
}

/**
 * Where a card starts until its stops are picked: the household's AC Transit stops if it has
 * chosen any, and the stop nearest home; or the nearest hub when there's neither (or no home yet).
 */
export async function startingStops(agencies: Agency[]): Promise<StopChoice[]> {
  const home = settingsSaved() ? getSettings().home : HUBS[0].point
  const hubs = HUBS.filter((h) => agencies.some((a) => h.ids[0].startsWith(`${a}:`)))
    .sort((a, b) => milesBetween(home, a.point) - milesBetween(home, b.point))
    .slice(0, 1)
    .map(({ name, ids }) => ({ name, ids }))
  if (!settingsSaved()) return hubs
  const chosen =
    agencies.includes('AC') && getSettings().buses?.length ? await householdStops() : []
  const others = chosen.length > 0 ? agencies.filter((a) => a !== 'AC') : agencies
  const nearest = await nearestPlace(others, home)
  const stops = [...chosen, ...(nearest ? [nearest] : [])]
  return stops.length > 0 ? stops : hubs
}

// ---------------------------------------------------------------- departures

interface CachedDepartures {
  value: StopDepartures
  at: number
}

const departureCache = new Map<string, CachedDepartures>()
/** Stops in use across devices; plenty, and bounded for a shared deployment. */
const MAX_CACHED_STOPS = 100

/** A cached answer can be minutes old (longer when the quota is low): drop what has left. */
const stillAhead = (v: StopDepartures): StopDepartures => ({
  ...v,
  departures: v.departures.filter((d) => d.at >= Date.now() - 30 * 1000),
})
const inFlight = new Map<string, Promise<StopDepartures>>()

/** 511 shouts route names ("MISSION", "JUDAH"); title-case them, keeping short codes like "BART". */
const titleCase = (s: string) =>
  s.length <= 4
    ? s
    : s
        .toLowerCase()
        .replace(/(^|[\s/-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase())

function isLive(journey: Record<string, unknown>): boolean {
  const call = (journey.MonitoredCall ?? journey.monitoredCall) as
    Record<string, unknown> | undefined
  return Boolean(
    call && firstString(call.ExpectedDepartureTime ?? call.ExpectedArrivalTime ?? undefined)
  )
}

/** 511 once answered for a Caltrain station with an AC Transit stop's buses. */
export function isForStop(visit: Record<string, unknown>, agency: Agency, id: string): boolean {
  const journey = visit.MonitoredVehicleJourney as Record<string, unknown> | undefined
  const stop = firstString(visit.MonitoringRef)
  const operator = firstString(journey?.OperatorRef)
  return (!stop || stop === id) && (!operator || operator === agency)
}

async function stopVisits(agency: Agency, id: string) {
  const path = `StopMonitoring?agency=${agency}&stopCode=${encodeURIComponent(id)}`
  for (let attempt = 0; attempt < 2; attempt++) {
    const visits = extractMonitoredVisits(await get511(path))
    if (visits.every((v) => isForStop(v, agency, id))) return visits
    console.log(`[transit] 511 answered ${agency}:${id} with another stop's departures`)
  }
  throw new Error('511 answered for another stop')
}

async function loadDepartures(agency: Agency, id: string): Promise<Departure[]> {
  const visits = await stopVisits(agency, id)
  const now = Date.now()
  const departures: Departure[] = []
  for (const visit of visits) {
    const journey = (visit.MonitoredVehicleJourney ?? visit.monitoredVehicleJourney) as
      Record<string, unknown> | undefined
    if (!journey) continue
    const at = timeFromJourney(journey)
    if (at === null || at < now - 30 * 1000) continue
    const ref = firstString(journey.LineRef ?? journey.lineRef)
    const published = firstString(journey.PublishedLineName ?? journey.publishedLineName)
    const line = ref ?? lineFromJourney(journey)
    const routeName =
      published && published.toLowerCase() !== line.toLowerCase() ? titleCase(published) : undefined
    const frame = journey.FramedVehicleJourneyRef as Record<string, unknown> | undefined
    const trip = firstString(frame?.DatedVehicleJourneyRef)
    departures.push({
      line,
      ...(routeName ? { name: routeName } : {}),
      destination: destinationFromJourney(journey),
      at,
      live: isLive(journey),
      ...(trip ? { trip } : {}),
    })
  }
  return departures.sort((a, b) => a.at - b.at).slice(0, MAX_DEPARTURES)
}

/**
 * One stop's next departures, from the adaptive cache. A failed refresh keeps showing the last good
 * answer (marked with the error) rather than blanking the card.
 */
export async function getDepartures(ref: StopRef): Promise<StopDepartures> {
  const { agency, id } = parseRef(ref) ?? {}
  if (!agency || !id) return { id: ref, departures: [], error: 'Unknown stop' }
  const hit = departureCache.get(ref)
  if (hit && Date.now() - hit.at < departuresTtl()) return stillAhead(hit.value)
  const pending = inFlight.get(ref)
  if (pending) return pending
  const load = fromTimetable(agency) ? timetableDepartures : loadDepartures
  const loading = load(agency, id)
    .then((departures) => {
      const value = { id: ref, departures }
      departureCache.delete(ref)
      departureCache.set(ref, { value, at: Date.now() })
      /** Maps keep insertion order, so the first key is the stalest. */
      if (departureCache.size > MAX_CACHED_STOPS) {
        departureCache.delete(departureCache.keys().next().value as string)
      }
      return value
    })
    .catch((err: unknown): StopDepartures => {
      const error = describe511Error(err)
      console.log(`[transit] ${ref} failed:`, err instanceof Error ? err.message : err)
      return hit ? { ...stillAhead(hit.value), error } : { id: ref, departures: [], error }
    })
    .finally(() => inFlight.delete(ref))
  inFlight.set(ref, loading)
  return loading
}

// ---------------------------------------------------------------- lines

export interface LineChoice extends TimetableLine {
  agency: Agency
}

/** Enough to tell which way a line goes, without every short run's end. */
const MAX_DESTINATIONS = 2

/** The lines at these stops, once each way however many of the stops they call at. */
export async function getLines(refs: StopRef[]): Promise<LineChoice[]> {
  requireKey('API_511_TOKEN')
  const found = new Map<string, LineChoice>()
  for (const ref of refs) {
    const { agency, id } = parseRef(ref) ?? {}
    if (!agency || !id || !fromTimetable(agency)) continue
    for (const l of await getTimetableLines(agency, id, downloadTimetable(agency))) {
      const key = `${agency}:${l.line}:${l.direction}`
      const destinations = [
        ...(found.get(key)?.destinations ?? []),
        ...l.destinations.map(tidyDestination),
      ]
      found.set(key, { ...l, agency, destinations: [...new Set(destinations)] })
    }
  }
  return [...found.values()]
    .map((l) => ({ ...l, destinations: l.destinations.slice(0, MAX_DESTINATIONS) }))
    .sort(
      (a, b) =>
        a.line.localeCompare(b.line, 'en', { numeric: true }) ||
        a.direction.localeCompare(b.direction)
    )
}

// ---------------------------------------------------------------- the next few after one

export interface NextDeparture {
  trip: string
  line: string
  /** Epoch ms. */
  at: number
  live: boolean
  /** From the timetable; the trip updates feed doesn't say where a run ends. */
  destination?: string
}

type TripUpdateEntity = {
  tripUpdate?: {
    trip?: { tripId?: string; routeId?: string; scheduleRelationship?: number }
    stopTimeUpdate?: {
      stopId?: string
      scheduleRelationship?: number
      arrival?: { time?: unknown }
      departure?: { time?: unknown }
    }[]
  }
}

const TRIP_CANCELED = 3
const STOP_SKIPPED = 1

interface Upcoming {
  /** Stop id → every predicted departure there, in order. */
  byStop: Map<string, NextDeparture[]>
  /** Trip id → the first of its predictions: where, and when in epoch ms. */
  firsts: Map<string, { stop: string; at: number }>
  canceled: Set<string>
  /** "trip stop" for the stops that a run will pass by. */
  skipped: Set<string>
}

/**
 * An operator's whole trip updates feed, indexed by stop. StopMonitoring lists only three
 * departures per line; this has every run for the next couple of hours, for one request however
 * many stops are looked at.
 */
const upcomingCache = createTtlCache<Upcoming>({
  ttlMs: departuresTtl,
  maxEntries: Object.keys(AGENCIES).length,
})

async function loadUpcoming(agency: Agency): Promise<Upcoming> {
  const res = await fetch511(`tripupdates?agency=${agency}`)
  const feed = gtfs.transit_realtime.FeedMessage.decode(new Uint8Array(await res.arrayBuffer()))
  const byStop: Upcoming['byStop'] = new Map()
  const firsts: Upcoming['firsts'] = new Map()
  const canceled = new Set<string>()
  const skipped = new Set<string>()
  for (const { tripUpdate } of feed.entity as TripUpdateEntity[]) {
    const { tripId, routeId, scheduleRelationship } = tripUpdate?.trip ?? {}
    if (!tripId) continue
    if (scheduleRelationship === TRIP_CANCELED) {
      canceled.add(tripId)
      continue
    }
    if (!routeId) continue
    for (const s of tripUpdate?.stopTimeUpdate ?? []) {
      if (s.scheduleRelationship === STOP_SKIPPED) {
        skipped.add(`${tripId} ${s.stopId}`)
        continue
      }
      /** Protobuf int64s arrive as Long objects; an absent time reads as 0. */
      const at = (Number(s.departure?.time ?? 0) || Number(s.arrival?.time ?? 0)) * 1000
      if (!s.stopId || !at) continue
      if (at < (firsts.get(tripId)?.at ?? Infinity)) firsts.set(tripId, { stop: s.stopId, at })
      const list = byStop.get(s.stopId)
      const departure = { trip: tripId, line: routeId, at, live: true }
      if (list) list.push(departure)
      else byStop.set(s.stopId, [departure])
    }
  }
  for (const list of byStop.values()) list.sort((a, b) => a.at - b.at)
  return { byStop, firsts, canceled, skipped }
}

/** Trip ids repeat daily, so a live time only belongs to a scheduled one this close to it. */
const SAME_RUN_MS = 6 * 60 * 60 * 1000

/**
 * 511 can say that a bus waiting at its first stop is about to leave, as much as half an hour early.
 * Believing it lists the bus too soon, then drops it before it has left. It's how early the run would
 * start that gives this away: one that starts on time can still gain 15 minutes on its timetable.
 */
const TOO_EARLY_MS = 5 * 60 * 1000

/** Far enough to reach Monday from a Friday night, at a stop with only weekday buses. */
const DAYS_AHEAD: Partial<Record<Agency, number>> = { SF: 3, AC: 3, GG: 3, MA: 3, SC: 3 }

export const downloadTimetable = (agency: Agency) => async () =>
  Buffer.from(await (await fetch511(`datafeeds?operator_id=${agency}`)).arrayBuffer())

/**
 * "San Francisco Financial District" → "SF Financial District": the end is what tells them apart.
 * SF Muni writes "Drumm + Clay", "Fisherman`s Wharf" and the odd "WEST PORTAL STATION".
 */
const tidyDestination = (destination: string) =>
  (/\p{Ll}/u.test(destination) ? destination : titleCase(destination))
    .replace(/^San Francisco (?=\S)/, 'SF ')
    .replace(/ \+ /g, ' & ')
    .replace(/`/g, '’')

/** SF Muni's routes have names that people use; the others' only list where they go. */
const routeName = (agency: Agency, name: string) =>
  agency === 'SF' && name ? { name: titleCase(name) } : {}

type Run = NextDeparture & { name?: string; direction?: string; dropOffOnly?: boolean }

const NOTHING_LIVE: Upcoming = {
  byStop: new Map(),
  firsts: new Map(),
  canceled: new Set(),
  skipped: new Set(),
}

/** Nothing this far off has live times yet, so there's no need to spend a request asking. */
const LIVE_WITHIN_MS = 2 * 60 * 60 * 1000

/**
 * Every departure ahead at a stop: the timetable, with live times where there are any. Either
 * source alone still gives an answer; only losing both is an error.
 */
async function timetableAhead(agency: Agency, stop: string, around: number): Promise<Run[]> {
  const now = Date.now()
  const [scheduled] = await Promise.allSettled([
    getScheduledRuns(agency, stop, around, downloadTimetable(agency), DAYS_AHEAD[agency]),
  ])
  const timetable = scheduled.status === 'fulfilled' ? scheduled.value : []
  const soon =
    scheduled.status === 'rejected' || timetable.some((t) => Math.abs(t.at - now) < LIVE_WITHIN_MS)
  const [live] = await Promise.allSettled([
    soon ? upcomingCache.get(agency, () => loadUpcoming(agency)) : NOTHING_LIVE,
  ])
  if (live.status === 'rejected' && scheduled.status === 'rejected') throw live.reason
  for (const r of [live, scheduled]) {
    if (r.status === 'rejected') {
      console.log(
        `[transit] ${agency} next:`,
        r.reason instanceof Error ? r.reason.message : r.reason
      )
    }
  }
  const upcoming = live.status === 'fulfilled' ? live.value : NOTHING_LIVE
  const predicted = upcoming.byStop.get(stop) ?? []
  const sameRun = (a: { trip: string; at: number }, b: { trip: string; at: number }) =>
    a.trip === b.trip && Math.abs(a.at - b.at) < SAME_RUN_MS
  /** The nearest in time, since a loop can bring one run past a stop twice. */
  const closest = <T extends { trip: string; at: number }>(
    all: T[],
    to: { trip: string; at: number }
  ) =>
    all
      .filter((p) => sameRun(p, to))
      .sort((a, b) => Math.abs(a.at - to.at) - Math.abs(b.at - to.at))
      .at(0)
  /** The feed can predict just one of those two, which is then only the nearer one's. */
  const predictionFor = (t: (typeof timetable)[number]) => {
    const prediction = closest(predicted, t)
    return prediction && closest(timetable, prediction) === t ? prediction : undefined
  }
  const today = (t: { at: number }) => Math.abs(t.at - now) < SAME_RUN_MS
  /**
   * Running, with predictions for later stops only: it's early, and has been. (None for this stop
   * can also mean it's farther off than the predictions go.)
   */
  const hasBeen = async (t: { trip: string; at: number; startsAt: number }) => {
    const first = upcoming.firsts.get(t.trip)
    if (!first || !today(t) || t.startsAt > now || t.at < now) return false
    const next = await timeIntoRun(agency, t.trip, first.stop, downloadTimetable(agency))
    return next !== null && t.at - t.startsAt <= next
  }
  /**
   * Should have started, and there's no sign of it. SF Muni's and AC Transit's feeds have about nine
   * runs in ten, and most of those missing never turn up; the others' haven't been checked.
   */
  const isNotOut = (t: { trip: string; at: number; startsAt: number }) =>
    (agency === 'SF' || agency === 'AC') &&
    upcoming.firsts.size > 0 &&
    today(t) &&
    t.startsAt <= now &&
    !upcoming.firsts.has(t.trip)
  const listed: Run[] = []
  for (const run of timetable) {
    const { name, startsAt, ...t } = run
    if (today(t)) {
      if (upcoming.canceled.has(t.trip) || upcoming.skipped.has(`${t.trip} ${stop}`)) continue
    }
    const prediction = predictionFor(run)
    if (!prediction && (isNotOut({ ...t, startsAt }) || (await hasBeen({ ...t, startsAt }))))
      continue
    const tooEarly =
      prediction &&
      startsAt > now &&
      startsAt - (upcoming.firsts.get(t.trip)?.at ?? startsAt) > TOO_EARLY_MS &&
      t.at - prediction.at > TOO_EARLY_MS
    listed.push({
      ...t,
      ...routeName(agency, name),
      destination: tidyDestination(t.destination),
      live: false,
      ...(tooEarly ? {} : prediction),
    })
  }
  const extra = predicted.filter((p) => !timetable.some((t) => sameRun(p, t)))
  return [...listed, ...extra].sort((a, b) => a.at - b.at)
}

/** Only as many as a card without line choices can show: the first few, whatever their line. */
export const firstFew = (v: StopDepartures): StopDepartures => ({
  ...v,
  departures: v.departures.slice(0, MAX_DEPARTURES),
})

/**
 * A stop's departures for the operators shown from a timetable (see fromTimetable): the first few,
 * and the first few of each line each way, which the frequent lines would otherwise crowd out.
 */
async function timetableDepartures(agency: Agency, id: string): Promise<Departure[]> {
  const from = Date.now() - 30 * 1000
  const ofLine = new Map<string, number>()
  return (await timetableAhead(agency, id, Date.now()))
    .filter((d) => !d.dropOffOnly && d.at >= from)
    .filter((d, i) => {
      const line = `${d.line}:${d.direction ?? ''}`
      const before = ofLine.get(line) ?? 0
      ofLine.set(line, before + 1)
      return i < MAX_DEPARTURES || before < MAX_PER_LINE
    })
    .map(({ line, name, destination, direction, at, live, trip }) => ({
      line,
      ...(name ? { name } : {}),
      destination: destination ?? `Route ${line}`,
      ...(direction === undefined ? {} : { direction }),
      at,
      live,
      trip,
    }))
}

/**
 * The `count` departures after one already on the card, at the same stop: the same line, or on
 * Caltrain any train, since its "lines" are service types and the next Limited may be hours
 * away. The run is found by trip id, since its time drifts between feeds; by time if it's gone.
 */
export async function getNextDepartures(
  { agency, id: stop }: { agency: Agency; id: string },
  line: string,
  after: { at: number; trip?: string },
  count = 3
): Promise<NextDeparture[]> {
  const isTapped = (d: NextDeparture) =>
    d.trip === after.trip && Math.abs(d.at - after.at) < SAME_RUN_MS
  let all: Run[]
  if (agency === 'CT') {
    all = await timetableAhead(agency, stop, after.at)
  } else if (fromTimetable(agency)) {
    const runs = (await timetableAhead(agency, stop, after.at)).filter((d) => d.line === line)
    /** At a few stops a line's buses call both ways. */
    const direction = runs.find(isTapped)?.direction
    all = runs.filter(
      (d) => !d.dropOffOnly && (!direction || !d.direction || d.direction === direction)
    )
  } else {
    const { byStop } = await upcomingCache.get(agency, () => loadUpcoming(agency))
    all = (byStop.get(stop) ?? []).filter((d) => d.line === line)
  }
  const found = all.findIndex(isTapped)
  const later = found >= 0 ? all.slice(found + 1) : all.filter((d) => d.at > after.at + 30 * 1000)
  return later
    .slice(0, count)
    .map(({ trip, line, at, live, destination }) => ({ trip, line, at, live, destination }))
}
