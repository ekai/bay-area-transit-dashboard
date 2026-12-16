import { Router } from 'express'
import {
  BRIDGES,
  bridgesFor,
  defaultRoadWatch,
  type BridgeId,
  type RoadWatch,
} from '../lib/bridges.js'
import { createTtlCache } from '../lib/cache.js'
import { reserveGoogleElements } from '../lib/google-budget.js'
import { fetchJsonOrNull, fetchWithTimeout } from '../lib/http.js'
import { getSettings, type LatLng } from '../lib/settings.js'
import { fetchCaltransTunnelAdvisories } from '../services/caltrans-tunnel-news.js'
import { geocode, placeName } from '../services/geocoder.js'
import { getRoadCameras } from '../services/road-cameras.js'
import {
  alongRoutes,
  getDrivingRoutes,
  incidentsAlong,
  routeBounds,
  type RouteIncident,
} from '../services/traffic-route.js'

const router = Router()

/**
 * `?dest=37.79,-122.39` from the card. Coordinates (already geocoded via /geocode) rather than an
 * address, so drive times and the map never re-geocode, and arbitrary text never reaches Google
 * URLs from here.
 */
function parseDest(raw: unknown): LatLng | null {
  if (typeof raw !== 'string') return null
  const m = raw.match(/^(-?\d{1,2}(?:\.\d{1,7})?),(-?\d{1,3}(?:\.\d{1,7})?)$/)
  if (!m) return null
  const lat = Number(m[1])
  const lng = Number(m[2])
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null
}

const tripKey = (a: LatLng, b: LatLng) => `${a.lat},${a.lng};${b.lat},${b.lng}`

/**
 * The drive a request is about: from home to the card's own destination (?dest=), or else to the
 * household's. Null when neither is set. The fixed map view is only right for the latter.
 */
function tripFor(query: Record<string, unknown>) {
  const { home, commute } = getSettings()
  const custom = parseDest(query.dest)
  const dest = custom ?? commute
  return dest ? { home, dest, view: custom ? undefined : commute?.view } : null
}

const NO_DESTINATION = 'Choose a destination first'

export type DrivingTimes = { drivingTime: number | null; reverseDrivingTime: number | null }

/**
 * Google's terms allow no caching of Distance Matrix results, so each live lookup goes to Google
 * and nothing is kept. The card asks for one only while it's on screen, every 15 minutes by day
 * and hourly overnight (see App.tsx); reserveGoogleElements caps the day and the month, after
 * which drive times come from OSRM, without traffic.
 */

/**
 * Requests arriving while a lookup is underway share it, then it's dropped: a page load in dev
 * mounts twice, and two screens can refresh together. Sharing an answer in flight keeps nothing.
 */
const inFlight = new Map<string, Promise<DrivingTimes>>()
/**
 * Was uncached: every /api/traffic hit — per device, per refresh — cost two 511 calls, against a
 * default 511 quota of 60 requests/hour shared with the AC Transit card.
 */
const INCIDENTS_CACHE_MS = 5 * 60 * 1000
export type IncidentData = {
  /** Every bridge's, whichever are shown. */
  bridges: Map<BridgeId, string[]>
  websterPoseyClosures: string[]
  /** Every 511 event with a location, for the route map's markers. */
  mapped: RouteIncident[]
  complete: boolean
}
const incidentsCache = createTtlCache<IncidentData>({
  ttlMs: INCIDENTS_CACHE_MS,
  maxEntries: 1,
  /** A failed feed looks like "no incidents"; don't pin that for the whole TTL. */
  shouldCache: (r) => r.complete,
})

/** Image payload, so allow more headroom than the JSON default. */
const MAP_TIMEOUT_MS = 20_000

/**
 * GET /api/traffic/geocode?q=<address> — resolves a typed destination to coordinates plus a short
 * label for the card ("24 Willie Mays Plz, San Francisco"). 404 when it can't be placed.
 */
router.get('/geocode', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : ''
  if (q.length < 3 || q.length > 200) {
    return res.status(400).json({ error: 'Enter an address' })
  }
  try {
    const result = await geocode(q)
    if (!result) return res.status(404).json({ error: 'Couldn’t find that address' })
    res.json(result)
  } catch (err) {
    console.error('[traffic] Geocode error:', err)
    res.status(502).json({ error: 'Address lookup failed — try again' })
  }
})

