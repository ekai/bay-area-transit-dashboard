import { Router } from 'express'
import { createTtlCache, type CachedResponse } from '../lib/cache.js'
import { nextDstChange } from '../lib/dst.js'
import { fetchWithTimeout } from '../lib/http.js'
import { getSettings, type LatLng } from '../lib/settings.js'

const router = Router()
const TZ = 'America/Los_Angeles'
/** How far ahead the card starts mentioning an upcoming clock change. */
const DST_NOTICE_DAYS = 30

/** Solar times only change at the date rollover; the cache key is the date and the place. */
const SUN_CACHE_MS = 6 * 60 * 60 * 1000
const sunCache = createTtlCache<CachedResponse>({
  ttlMs: SUN_CACHE_MS,
  shouldCache: (r) => r.status === 200,
})

router.get('/', async (_req, res) => {
  try {
    /**
     * The Pacific calendar day, not toISOString()'s UTC one — from ~5pm Pacific onward UTC has
     * already rolled over, and the card showed tomorrow's sunrise and sunset every evening.
     */
    const today = new Date().toLocaleDateString('en-CA', { timeZone: TZ })
    const { home } = getSettings()
    const { status, body } = await sunCache.get(`${today}@${home.lat},${home.lng}`, () =>
      loadSunTimes(today, home)
    )
    /** Computed per request, not cached: it counts down, and it needs no upstream call. */
    const nextDst = status === 200 ? nextDstChange(Date.now(), TZ, DST_NOTICE_DAYS) : null
    res.status(status).json(nextDst ? { ...(body as object), nextDst } : body)
  } catch (err) {
    console.error('Sun error:', err)
    res.status(500).json({ error: 'Failed to fetch sun times' })
  }
})

async function loadSunTimes(today: string, { lat, lng }: LatLng): Promise<CachedResponse> {
  /** tzid makes the API read `date` as a Pacific day too, rather than a UTC one. */
  const url = `https://api.sunrise-sunset.org/json?lat=${lat}&lng=${lng}&date=${today}&tzid=${encodeURIComponent(TZ)}&formatted=0`
  const resp = await fetchWithTimeout(url)
  const data = (await resp.json()) as {
    results?: { sunrise: string; sunset: string; day_length: string | number }
  }

  const results = data.results
  if (!results) {
    return { status: 500, body: { error: 'No sunrise/sunset data' } }
  }

  const formatTime = (iso: string) => {
    const d = new Date(iso)
    return d.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone: TZ,
    })
  }

  const formatDayLength = (val: string | number) => {
    if (typeof val === 'number') {
      const h = Math.floor(val / 3600)
      const m = Math.floor((val % 3600) / 60)
      return `${h}h ${m}m`
    }
    const match = String(val).match(/(\d+):(\d+):(\d+)/)
    if (!match) return String(val)
    const [, h, m] = match
    return `${parseInt(h!, 10)}h ${parseInt(m!, 10)}m`
  }

  return {
    status: 200,
    body: {
      sunrise: formatTime(results.sunrise),
      sunset: formatTime(results.sunset),
      dayLength: formatDayLength(results.day_length),
    },
  }
}

export default router
