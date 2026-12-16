import { createTtlCache } from '../lib/cache.js'
import { fetchWithTimeout } from '../lib/http.js'
import type { LatLng } from '../lib/settings.js'

/** One yellow-box entry on the Sun, Moon & Tides card. */
export interface CoastalAlert {
  title: string
  detail?: string
  url?: string
}

/** NWS rejects requests without a User-Agent. */
const HEADERS = { 'User-Agent': 'BayAreaTransitDashboard/1.0', Accept: 'application/geo+json' }

/** The NWS point page lists every hazard in effect there, in plain language. */
const nwsPage = ({ lat, lng }: LatLng) =>
  `https://forecast.weather.gov/MapClick.php?lat=${lat.toFixed(4)}&lon=${lng.toFixed(4)}`

/** Zones are redrawn every few years at most. */
const zoneCache = createTtlCache<string[] | null>({
  ttlMs: 24 * 60 * 60 * 1000,
  maxEntries: 4,
  shouldCache: (v) => v !== null,
})

/**
 * The NWS zones a home is in: its public forecast zone (where coastal flood advisories are issued)
 * and its county. Null when they couldn't be looked up.
 */
function homeZones({ lat, lng }: LatLng): Promise<string[] | null> {
  /** ~100 m is close enough to pick a zone. Trailing zeros dropped: NWS redirects those. */
  const point = `${Number(lat.toFixed(3))},${Number(lng.toFixed(3))}`
  return zoneCache.get(point, async () => {
    try {
      const resp = await fetchWithTimeout(`https://api.weather.gov/points/${point}`, {
        headers: HEADERS,
      })
      if (!resp.ok) return null
      const { properties: p } = (await resp.json()) as {
        properties?: { forecastZone?: string; county?: string }
      }
      /** Each is a URL ending in the zone's id. */
      const ids = [p?.forecastZone, p?.county].flatMap((u) => u?.match(/[A-Z]{2}[CZ]\d{3}$/) ?? [])
      return ids.length > 0 ? ids : null
    } catch {
      return null
    }
  })
}

/**
 * Water-related alerts show at any level: a Coastal Flood Statement is the "minor" tier, yet it's
 * exactly what a tides card is for. Anything else only when NWS rates it Severe or Extreme
 * (High Wind Warning, Flood Warning, …), which leaves out routine Small Craft and Wind Advisories.
 */
const ALWAYS =
  /coastal flood|high surf|tsunami|storm surge|beach hazards|gale|storm warning|hurricane|special marine/i

const nwsCache = createTtlCache<CoastalAlert[] | null>({
  ttlMs: 10 * 60 * 1000,
  maxEntries: 1,
  shouldCache: (v) => v !== null,
})

type NwsFeature = {
  properties: {
    id: string
    event: string
    severity: string
    description?: string
    ends?: string | null
    expires?: string
  }
}

/** "WHAT...Minor coastal flooding…" from NWS's "* WHAT...", "* WHERE..." layout, or its opening. */
function summary(description = ''): string | undefined {
  const text = description.replace(/\s+/g, ' ').trim()
  const what = /\*\s*WHAT\.\.\.(.*?)(?=\*\s*[A-Z ]+\.\.\.|$)/.exec(text)?.[1]?.trim()
  const out = what || text
  return out ? (out.length > 280 ? `${out.slice(0, 277)}…` : out) : undefined
}

const until = (iso: string | null | undefined) =>
  iso
    ? `Until ${new Date(iso).toLocaleString('en-US', {
        timeZone: 'America/Los_Angeles',
        weekday: 'short',
        hour: 'numeric',
        minute: '2-digit',
      })}`
    : null

async function loadNwsAlerts(home: LatLng, marineZone: string): Promise<CoastalAlert[] | null> {
  const zones = await homeZones(home)
  if (!zones) return null
  try {
    const resp = await fetchWithTimeout(
      `https://api.weather.gov/alerts/active?status=actual&zone=${[...zones, marineZone].join(',')}`,
      { headers: HEADERS }
    )
    if (!resp.ok) return null
    const data = (await resp.json()) as { features?: NwsFeature[] }
    /** The same alert can come back once per zone it covers. */
    const seen = new Set<string>()
    const out: CoastalAlert[] = []
    for (const { properties: p } of data.features ?? []) {
      if (seen.has(p.event)) continue
      if (!ALWAYS.test(p.event) && p.severity !== 'Severe' && p.severity !== 'Extreme') continue
      seen.add(p.event)
      const detail = [until(p.ends ?? p.expires), summary(p.description)]
        .filter(Boolean)
        .join(' · ')
      out.push({ title: p.event, ...(detail ? { detail } : {}), url: nwsPage(home) })
    }
    return out
  } catch {
    return null
  }
}

/**
 * NWS coastal and severe-weather alerts for a home and the water nearest it; empty when there are
 * none or NWS is down.
 */
export async function getNwsCoastalAlerts(
  home: LatLng,
  marineZone: string
): Promise<CoastalAlert[]> {
  const key = `${home.lat},${home.lng}`
  return (await nwsCache.get(key, () => loadNwsAlerts(home, marineZone))) ?? []
}

/** "2026-11-24 10:05" (Pacific, as NOAA returns it) → "Tue Nov 24, 10:05 AM". */
function formatNoaaTime(t: string): string {
  const [date, hm] = t.split(' ')
  const [y, mo, d] = date.split('-').map(Number)
  const [h, mi] = hm.split(':').map(Number)
  const day = new Date(Date.UTC(y, mo - 1, d)).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
  return `${day}, ${h % 12 || 12}:${String(mi).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

/**
 * King tides among the week's predicted highs still to come, as one alert. `kingTideFt` is the
 * station's own level (see lib/tide-stations.ts).
 */
export function kingTideAlert(
  highs: { time: string; value: number; type: 'H' | 'L' }[],
  nowTimeStr: string,
  kingTideFt: number
): CoastalAlert | null {
  const king = highs.filter((p) => p.type === 'H' && p.value >= kingTideFt && p.time >= nowTimeStr)
  if (king.length === 0) return null
  const peak = Math.max(...king.map((p) => p.value))
  return {
    title: `King tides: up to ${peak.toFixed(1)} ft`,
    detail: `${king
      .map((p) => `${formatNoaaTime(p.time)} (${p.value.toFixed(1)} ft)`)
      .join(
        ' · '
      )}. About a foot above a typical high tide: low-lying shoreline paths, parking and roads can flood for an hour or two around each peak.`,
  }
}