/**
 * GET /api/traffic/place-name?lat=&lng= — the town at a point ("Alameda, CA"), for naming a
 * browser-reported location. Coordinates are rounded to ~1 km first; a town needs no more.
 */
router.get('/place-name', async (req, res) => {
  const lat = Number(req.query.lat)
  const lng = Number(req.query.lng)
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 85 || Math.abs(lng) > 180) {
    return res.status(400).json({ error: 'Bad coordinates' })
  }
  try {
    const name = await placeName(lat, lng)
    if (!name) return res.status(404).json({ error: 'No place name here' })
    res.json({ name })
  } catch (err) {
    console.error('[traffic] Place name error:', err)
    res.status(502).json({ error: 'Place name lookup failed' })
  }
})

router.get('/map', async (req, res) => {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY
  if (!apiKey) {
    res.status(503).json({ error: 'Map requires GOOGLE_MAPS_API_KEY' })
    return
  }
  const reverse = req.query.direction === 'reverse'
  const trip = tripFor(req.query)
  if (!trip) {
    res.status(404).json({ error: NO_DESTINATION })
    return
  }
  try {
    const origin = reverse ? trip.dest : trip.home
    const dest = reverse ? trip.home : trip.dest
    const m1 = `color:0x38bdf8|${origin.lat},${origin.lng}`
    const m2 = `color:0xf97316|${dest.lat},${dest.lng}`
    /**
     * The household's own commute can have a hand-tuned view; otherwise Google fits both markers,
     * since a fixed center would leave e.g. San Jose off the edge.
     */
    const { view: v } = trip
    const view = v ? `center=${v.lat},${v.lng}&zoom=${v.zoom}&` : ''
    const url = `https://maps.googleapis.com/maps/api/staticmap?${view}size=600x280&scale=2&markers=${encodeURIComponent(m1)}&markers=${encodeURIComponent(m2)}&key=${apiKey}`
    const resp = await fetchWithTimeout(url, {}, MAP_TIMEOUT_MS)
    if (!resp.ok) {
      res.status(502).json({ error: 'Map service unavailable' })
      return
    }
    const contentType = resp.headers.get('content-type') ?? 'image/png'
    res.setHeader('Content-Type', contentType)
    res.setHeader('Cache-Control', 'public, max-age=600')
    const buffer = await resp.arrayBuffer()
    res.send(Buffer.from(buffer))
  } catch (err) {
    console.error('[traffic] Map error:', err)
    res.status(500).json({ error: 'Failed to fetch map' })
  }
})

/** The routes for a /route or /cameras request: the card's direction and destination. */
async function routesFor(query: Record<string, unknown>) {
  const trip = tripFor(query)
  if (!trip) return null
  return query.direction === 'reverse'
    ? getDrivingRoutes(trip.dest, trip.home)
    : getDrivingRoutes(trip.home, trip.dest)
}

/**
 * GET /api/traffic/route?direction=reverse&dest=lat,lng — route lines for the enlarged map, in the
 * same direction and to the same destination as the card, with the 511 incidents along them.
 */
router.get('/route', async (req, res) => {
  try {
    const result = await routesFor(req.query)
    if (!result) {
      res.status(502).json({ error: 'Route unavailable — try again' })
      return
    }
    /** From the Traffic card's cached 511 read: markers cost no extra requests. */
    const { mapped } = await incidentsCache.get('bay', fetch511Data)
    /** Left out without a key, so the map doesn't claim to show any. */
    const incidents = process.env.API_511_TOKEN ? incidentsAlong(result.routes, mapped) : undefined
    res.json({ ...result, incidents })
  } catch (err) {
    console.error('[traffic] Route error:', err)
    res.status(500).json({ error: 'Failed to load route' })
  }
})

/** A camera this close to the line is on the road driven, not a cross street. */
const CAMERA_METERS = 50
/** Past this many square degrees (~100 km across) the query is too big for a public server. */
const MAX_CAMERA_AREA = 1.5

/**
 * GET /api/traffic/cameras?direction=reverse&dest=lat,lng — Flock license-plate cameras and speed /
 * red-light cameras along the same routes as /route (cached, so no new route request). Separate so
 * a slow Overpass answer never holds up the map.
 */
