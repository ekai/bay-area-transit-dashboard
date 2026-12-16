import { Router } from 'express'
import { createTtlCache } from '../lib/cache.js'
import { fetchWithTimeout } from '../lib/http.js'
import { getSettings } from '../lib/settings.js'
import { nearestTideStation } from '../lib/tide-stations.js'
import { getNwsCoastalAlerts, kingTideAlert } from '../services/coastal-alerts.js'

const router = Router()

/**
 * NOAA predictions for a given window are static, but the response derived from them depends on
 * the current time, so the raw predictions are cached and the response recomputed per request.
 */
const TIDE_CACHE_MS = 6 * 60 * 60 * 1000
type TidePredictions = { items: { t: string; v: string }[]; error?: string }
const tideCache = createTtlCache<TidePredictions>({
  ttlMs: TIDE_CACHE_MS,
  shouldCache: (v) => !v.error,
})

async function loadPredictions(
  station: string,
  begin: string,
  end: string
): Promise<TidePredictions> {
  const url = `https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?product=predictions&station=${station}&datum=MLLW&begin_date=${begin}&end_date=${end}&units=english&time_zone=lst_ldt&format=json`
  const resp = await fetchWithTimeout(url)
  const data = (await resp.json()) as {
    predictions?: { t: string; v: string }[]
    error?: { message?: string }
  }
  if (data.error) {
    return { items: [], error: data.error.message ?? 'NOAA error' }
  }
  return { items: data.predictions ?? [] }
}

/** Separate cache: a different NOAA query shape (interval=hilo) and its own date-range keys. */
const WEEKLY_CACHE_MS = 6 * 60 * 60 * 1000
type WeeklyPredictions = { items: { t: string; v: string; type: string }[]; error?: string }
const weeklyCache = createTtlCache<WeeklyPredictions>({
  ttlMs: WEEKLY_CACHE_MS,
  shouldCache: (v) => !v.error,
})

/** NOAA's interval=hilo returns only the high/low extrema, pre-labeled — no peak-detection needed. */
async function loadWeeklyHighLows(
  station: string,
  begin: string,
  end: string
): Promise<WeeklyPredictions> {
  const url = `https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?product=predictions&station=${station}&datum=MLLW&begin_date=${begin}&end_date=${end}&units=english&time_zone=lst_ldt&format=json&interval=hilo`
  const resp = await fetchWithTimeout(url)
  const data = (await resp.json()) as {
    predictions?: { t: string; v: string; type: string }[]
    error?: { message?: string }
  }
  if (data.error) {
    return { items: [], error: data.error.message ?? 'NOAA error' }
  }
  return { items: data.predictions ?? [] }
}

function addDaysYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const dt = new Date(y, m - 1, d + days)
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
}

function labelForDate(date: string, todayStr: string): string {
  if (date === todayStr) return 'Today'
  if (date === addDaysYmd(todayStr, 1)) return 'Tomorrow'
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short' })
}

function groupWeeklyByDay(
  items: { t: string; v: string; type: string }[],
  todayStr: string
): {
  date: string
  label: string
  predictions: { time: string; value: number; type: 'H' | 'L' }[]
}[] {
  const byDate = new Map<string, { time: string; value: number; type: 'H' | 'L' }[]>()
  for (const it of items) {
    const date = it.t.slice(0, 10)
    const type: 'H' | 'L' = it.type === 'L' ? 'L' : 'H'
    const entry = byDate.get(date) ?? []
    entry.push({ time: it.t, value: parseFloat(it.v), type })
    byDate.set(date, entry)
  }
  return [...byDate.entries()]
    .map(([date, predictions]) => ({ date, label: labelForDate(date, todayStr), predictions }))
    .slice(0, 7)
}

router.get('/', async (_req, res) => {
  try {
    const { home } = getSettings()
    const station = nearestTideStation(home)
    const now = new Date()
    const tz = 'America/Los_Angeles'
    /**
     * h23, not hour12:false — the latter renders the midnight hour as "24", which made
     * nowTimeStr sort above every remaining time that day and skipped all of today's tides.
     */
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
    const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]))
    const todayStr = `${parts.year}-${parts.month}-${parts.day}`
    const nowTimeStr = `${todayStr} ${parts.hour}:${parts.minute}`

    /**
     * Must be the station's Pacific calendar day, not toISOString()'s UTC day — from roughly
     * 5pm Pacific onward, UTC has already rolled to tomorrow, which made NOAA's begin_date skip
     * the rest of today's tides (and the recent-history curve) every evening.
     */
    const ymdCompact = (d: Date) => {
      const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]))
      return `${p.year}${p.month}${p.day}`
    }
    const begin = ymdCompact(now)
    const end = ymdCompact(new Date(now.getTime() + 48 * 60 * 60 * 1000))
    const weekEnd = ymdCompact(new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000))

    const [cached, weeklyResult, nwsAlerts] = await Promise.all([
      tideCache.get(`${station.id}:${begin}-${end}`, () => loadPredictions(station.id, begin, end)),
      weeklyCache.get(`${station.id}:${begin}-${weekEnd}`, () =>
        loadWeeklyHighLows(station.id, begin, weekEnd)
      ),
      getNwsCoastalAlerts(home, station.marineZone),
    ])
    if (cached.error) {
      return res.json({ predictions: [], error: cached.error })
    }

    if (weeklyResult.error) {
      console.log('[tides] weekly fetch failed:', weeklyResult.error)
    }
    const weekly = groupWeeklyByDay(weeklyResult.items, todayStr)

    const items = cached.items
    /**
     * NOAA's own high/low times, the same list the daily and weekly views show. Detecting peaks in
     * the 6-minute curve instead put the same tide 1–3 minutes apart between views.
     */
    const upcoming = weekly
      .flatMap((day) => day.predictions)
      .filter((p) => p.time >= nowTimeStr)
      .slice(0, 8)
    const firstDate = upcoming[0]?.time?.slice(0, 10) ?? todayStr
    const isTomorrow = firstDate !== todayStr

    const sixHoursAgo = new Date(now.getTime() - 6 * 60 * 60 * 1000)
    const pastParts = Object.fromEntries(
      fmt.formatToParts(sixHoursAgo).map((p) => [p.type, p.value])
    )
    const pastStr = `${pastParts.year}-${pastParts.month}-${pastParts.day} ${pastParts.hour}:${pastParts.minute}`
    const curve = items
      .filter((x) => x.t >= pastStr)
      .slice(0, 120)
      .map((x) => ({ time: x.t, value: parseFloat(x.v) }))

    const kingTides = kingTideAlert(
      weekly.flatMap((day) => day.predictions),
      nowTimeStr,
      station.kingTideFt
    )

    res.json({
      station: station.name,
      predictions: upcoming,
      curve,
      isTomorrow,
      weekly,
      alerts: [...(kingTides ? [kingTides] : []), ...nwsAlerts],
    })
  } catch (err) {
    console.error('Tides error:', err)
    res.status(500).json({ error: 'Failed to fetch tides' })
  }
})

export default router
