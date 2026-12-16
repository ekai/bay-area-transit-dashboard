import { createTtlCache } from '../lib/cache.js'
import { fetchWithTimeout } from '../lib/http.js'

/**
 * Address and town lookups from OpenStreetMap's Nominatim, free and keyless. Not Google's: its
 * terms forbid using Geocoding results with a non-Google map, and these points end up on the
 * Leaflet route map. Nominatim's usage policy asks for an identifying
 * User-Agent, at most one request a second, and caching of results, all done here.
 */

type LatLng = { lat: number; lng: number }
export type GeocodeResult = LatLng & {
  label: string
  /** For naming a home and looking up its weather, when the match has them. */
  town?: string
  zip?: string
}

const BASE = 'https://nominatim.openstreetmap.org'
const HEADERS = { 'User-Agent': 'BayAreaTransitDashboard/1.0', 'Accept-Language': 'en' }
/** Bay Area box (west, north, east, south) used to prefer, not require, local matches. */
const BAY_AREA_VIEWBOX = '-122.7,38.4,-121.6,37.1'
/** A result this coarse isn't a place to drive to: it would aim the commute at a state's middle. */
const TOO_VAGUE = new Set(['country', 'state', 'county', 'region'])
const MIN_GAP_MS = 1100

interface NominatimAddress {
  house_number?: string
  road?: string
  city?: string
  town?: string
  village?: string
  hamlet?: string
  suburb?: string
  county?: string
  country_code?: string
  postcode?: string
  'ISO3166-2-lvl4'?: string
}
interface NominatimPlace {
  lat: string
  lon: string
  name?: string
  addresstype?: string
  display_name: string
  address?: NominatimAddress
}

/** Requests queue behind each other, a little over a second apart. */
let last: Promise<unknown> = Promise.resolve()
function nominatim<T>(path: string, params: Record<string, string>): Promise<T | null> {
  const run = last.then(async () => {
    try {
      const qs = new URLSearchParams({ format: 'jsonv2', addressdetails: '1', ...params })
      const resp = await fetchWithTimeout(`${BASE}/${path}?${qs}`, { headers: HEADERS })
      return resp.ok ? ((await resp.json()) as T) : null
    } catch (err) {
      console.log('[geocoder] Nominatim request failed:', err instanceof Error ? err.message : err)
      return null
    }
  })
  last = run.then(() => new Promise((r) => setTimeout(r, MIN_GAP_MS)))
  return run
}

/** "Main Street" → "Main St", to keep labels short. */
const SUFFIXES: Record<string, string> = {
  Street: 'St',
  Avenue: 'Ave',
  Boulevard: 'Blvd',
  Road: 'Rd',
  Drive: 'Dr',
  Lane: 'Ln',
  Court: 'Ct',
  Place: 'Pl',
  Parkway: 'Pkwy',
  Highway: 'Hwy',
}
const shortRoad = (road: string) => road.replace(/\b(\w+)$/, (word) => SUFFIXES[word] ?? word)

const townOf = (a: NominatimAddress) => a.city ?? a.town ?? a.village ?? a.hamlet ?? a.suburb

/** Rounded: ~1 m precision is plenty, and keeps cache keys and URLs short. */
const round = (n: number) => Math.round(n * 1e5) / 1e5

const geocodeCache = createTtlCache<GeocodeResult | null>({
  ttlMs: 24 * 60 * 60 * 1000,
  maxEntries: 32,
  shouldCache: (r) => r !== null,
})

/** A typed address or place name → coordinates and a short label ("24 Willie Mays Plz, San Francisco"). */
export function geocode(q: string): Promise<GeocodeResult | null> {
  return geocodeCache.get(q.toLowerCase(), async () => {
    const found = await nominatim<NominatimPlace[]>('search', {
      q,
      limit: '1',
      countrycodes: 'us',
      viewbox: BAY_AREA_VIEWBOX,
    })
    const top = found?.[0]
    if (!top || TOO_VAGUE.has(top.addresstype ?? '')) return null
    const a = top.address ?? {}
    /** "1 Infinite Loop" for an address; places without one (SFO) use their name. */
    const name =
      a.house_number && a.road
        ? `${a.house_number} ${shortRoad(a.road)}`
        : top.name || (a.road ? shortRoad(a.road) : top.display_name.split(',')[0].trim())
    const city = townOf(a)
    const label = city && city !== name ? `${name}, ${city}` : name
    const zip = a.postcode?.match(/^\d{5}/)?.[0]
    return {
      lat: round(Number(top.lat)),
      lng: round(Number(top.lon)),
      label,
      ...(city ? { town: city } : {}),
      ...(zip ? { zip } : {}),
    }
  })
}

/** Towns don't move: a week per ~1 km cell. */
const placeNameCache = createTtlCache<string | null>({
  ttlMs: 7 * 24 * 60 * 60 * 1000,
  maxEntries: 64,
  shouldCache: (r) => r !== null,
})

/** The town at a point, "Alameda, CA" in the US and "Paris, FR" elsewhere; null if unnamed. */
export function placeName(lat: number, lng: number): Promise<string | null> {
  const point = `${lat.toFixed(2)},${lng.toFixed(2)}`
  return placeNameCache.get(point, async () => {
    const found = await nominatim<NominatimPlace & { error?: string }>('reverse', {
      lat: lat.toFixed(2),
      lon: lng.toFixed(2),
      /** City level: a street address would be more than a town name needs. */
      zoom: '10',
    })
    const a = found && !found.error ? found.address : undefined
    if (!a) return null
    const town = townOf(a) ?? a.county
    const country = a.country_code?.toUpperCase()
    const region = country === 'US' ? a['ISO3166-2-lvl4']?.replace(/^US-/, '') : country
    return town ? [town, region].filter(Boolean).join(', ') : null
  })
}