router.get('/cameras', async (req, res) => {
  try {
    const result = await routesFor(req.query)
    if (!result) {
      res.status(502).json({ error: 'Route unavailable' })
      return
    }
    const box = routeBounds(result.routes)
    if ((box.north - box.south) * (box.east - box.west) > MAX_CAMERA_AREA) {
      res.json({ cameras: [], speedCameras: [], note: 'Route too long to look up cameras' })
      return
    }
    const cameras = await getRoadCameras(box)
    if (!cameras) {
      res.status(502).json({ error: 'Camera map unavailable right now' })
      return
    }
    res.json({
      cameras: alongRoutes(result.routes, cameras.flock, CAMERA_METERS),
      speedCameras: alongRoutes(result.routes, cameras.speed, CAMERA_METERS),
    })
  } catch (err) {
    console.error('[traffic] Cameras error:', err)
    res.status(500).json({ error: 'Failed to load cameras' })
  }
})

/**
 * Typical drive times for the household's commute, for the widget; null when none is set. From
 * OSRM: iOS redraws the widget every few minutes around the clock, and with no caching allowed,
 * Google lookups at that rate would use up the day's cap by mid-morning.
 */
export async function getCommuteDrivingTimes(): Promise<(DrivingTimes & { to: string }) | null> {
  const { home, commute } = getSettings()
  return commute ? { to: commute.label, ...(await fetchOSRMDrivingTimes(home, commute)) } : null
}

/** The bridges to show, and whether to show the tubes: the household's choice, or by home. */
export function currentRoadWatch(): RoadWatch {
  const { roads, home } = getSettings()
  return roads ?? defaultRoadWatch(home)
}

/** Incidents on the chosen bridges and tubes, from one cached read — for the card and watcher. */
export async function getWatchedIncidents() {
  const watch = currentRoadWatch()
  const { bridges, websterPoseyClosures } = await incidentsCache.get('bay', fetch511Data)
  return {
    bridges: BRIDGES.filter((b) => watch.bridges.includes(b.id)).map(({ id, name }) => ({
      id,
      name,
      delays: bridges.get(id) ?? [],
    })),
    tubes: watch.tubes,
    websterPoseyClosures: watch.tubes ? websterPoseyClosures : [],
  }
}

/**
 * GET /api/traffic?dest=lat,lng&drive=1 — 511 incidents and tunnel advisories, plus drive times
 * only with `drive=1`: the card polls every 5 minutes for incidents but asks for drive times far
 * less often, keeping the ones it has on screen in between.
 */
/** GET /api/traffic/bridges — those the card can watch, for its picker. */
router.get('/bridges', (_req, res) => {
  res.json({ bridges: BRIDGES.map(({ id, name }) => ({ id, name })) })
})

router.get('/', async (req, res) => {
  try {
    const { home, commute } = getSettings()
    const trip = tripFor(req.query)
    const [drive, incidents, caltransTunnelAdvisories] = await Promise.all([
      req.query.drive === '1' && trip ? fetchDrivingTimes(trip.home, trip.dest) : null,
      getWatchedIncidents(),
      currentRoadWatch().tubes ? fetchCaltransTunnelAdvisories() : [],
    ])

    /**
     * Maps JS cannot be proxied, so only a browser-restricted key is ever sent to the client.
     * GOOGLE_MAPS_API_KEY stays server-side for Distance Matrix and the /map static proxy.
     */
    const browserKey = process.env.GOOGLE_MAPS_BROWSER_KEY
    res.json({
      ...drive,
      home,
      commute,
      ...incidents,
      caltransTunnelAdvisories,
      mapMode: browserKey ? 'interactive' : process.env.GOOGLE_MAPS_API_KEY ? 'static' : 'none',
      googleMapsKey: browserKey || undefined,
      has511Token: Boolean(process.env.API_511_TOKEN),
    })
  } catch (err) {
    console.error('Traffic error:', err)
    res.status(500).json({ error: 'Failed to fetch traffic' })
  }
})

