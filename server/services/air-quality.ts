import { createTtlCache } from '../lib/cache.js'
import { describeFetchError, fetchWithTimeout } from '../lib/http.js'

/**
 * Air quality for the Weather card: the current US AQI at the card's ZIP, and the Bay Area Air
 * Quality Management District's Spare the Air alerts.
 *
 * The AQI is Open-Meteo's (no key; modeled from Copernicus CAMS, hourly), so it covers any ZIP the
 * card is set to. Spare the Air is BAAQMD's own status feed and applies only inside the district.
 */

const TZ = 'America/Los_Angeles'

export interface AirQuality {
  /** US EPA Air Quality Index, 0–500. */
  aqi: number
  /** The pollutant driving it: "PM2.5", "ozone"… */
  pollutant: string
}

export interface SpareTheAirDay {
  /** YYYY-MM-DD, Pacific. */
  date: string
  /** "Saturday, October 17". */
  label: string
  /** BAAQMD's wording, e.g. "Spare the Air Alert in Effect". */
  status: string
}

// ---------------------------------------------------------------- AQI

/** Open-Meteo updates hourly; a ZIP's neighbors share a grid cell, so round the key. */
const aqiCache = createTtlCache<AirQuality | null>({
  ttlMs: 20 * 60 * 1000,
  maxEntries: 16,
  shouldCache: (r) => r !== null,
})

const POLLUTANTS: Record<string, string> = {
  us_aqi_pm2_5: 'PM2.5',
  us_aqi_pm10: 'PM10',
  us_aqi_ozone: 'ozone',
  us_aqi_nitrogen_dioxide: 'NO₂',
  us_aqi_sulphur_dioxide: 'SO₂',
  us_aqi_carbon_monoxide: 'CO',
}

async function loadAqi(lat: number, lon: number): Promise<AirQuality | null> {
  const fields = ['us_aqi', ...Object.keys(POLLUTANTS)].join(',')
  try {
    const res = await fetchWithTimeout(
      `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&current=${fields}`
    )
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const { current } = (await res.json()) as { current?: Record<string, unknown> }
    const aqi = current?.us_aqi
    if (typeof aqi !== 'number') throw new Error('no us_aqi in response')
    /** The overall index is the worst pollutant's; name that one. */
    let pollutant = ''
    let worst = -1
    for (const [key, name] of Object.entries(POLLUTANTS)) {
      const v = current?.[key]
      if (typeof v === 'number' && v > worst) [worst, pollutant] = [v, name]
    }
    return { aqi: Math.round(aqi), pollutant }
  } catch (err) {
    console.log('[air] AQI failed:', describeFetchError(err))
    return null
  }
}

export function getAirQuality(lat: number, lon: number): Promise<AirQuality | null> {
  return aqiCache.get(`${lat.toFixed(2)},${lon.toFixed(2)}`, () => loadAqi(lat, lon))
}

// ---------------------------------------------------------------- Spare the Air

const SPARE_THE_AIR_FEED = 'https://www.baaqmd.gov/Feeds/AlertRSS.aspx'
export const SPARE_THE_AIR_URL = 'https://www.sparetheair.org/'

/** BAAQMD's nine counties, roughly: Spare the Air means nothing outside them. */
const DISTRICT = { south: 36.89, north: 38.86, west: -123.63, east: -121.2 }

export const inBaaqmd = (lat: number, lon: number) =>
  lat >= DISTRICT.south && lat <= DISTRICT.north && lon >= DISTRICT.west && lon <= DISTRICT.east

/** Alerts are called by early afternoon for the next day; half-hourly catches them promptly. */
const spareCache = createTtlCache<SpareTheAirDay[] | null>({
  ttlMs: 30 * 60 * 1000,
  maxEntries: 1,
  shouldCache: (r) => r !== null,
})

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
]

const text = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()

const tag = (item: string, name: string) =>
  text(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, 'i').exec(item)?.[1] ?? '')

/** "Saturday, October 17, 2026" → { date: "2026-10-17", label: "Saturday, October 17" }. */
function parseDay(s: string): { date: string; label: string } | null {
  const m = /(\w+),\s+(\w+)\s+(\d{1,2}),\s+(\d{4})/.exec(s)
  if (!m) return null
  const month = MONTHS.indexOf(m[2].toLowerCase())
  if (month < 0) return null
  const date = `${m[4]}-${String(month + 1).padStart(2, '0')}-${m[3].padStart(2, '0')}`
  return { date, label: `${m[1]}, ${m[2]} ${Number(m[3])}` }
}

/** Every day the feed lists, alert or not. */
export function parseSpareTheAirFeed(xml: string): SpareTheAirDay[] {
  const items = xml.match(/<item>[\s\S]*?<\/item>/gi) ?? []
  return items.flatMap((item) => {
    const day = parseDay(tag(item, 'date')) ?? parseDay(tag(item, 'title'))
    const status = tag(item, 'description')
    return day && status ? [{ ...day, status }] : []
  })
}

/** Every day the feed lists; null when it couldn't be read. */
async function loadSpareTheAir(): Promise<SpareTheAirDay[] | null> {
  try {
    const res = await fetchWithTimeout(SPARE_THE_AIR_FEED, {
      headers: { 'User-Agent': 'Mozilla/5.0 (local dashboard)' },
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return parseSpareTheAirFeed(await res.text())
  } catch (err) {
    console.log('[air] Spare the Air feed failed:', describeFetchError(err))
    return null
  }
}

/**
 * Spare the Air alerts in effect today or called for a coming day; null when the feed couldn't be
 * read. Days marked "No Alert" are left out.
 */
export async function getSpareTheAirAlerts(): Promise<SpareTheAirDay[] | null> {
  const days = await spareCache.get('feed', loadSpareTheAir)
  if (!days) return null
  const today = new Date().toLocaleDateString('en-CA', { timeZone: TZ })
  return days.filter((d) => d.date >= today && !/^no alert/i.test(d.status))
}
