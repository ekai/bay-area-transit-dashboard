import { createTtlCache } from '../lib/cache.js'
import { fetchWithTimeout } from '../lib/http.js'

/**
 * Driving routes for the Traffic card's enlarged map: the fastest route plus alternatives, each
 * with its line, distance and typical time, from OSRM. Not Google's: the map is Leaflet on Esri
 * tiles, and Google's terms forbid showing its routes on a non-Google map. Fetched only when the
 * map is opened, and cached briefly to go easy on the public OSRM server.
 */

export type LatLng = { lat: number; lng: number }

export interface DrivingRoute {
  /** "Fastest route", "Alternative 1", … (OSRM has no road names for a route). */
  summary: string
  distanceMeters: number
  /** Typical time, without live traffic. */
  durationMin: number
  /** [lat, lng] points. */
  path: [number, number][]
}

export interface RouteResponse {
  routes: DrivingRoute[]
}

const toMin = (sec: number) => Math.round(sec / 60)

async function fetchOsrmRoutes(from: LatLng, to: LatLng): Promise<DrivingRoute[] | null> {
  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson&alternatives=true`
    const resp = await fetchWithTimeout(url, {
      headers: { 'User-Agent': 'BayAreaTransitDashboard/1.0', Referer: 'http://localhost:5173/' },
    })
    const data = (await resp.json()) as {
      code?: string
      routes?: { distance: number; duration: number; geometry?: { coordinates?: number[][] } }[]
    }
    if (data.code !== 'Ok') return null
    const routes = (data.routes ?? []).map((r, i): DrivingRoute => ({
      summary: i === 0 ? 'Fastest route' : `Alternative ${i}`,
      distanceMeters: r.distance,
      durationMin: toMin(r.duration),
      path: (r.geometry?.coordinates ?? []).map(([lng, lat]) => [lat, lng]),
    }))
    return routes.length ? routes : null
  } catch {
    return null
  }
}

const routeCache = createTtlCache<RouteResponse | null>({
  ttlMs: 5 * 60 * 1000,
  maxEntries: 16,
  shouldCache: (r) => r !== null,
})

export async function getDrivingRoutes(from: LatLng, to: LatLng): Promise<RouteResponse | null> {
  const key = `${from.lat},${from.lng}>${to.lat},${to.lng}`
  return routeCache.get(key, async () => {
    const routes = await fetchOsrmRoutes(from, to)
    return routes ? { routes } : null
  })
}

// ---------------------------------------------------------------- incidents along a route

export interface RouteIncident {
  id: string
  lat: number
  lng: number
  /** 511's event type: "INCIDENT", "CONSTRUCTION", "SPECIAL_EVENT"… */
  type: string
  severity: string
  headline: string
}

/** Close enough to be on the route rather than a parallel street. */
const INCIDENT_METERS = 120

/** Meters from a point to a segment, on a flat projection — fine over a few hundred meters. */
function metersToSegment(p: LatLng, a: [number, number], b: [number, number]): number {
  const kx = 111_320 * Math.cos((p.lat * Math.PI) / 180)
  const ky = 110_540
  const ax = (a[1] - p.lng) * kx
  const ay = (a[0] - p.lat) * ky
  const bx = (b[1] - p.lng) * kx
  const by = (b[0] - p.lat) * ky
  const dx = bx - ax
  const dy = by - ay
  const len2 = dx * dx + dy * dy
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2))
  return Math.hypot(ax + t * dx, ay + t * dy)
}

function nearPath(p: LatLng, path: [number, number][], meters: number): boolean {
  for (let i = 1; i < path.length; i++) {
    if (metersToSegment(p, path[i - 1], path[i]) <= meters) return true
  }
  return false
}

/** The points within `meters` of any of the routes, each with the indexes of the routes it's on. */
export function alongRoutes<T extends LatLng>(
  routes: DrivingRoute[],
  points: T[],
  meters: number
): (T & { routes: number[] })[] {
  return points.flatMap((p) => {
    const on = routes.flatMap((r, i) => (nearPath(p, r.path, meters) ? [i] : []))
    return on.length ? [{ ...p, routes: on }] : []
  })
}

export const incidentsAlong = (routes: DrivingRoute[], incidents: RouteIncident[]) =>
  alongRoutes(routes, incidents, INCIDENT_METERS)

/** The box around every route, padded a little so cameras just off a corner aren't cut. */
export function routeBounds(routes: DrivingRoute[]) {
  const points = routes.flatMap((r) => r.path)
  const lats = points.map((p) => p[0])
  const lngs = points.map((p) => p[1])
  const pad = 0.005
  return {
    south: Math.min(...lats) - pad,
    west: Math.min(...lngs) - pad,
    north: Math.max(...lats) + pad,
    east: Math.max(...lngs) + pad,
  }
}