async function fetchDrivingTimes(home: LatLng, dest: LatLng): Promise<DrivingTimes> {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY
  if (apiKey) {
    const key = tripKey(home, dest)
    let pending = inFlight.get(key)
    if (!pending) {
      pending = fetchGoogleDrivingTimes(apiKey, home, dest).finally(() => inFlight.delete(key))
      inFlight.set(key, pending)
    }
    const result = await pending
    console.log('[traffic] Google Distance Matrix:', result)
    if (result.drivingTime !== null || result.reverseDrivingTime !== null) {
      return result
    }
    console.log('[traffic] Google returned no data, falling back to OSRM')
  } else {
    console.log('[traffic] GOOGLE_MAPS_API_KEY not set, using OSRM')
  }
  const result = await fetchOSRMDrivingTimes(home, dest)
  console.log('[traffic] OSRM:', {
    drivingTime: result.drivingTime,
    reverseDrivingTime: result.reverseDrivingTime,
  })
  return result
}

async function fetchGoogleDrivingTimes(
  apiKey: string,
  home: LatLng,
  dest: LatLng
): Promise<DrivingTimes> {
  /**
   * Two 1×1 requests rather than one 2×2 matrix: the matrix bills all four elements, but the
   * home→home and dest→dest ones were never used.
   */
  if (!(await reserveGoogleElements('distanceMatrix', 2))) {
    console.log('[traffic] Daily or monthly Distance Matrix cap reached, using OSRM')
    return { drivingTime: null, reverseDrivingTime: null }
  }
  const [drivingTime, reverseDrivingTime] = await Promise.all([
    fetchGoogleDrivingTime(apiKey, home, dest),
    fetchGoogleDrivingTime(apiKey, dest, home),
  ])
  return { drivingTime, reverseDrivingTime }
}

async function fetchGoogleDrivingTime(
  apiKey: string,
  from: LatLng,
  to: LatLng
): Promise<number | null> {
  try {
    const url = `https://maps.googleapis.com/maps/api/distancematrix/json?origins=${from.lat},${from.lng}&destinations=${to.lat},${to.lng}&mode=driving&departure_time=now&traffic_model=best_guess&key=${apiKey}`
    const resp = await fetchWithTimeout(url)
    const data = (await resp.json()) as {
      rows?: {
        elements?: {
          duration_in_traffic?: { value: number }
          duration?: { value: number }
          status?: string
        }[]
      }[]
      status?: string
      error_message?: string
    }
    if (data.status !== 'OK') {
      console.log('[traffic] Google API error:', data.status, data.error_message ?? '')
      return null
    }
    const el = data.rows?.[0]?.elements?.[0]
    return el?.status === 'OK'
      ? Math.round((el.duration_in_traffic?.value ?? el.duration?.value ?? 0) / 60)
      : null
  } catch (err) {
    console.log('[traffic] Google request failed:', err)
    return null
  }
}

/** OSRM's public server asks for light use; typical times don't change minute to minute. */
const osrmCache = createTtlCache<DrivingTimes>({
  ttlMs: 15 * 60 * 1000,
  maxEntries: 8,
  shouldCache: (r) => r.drivingTime !== null || r.reverseDrivingTime !== null,
})

function fetchOSRMDrivingTimes(home: LatLng, dest: LatLng): Promise<DrivingTimes> {
  return osrmCache.get(tripKey(home, dest), () => loadOSRMDrivingTimes(home, dest))
}

async function loadOSRMDrivingTimes(home: LatLng, dest: LatLng): Promise<DrivingTimes> {
  try {
    const coords = `${home.lng},${home.lat};${dest.lng},${dest.lat}`
    const url = `https://router.project-osrm.org/table/v1/driving/${coords}?annotations=duration`
    const resp = await fetchWithTimeout(url, {
      headers: {
        'User-Agent': 'BayAreaTransitDashboard/1.0',
        Referer: 'http://localhost:5173/',
      },
    })
    const data = (await resp.json()) as { durations?: number[][] }
    const durations = data.durations
    const drivingTime = durations?.[0]?.[1] ? Math.round(durations[0][1] / 60) : null
    const reverseDrivingTime = durations?.[1]?.[0] ? Math.round(durations[1][0] / 60) : null
    return { drivingTime, reverseDrivingTime }
  } catch {
    return { drivingTime: null, reverseDrivingTime: null }
  }
}

