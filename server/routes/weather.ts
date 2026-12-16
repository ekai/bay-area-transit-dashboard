import { Router } from 'express'
import { createTtlCache, type CachedResponse } from '../lib/cache.js'
import { describeFetchError } from '../lib/http.js'
import { getSettings } from '../lib/settings.js'
import { getAirQuality, getSpareTheAirAlerts, inBaaqmd } from '../services/air-quality.js'
import { getRainOutlook } from '../services/rain-outlook.js'
import { getTimezone } from '../services/timezone.js'
import * as openMeteo from '../services/weather/open-meteo.js'
import * as openWeather from '../services/weather/openweather.js'
import { ZIP_RE, type Forecast, type Place, type Slot } from '../services/weather/types.js'

const router = Router()
/** A place name: letters in any script, spaces and the punctuation names use ("St. Louis, MO"). */
const CITY_RE = /^[\p{L}\p{M}][\p{L}\p{M} .,'’-]{1,79}$/u
/**
 * Forecast days and times are in the place's own timezone, whatever the server's; this is the
 * fallback when neither the named-zone lookup nor the forecast itself gives one.
 */
const HOME_TZ = 'America/Los_Angeles'

/** Forecasts come in 3-hour slots: 8 make a full day. */
const SLOTS_PER_DAY = 8
const MIN_SLOTS_FOR_PARTIAL_DAY = 4

function localYmd(d: Date, tz: string): string {
  return d.toLocaleDateString('en-CA', { timeZone: tz })
}

/** Several calls per miss, and the dashboard polls every 5 minutes. */
const WEATHER_CACHE_MS = 10 * 60 * 1000
/** Keyed per ZIP so switching ZIPs doesn't evict the previous one's cache entry. */
const weatherCache = createTtlCache<CachedResponse>({
  ttlMs: WEATHER_CACHE_MS,
  shouldCache: (r) => r.status === 200 && !(r.body as { error?: string } | null)?.error,
})

router.get('/', async (req, res) => {
  try {
    /** `zip` is the parameter's old name, from before city names were accepted. */
    const raw = req.query.location ?? req.query.zip
    const requested = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : ''
    const location = requested || getSettings().home.weatherPlace
    if (!ZIP_RE.test(location) && !CITY_RE.test(location)) {
      return res.status(400).json({
        error: 'Enter a 5-digit ZIP code or a city name',
        current: null,
        forecast: [],
        alerts: [],
        location,
      })
    }

    const { status, body } = await weatherCache.get(location.toLowerCase(), () =>
      loadWeather(location)
    )
    res.status(status).json(body)
  } catch (err) {
    console.error('Weather error:', err)
    res
      .status(500)
      .json({ error: 'Failed to fetch weather', current: null, forecast: [], alerts: [] })
  }
})

/** A slot as the card shows it, its time written out. */
type DayDetail = Omit<Slot, 'at' | 'temps'> & { time: string }

interface Source {
  name: string
  url: string
  findPlace: (location: string) => Promise<Place | null>
  getForecast: (place: Place) => Promise<Forecast>
}

const OPEN_METEO: Source = { name: 'Open-Meteo', url: 'https://open-meteo.com/', ...openMeteo }

/** OpenWeather when there's a key for it, then Open-Meteo, which needs none. */
function sources(): Source[] {
  const key = process.env.OPENWEATHERMAP_API_KEY?.trim()
  if (!key) return [OPEN_METEO]
  return [
    {
      name: 'OpenWeather',
      url: 'https://openweathermap.org/',
      findPlace: (location) => openWeather.findPlace(key, location),
      getForecast: (place) => openWeather.getForecast(key, place),
    },
    OPEN_METEO,
  ]
}

/**
 * The forecast from the first source that answers; `place` is null when it knows no such place.
 * Without a key, home's own coordinates beat looking up its ZIP: Open-Meteo has one point per town,
 * and San Francisco's is downtown, which says little about the Sunset.
 */
async function findForecast(location: string) {
  const { home } = getSettings()
  let failure: unknown
  for (const source of sources()) {
    try {
      const place =
        source === OPEN_METEO && location.toLowerCase() === home.weatherPlace.toLowerCase()
          ? { lat: home.lat, lon: home.lng, name: home.town }
          : await source.findPlace(location)
      return { source, place, forecast: place && (await source.getForecast(place)) }
    } catch (err) {
      console.log(`[weather] ${source.name} failed:`, describeFetchError(err))
      failure = err
    }
  }
  throw failure
}

interface Day {
  day: string
  high: number
  low: number
  condition: string
  /** Highest chance of precipitation across the day's slots, in percent. */
  pop: number
  /** Fewer than a full day of 3-hour slots: the rest of today, or the feed's cut-off last day. */
  partial: boolean
  details: DayDetail[]
}

/** 3-hour slots → today and the five days after it, each with its high, low and hourly detail. */
function toDays(slots: Slot[], currentTemp: number | null, tz: string): Day[] {
  const forecast: Day[] = []
  const byDate = new Map<
    string,
    { temps: number[]; conditions: string[]; hours: number[]; details: DayDetail[] }
  >()
  for (const { at, temps, ...slot } of slots) {
    const d = new Date(at)
    const dateKey = localYmd(d, tz)
    const detail: DayDetail = {
      time: d.toLocaleTimeString('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
        timeZone: tz,
      }),
      ...slot,
    }
    const hour = Number(
      d.toLocaleString('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: tz })
    )
    const existing = byDate.get(dateKey)
    if (existing) {
      existing.temps.push(...temps)
      existing.conditions.push(slot.condition)
      existing.hours.push(hour)
      existing.details.push(detail)
    } else {
      byDate.set(dateKey, {
        temps: [...temps],
        conditions: [slot.condition],
        hours: [hour],
        details: [detail],
      })
    }
  }
  /**
   * Labelled by date, not position: the forecast starts at the next 3-hour slot, which after
   * ~11pm is already tomorrow — positional labels then called tomorrow "Today", and so on.
   */
  const todayKey = localYmd(new Date(), tz)
  /** Calendar arithmetic, not now + 24h — that skips a day in the hour before spring-forward. */
  const tomorrow = new Date(`${todayKey}T12:00:00Z`)
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1)
  const tomorrowKey = tomorrow.toISOString().slice(0, 10)
  for (const [dateKey, { temps, conditions, hours, details }] of byDate.entries()) {
    /** Today plus the next five days. */
    if (forecast.length >= (byDate.has(todayKey) ? 6 : 5)) break
    const isToday = dateKey === todayKey
    /**
     * OpenWeather's ends exactly 120h out, so its last day stops at about the current time of day. Under
     * 12h of coverage (before ~9am) that's overnight only — its "high" would be a nighttime temp.
     */
    if (!isToday && details.length < MIN_SLOTS_FOR_PARTIAL_DAY) continue
    const label =
      dateKey === todayKey
        ? 'Today'
        : dateKey === tomorrowKey
          ? 'Tomorrow'
          : /** The date key is already local; read its weekday in UTC so no zone can shift it. */
            new Date(`${dateKey}T12:00:00Z`).toLocaleDateString('en-US', {
              weekday: 'short',
              timeZone: 'UTC',
            })
    /** The day's icon reflects midday, not whichever slot sat in the middle of a partial day. */
    let middayIdx = 0
    hours.forEach((h, j) => {
      if (Math.abs(h - 13) < Math.abs(hours[middayIdx] - 13)) middayIdx = j
    })
    /** Today's remaining slots start up to 3h out; include "now" so the range covers it. */
    const rangeTemps = isToday && currentTemp !== null ? [...temps, currentTemp] : temps
    forecast.push({
      day: label,
      high: Math.max(...rangeTemps),
      low: Math.min(...rangeTemps),
      condition: conditions[middayIdx] ?? 'Unknown',
      pop: Math.max(...details.map((x) => x.pop)),
      partial: details.length < SLOTS_PER_DAY,
      details,
    })
  }
  return forecast
}

