import { createTtlCache } from '../lib/cache.js'
import { describeFetchError, fetchWithTimeout } from '../lib/http.js'

/**
 * The IANA timezone at a point ("Europe/Paris"), so the Weather card can label days and hours in
 * the place's own time. A named zone, unlike a UTC offset, stays right across a DST change inside
 * the five-day forecast. From Open-Meteo, which needs no key.
 */

/** Timezones don't move; a week keeps lookups rare without holding a bad answer forever. */
const tzCache = createTtlCache<string | null>({
  ttlMs: 7 * 24 * 60 * 60 * 1000,
  maxEntries: 64,
  shouldCache: (r) => r !== null,
})

export const isValidZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

async function loadTimezone(lat: number, lon: number): Promise<string | null> {
  try {
    const res = await fetchWithTimeout(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&timezone=auto&forecast_days=1`
    )
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const { timezone } = (await res.json()) as { timezone?: unknown }
    if (typeof timezone !== 'string' || !isValidZone(timezone)) throw new Error('no timezone')
    return timezone
  } catch (err) {
    console.log('[timezone] lookup failed:', describeFetchError(err))
    return null
  }
}

/** Null when it couldn't be looked up. */
export function getTimezone(lat: number, lon: number): Promise<string | null> {
  return tzCache.get(`${lat.toFixed(2)},${lon.toFixed(2)}`, () => loadTimezone(lat, lon))
}

/**
 * A fixed-offset zone from a UTC offset in seconds (OpenWeather's `timezone`), for when the named
 * lookup fails. Etc/GMT zones exist only for whole hours, and their sign is inverted: UTC+2 is
 * "Etc/GMT-2". Null for a half-hour offset such as India's.
 */
export function zoneFromOffset(offsetSeconds: number): string | null {
  if (!Number.isFinite(offsetSeconds) || offsetSeconds % 3600 !== 0) return null
  const hours = offsetSeconds / 3600
  if (hours === 0) return 'Etc/GMT'
  return `Etc/GMT${hours > 0 ? '-' : '+'}${Math.abs(hours)}`
}