/**
 * Alameda–Oakland tubes only. Plain "Webster" matches SF’s Webster St; require SR 260, Posey,
 * or Webster + tube/tunnel / East Bay closure context.
 */
function isRelevantWebsterPoseyTunnel(text: string): boolean {
  const lower = text.toLowerCase()
  const hasWebster = /\bwebster\b/i.test(text)

  // SF Webster St closures — never the underwater tubes unless SR 260 / Posey / "Webster tube" etc.
  if (hasWebster) {
    const hasTubeAnchor =
      /\bsr[\s.-]*260\b/i.test(text) ||
      /\bstate\s+route\s+260\b/i.test(text) ||
      lower.includes('posey') ||
      lower.includes('webster tube') ||
      lower.includes('webster street tube') ||
      lower.includes('posey tube') ||
      lower.includes('alameda tube')
    const readsSf =
      /\bsan francisco\b/.test(lower) ||
      /\bin sf\b/.test(lower) ||
      /, sf\b/.test(lower) ||
      /\bsf,\b/.test(lower)
    if (readsSf && !hasTubeAnchor) return false
  }

  const eastBay = lower.includes('oakland') || lower.includes('alameda')
  const closureish = /\b(closure|closed|shut|restrict|construction|work zone|detour)\b/i.test(text)

  if (/\bsr[\s.-]*260\b/i.test(text) || /\bstate\s+route\s+260\b/i.test(text)) return true
  if (lower.includes('posey')) return true
  if (
    lower.includes('webster tube') ||
    lower.includes('webster street tube') ||
    lower.includes('posey tube') ||
    lower.includes('alameda tube')
  ) {
    return true
  }
  if (hasWebster && /\b(tunnel|tube)\b/.test(lower)) return true
  if (hasWebster && eastBay && closureish) return true
  if (
    /\broute\s+260\b/i.test(text) &&
    (eastBay || lower.includes('tunnel') || lower.includes('tube'))
  ) {
    return true
  }
  return false
}

function eventPoint(e: Record<string, unknown>): { lat: number; lng: number } | null {
  const geo = e.geography
  if (!geo || typeof geo !== 'object') return null
  const coords = (geo as Record<string, unknown>).coordinates
  if (!Array.isArray(coords) || typeof coords[0] !== 'number' || typeof coords[1] !== 'number') {
    return null
  }
  /** GeoJSON order is [lng, lat]. */
  return { lng: coords[0], lat: coords[1] }
}

/** An event's roads as 511 names them, e.g. "I-80 E". */
function roadNames(e: Record<string, unknown>): string[] {
  const roads = [e.roads, e.roads_affected].find(Array.isArray) as unknown[] | undefined
  return (roads ?? []).flatMap((r) => {
    const name = r && typeof r === 'object' ? (r as Record<string, unknown>).name : null
    return typeof name === 'string' ? [name] : []
  })
}

function extract511EventRows(raw: unknown): Record<string, unknown>[] {
  if (raw == null) return []
  if (Array.isArray(raw)) {
    return raw.filter((x): x is Record<string, unknown> => x != null && typeof x === 'object')
  }
  if (typeof raw !== 'object') return []
  const o = raw as Record<string, unknown>
  const tryArr = (v: unknown): Record<string, unknown>[] | null => {
    if (!Array.isArray(v)) return null
    return v.filter((x): x is Record<string, unknown> => x != null && typeof x === 'object')
  }
  for (const key of ['events', 'Events', 'event', 'Event'] as const) {
    const hit = tryArr(o[key])
    if (hit && hit.length > 0) return hit
  }
  const data = o.data
  if (data && typeof data === 'object') {
    const inner = tryArr((data as Record<string, unknown>).events)
    if (inner && inner.length > 0) return inner
  }
  return []
}