async function loadWeather(location: string): Promise<CachedResponse> {
  const { source, place: geo, forecast: found } = await findForecast(location)
  if (!geo || !found) {
    return {
      status: 400,
      body: {
        error: ZIP_RE.test(location)
          ? `Could not find ZIP ${location}`
          : `Could not find a place called “${location}”`,
        current: null,
        forecast: [],
        alerts: [],
        location,
      },
    }
  }

  /** Air quality rides along; neither lookup ever throws, and a failure just leaves it out. */
  const airQuality = getAirQuality(geo.lat, geo.lon)
  /** Undefined outside the Bay Area district, where Spare the Air doesn't apply. */
  const spareTheAir = inBaaqmd(geo.lat, geo.lon) ? getSpareTheAirAlerts() : undefined
  const namedZone = getTimezone(geo.lat, geo.lon)
  const rain = getRainOutlook(geo.lat, geo.lon)

  const { current, slots } = found
  /** Days and hours in the place's own time: "Today" in Paris is Paris's today. */
  const tz = (await namedZone) ?? found.tz ?? HOME_TZ

  return {
    status: 200,
    body: {
      current,
      forecast: toDays(slots, current?.temp ?? null, tz),
      alerts: [],
      airQuality: await airQuality,
      spareTheAir: await spareTheAir,
      location,
      city: geo.name,
      coords: { lat: geo.lat, lon: geo.lon },
      rain: await rain,
      source: { name: source.name, url: source.url },
    },
  }
}

export default router
