import { createTtlCache } from '../lib/cache.js'
import { describeFetchError, fetchWithTimeout } from '../lib/http.js'

/**
 * Cameras along the road, for the route map: Flock Safety license-plate readers and speed /
 * red-light enforcement cameras. Volunteers map both in OpenStreetMap — Flock cameras as
 * `man_made=surveillance` + `surveillance:type=ALPR` (the data DeFlock shows), enforcement cameras
 * as `highway=speed_camera`. Read through the public Overpass API in one query, which needs no key
 * but asks for light use — hence a day's cache per area. Crowdsourced, so incomplete: a camera
 * missing here may still be there.
 */

interface Camera {
  id: number
  lat: number
  lng: number
  /** Who runs it, when mapped: "San Francisco Police Department". */
  operator?: string
  /** Which way it looks, as a compass point ("NE"), when mapped. */
  facing?: string
  /** The same in degrees clockwise from north, for drawing; several for a multi-lens mount. */
  bearings?: number[]
}

export type AlprCamera = Camera

export interface SpeedCamera extends Camera {
  /** Red-light cameras are mapped with the same tag, told apart by `enforcement`. */
  kind: 'speed' | 'red-light'
  /** The limit it enforces, when mapped: "25 mph". */
  maxspeed?: string
}

export interface RoadCameras {
  flock: AlprCamera[]
  speed: SpeedCamera[]
}

/** Public Overpass servers, tried in turn when one is busy or down. */
const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
]
/** A busy server queues a query before running it: half a minute isn't unusual. */
const OVERPASS_TIMEOUT_MS = 60_000

/** Cameras move rarely and mappers add them slowly; a day keeps Overpass load negligible. */
const cache = createTtlCache<RoadCameras | null>({
  ttlMs: 24 * 60 * 60 * 1000,
  maxEntries: 16,
  shouldCache: (r) => r !== null,
})

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
/** Sixteen points, 22.5° apart, as mappers may write them ("NNE"). */
const POINTS = 'N NNE NE ENE E ESE SE SSE S SSW SW WSW W WNW NW NNW'.split(' ')

/**
 * OSM writes direction as degrees ("135"), a compass point ("SE"), or several ("90;270"). Returns
 * each as degrees clockwise from north.
 */
function bearings(tags: Record<string, string>): number[] {
  const raw = tags['camera:direction'] ?? tags.direction ?? ''
  return raw.split(';').flatMap((part) => {
    const v = part.trim().toUpperCase()
    if (!v) return []
    const deg = Number(v)
    if (Number.isFinite(deg)) return [((deg % 360) + 360) % 360]
    const i = POINTS.indexOf(v)
    return i >= 0 ? [i * 22.5] : []
  })
}

const compassPoint = (deg: number) => COMPASS[Math.round(deg / 45) % 8]

type Element = { id: number; lat: number; lon: number; tags?: Record<string, string> }

/** The fields both kinds share. */
function camera(e: Element): Camera {
  const tags = e.tags ?? {}
  const dirs = bearings(tags)
  return {
    id: e.id,
    lat: e.lat,
    lng: e.lon,
    ...(tags.operator ? { operator: tags.operator } : {}),
    ...(dirs.length ? { facing: compassPoint(dirs[0]), bearings: dirs } : {}),
  }
}

export interface Bounds {
  south: number
  west: number
  north: number
  east: number
}

async function load(b: Bounds): Promise<RoadCameras | null> {
  const box = `(${b.south},${b.west},${b.north},${b.east})`
  const query = `[out:json][timeout:25];(node["man_made"="surveillance"]["surveillance:type"="ALPR"]${box};node["highway"="speed_camera"]${box};);out body;`
  for (const url of OVERPASS) {
    try {
      const res = await fetchWithTimeout(
        url,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': 'BayAreaTransitDashboard/1.0 (personal dashboard)',
          },
          body: `data=${encodeURIComponent(query)}`,
        },
        OVERPASS_TIMEOUT_MS
      )
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const { elements } = (await res.json()) as { elements?: Element[] }
      const result: RoadCameras = { flock: [], speed: [] }
      for (const e of elements ?? []) {
        const tags = e.tags ?? {}
        if (tags.highway === 'speed_camera') {
          const redLight =
            /red.?light|traffic_signals/i.test(tags.enforcement ?? '') ||
            /red.?light/i.test(tags.description ?? '')
          result.speed.push({
            ...camera(e),
            kind: redLight ? 'red-light' : 'speed',
            ...(tags.maxspeed ? { maxspeed: tags.maxspeed } : {}),
          })
        } else if (/flock/i.test(`${tags.manufacturer ?? ''} ${tags.brand ?? ''}`)) {
          result.flock.push(camera(e))
        }
      }
      return result
    } catch (err) {
      console.log(`[cameras] ${new URL(url).host} failed:`, describeFetchError(err))
    }
  }
  return null
}

/** Grid the bounds snap out to, so nearby routes share one cached query. */
const GRID = 0.05
const snap = (v: number, up: boolean) =>
  Number(((up ? Math.ceil(v / GRID) : Math.floor(v / GRID)) * GRID).toFixed(2))

/** Cameras within the bounds (snapped outward to a grid); null when Overpass is unreachable. */
export function getRoadCameras(b: Bounds): Promise<RoadCameras | null> {
  const s: Bounds = {
    south: snap(b.south, false),
    west: snap(b.west, false),
    north: snap(b.north, true),
    east: snap(b.east, true),
  }
  return cache.get(`${s.south},${s.west},${s.north},${s.east}`, () => load(s))
}