/** 511 traffic spec uses both camelCase and roads vs roads_affected — gather all road-related strings. */
function trafficEventSearchBlob(e: Record<string, unknown>): string {
  const parts: string[] = []
  const push = (v: unknown) => {
    if (typeof v === 'string' && v.trim()) parts.push(v)
    else if (typeof v === 'number' && Number.isFinite(v)) parts.push(String(v))
  }
  push(e.headline ?? e.Headline)
  push(e.description ?? e.Description)
  push(e.summary ?? e.Summary)
  push(e.event_type ?? e.eventType ?? e.EventType)
  push(e.status ?? e.Status)
  push(e.severity ?? e.Severity)

  const roadLists = [e.roads_affected, e.RoadsAffected, e.roads, e.Roads]
  for (const list of roadLists) {
    if (!Array.isArray(list)) continue
    for (const r of list) {
      if (!r || typeof r !== 'object') continue
      const road = r as Record<string, unknown>
      push(road.name ?? road.Name ?? road.road_name ?? road.roadName)
      push(road.from ?? road.From ?? road.to ?? road.To)
      push(road.route ?? road.Route ?? road.direction ?? road.Direction)
    }
  }
  return parts.join(' \n ')
}

function extractWzdxFeatures(raw: unknown): { properties?: Record<string, unknown> }[] {
  if (raw == null || typeof raw !== 'object') return []
  const o = raw as Record<string, unknown>
  const feats = o.features ?? o.Features
  if (!Array.isArray(feats)) return []
  return feats.filter(
    (f): f is { properties?: Record<string, unknown> } => f != null && typeof f === 'object'
  )
}

/** WZDx packs detail in nested objects (road_events, restrictions, etc.). */
function wzdxFeatureSearchBlob(props: Record<string, unknown>, depth = 0): string {
  if (depth > 8) return ''
  const parts: string[] = []
  for (const v of Object.values(props)) {
    if (typeof v === 'string' && v.trim()) parts.push(v)
    else if (typeof v === 'number' && Number.isFinite(v)) parts.push(String(v))
    else if (v && typeof v === 'object' && !Array.isArray(v)) {
      parts.push(wzdxFeatureSearchBlob(v as Record<string, unknown>, depth + 1))
    } else if (Array.isArray(v)) {
      for (const x of v) {
        if (typeof x === 'string' && x.trim()) parts.push(x)
        else if (x && typeof x === 'object' && !Array.isArray(x)) {
          parts.push(wzdxFeatureSearchBlob(x as Record<string, unknown>, depth + 1))
        }
      }
    }
  }
  return parts.join(' \n ')
}

function humanizeWzdxEnum(s: string): string {
  const spaced = s.replace(/[-_]/g, ' ').trim()
  return spaced ? spaced[0].toUpperCase() + spaced.slice(1) : spaced
}

function formatWzdxTimeRange(startIso: unknown, endIso: unknown): string {
  const fmt = (iso: unknown): string | null => {
    if (typeof iso !== 'string') return null
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return null
    return d.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone: 'America/Los_Angeles',
    })
  }
  const start = fmt(startIso)
  const end = fmt(endIso)
  if (start && end) return `${start}–${end}`
  if (start) return `from ${start}`
  if (end) return `until ${end}`
  return ''
}

/**
 * WZDx is structured data (road names, impact, work type, ISO timestamps under `core_details`),
 * not a free-text description — there is no `name`/`description` field to fall back to, so every
 * such closure needs a sentence built from these fields instead of a raw dump of every scalar value.
 */
function formatWzdxClosure(props: Record<string, unknown>): string | null {
  const core = props.core_details
  if (!core || typeof core !== 'object') return null
  const c = core as Record<string, unknown>

  const roadNames = Array.isArray(c.road_names)
    ? c.road_names.filter((r): r is string => typeof r === 'string')
    : []
  const direction = typeof c.direction === 'string' ? c.direction : ''
  if (roadNames.length === 0) return null
  const road = `${roadNames.join('/')}${direction ? ` ${direction}` : ''}`

  const impact =
    typeof props.vehicle_impact === 'string' ? humanizeWzdxEnum(props.vehicle_impact) : ''
  const typesOfWork = Array.isArray(props.types_of_work)
    ? props.types_of_work
        .map((t) =>
          t && typeof t === 'object' && typeof (t as Record<string, unknown>).type_name === 'string'
            ? humanizeWzdxEnum((t as Record<string, unknown>).type_name as string)
            : null
        )
        .filter((x): x is string => x != null)
    : []
  const timeRange = formatWzdxTimeRange(props.start_date, props.end_date)
  const impactPart = [impact || null, typesOfWork.length > 0 ? `(${typesOfWork.join(', ')})` : null]
    .filter((x): x is string => x != null)
    .join(' ')

  const parts = [road, impactPart || null, timeRange || null].filter((x): x is string => x != null)

  return parts.join(' — ')
}

async function fetch511Data(): Promise<IncidentData> {
  const apiKey = process.env.API_511_TOKEN
  if (!apiKey) {
    return { bridges: new Map(), websterPoseyClosures: [], mapped: [], complete: true }
  }

  const base = 'https://api.511.org'
  const keyParam = `api_key=${encodeURIComponent(apiKey)}`

  try {
    /** 511 serves HTML error pages on outages, so a bad response must not abort the other one. */
    const [eventsJson, wzdxJson] = await Promise.all([
      /** Without a limit 511 returns only the first 20 events, silently dropping the rest. */
      fetchJsonOrNull(`${base}/traffic/events?${keyParam}&format=json&limit=500`, '511 events'),
      fetchJsonOrNull(
        `${base}/traffic/wzdx?${keyParam}&format=json&includeAllDefinedEnums=true`,
        '511 wzdx'
      ),
    ])

    const eventRows = extract511EventRows(eventsJson)
    const features = extractWzdxFeatures(wzdxJson)

    const bridges: IncidentData['bridges'] = new Map()
    const websterPoseyClosures: string[] = []
    const mapped: RouteIncident[] = []
    const closureSeen = new Set<string>()

    const addClosure = (msg: string) => {
      const t = msg.replace(/\s+/g, ' ').trim()
      if (!t) return
      const k = t.toLowerCase()
      if (closureSeen.has(k)) return
      closureSeen.add(k)
      websterPoseyClosures.push(t)
    }

    const addBridge = (id: BridgeId, msg: string) => {
      const t = msg.replace(/\s+/g, ' ').trim()
      const delays = bridges.get(id) ?? []
      if (!t || delays.some((d) => d.toLowerCase() === t.toLowerCase())) return
      bridges.set(id, [...delays, t])
    }

    for (const e of eventRows) {
      const blob = trafficEventSearchBlob(e)
      const headline =
        typeof e.headline === 'string'
          ? e.headline
          : typeof e.Headline === 'string'
            ? e.Headline
            : ''
      const desc =
        typeof e.description === 'string'
          ? e.description
          : typeof e.Description === 'string'
            ? e.Description
            : ''

      const point = eventPoint(e)
      if (point && headline) {
        mapped.push({
          id: typeof e.id === 'string' ? e.id : `${point.lat},${point.lng}`,
          ...point,
          type: typeof e.event_type === 'string' ? e.event_type : 'INCIDENT',
          severity: typeof e.severity === 'string' ? e.severity : 'Unknown',
          headline: headline.replace(/\s+/g, ' ').trim(),
        })
      }

      for (const id of bridgesFor({ text: blob, roads: roadNames(e), point })) {
        addBridge(id, headline || blob.slice(0, 120))
      }
      if (
        isRelevantWebsterPoseyTunnel(blob) ||
        isRelevantWebsterPoseyTunnel(headline) ||
        isRelevantWebsterPoseyTunnel(desc)
      ) {
        addClosure(
          headline || desc || blob.slice(0, 200) || 'Webster / Posey tunnel or SR 260 closure'
        )
      }
    }

    for (const f of features) {
      const props = f.properties ?? {}
      const combined = wzdxFeatureSearchBlob(props)
      if (isRelevantWebsterPoseyTunnel(combined)) {
        const name = typeof props.name === 'string' ? props.name : ''
        const desc = typeof props.description === 'string' ? props.description : ''
        const structured = formatWzdxClosure(props)
        addClosure(
          name ||
            desc ||
            structured ||
            combined.slice(0, 200) ||
            'Webster / Posey tunnel work zone (WZDx)'
        )
      }
    }

    return {
      bridges,
      websterPoseyClosures,
      mapped,
      complete: eventsJson !== null && wzdxJson !== null,
    }
  } catch (err) {
    console.log('[traffic] 511 fetch failed:', err)
    return { bridges: new Map(), websterPoseyClosures: [], mapped: [], complete: false }
  }
}

export default router
