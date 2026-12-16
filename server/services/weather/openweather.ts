import { fetchWithTimeout } from '../../lib/http.js'
import { zoneFromOffset } from '../timezone.js'
import { CITY_STATE_RE, ZIP_RE, type Forecast, type Place } from './types.js'

/**
 * OpenWeather's free plan: current conditions and five days in 3-hour steps. Everything here throws
 * when the service can't answer (a key that's wrong or not active yet, the quota, an outage).
 */

const BASE = 'https://api.openweathermap.org'

async function get(path: string, key: string): Promise<{ status: number; body: unknown }> {
  const res = await fetchWithTimeout(`${BASE}/${path}&appid=${key}`)
  /** A ZIP nobody has is a 404: an answer, not a failure. */
  if (!res.ok && res.status !== 404) throw new Error(`OpenWeather HTTP ${res.status}`)
  return { status: res.status, body: await res.json() }
}

/** A ZIP or a city name → coordinates; null when nothing matches. */
export async function findPlace(key: string, location: string): Promise<Place | null> {
  if (ZIP_RE.test(location)) {
    const { body } = await get(`geo/1.0/zip?zip=${location},US`, key)
    const geo = body as { lat?: number; lon?: number; name?: string }
    return geo.lat && geo.lon ? { lat: geo.lat, lon: geo.lon, name: geo.name ?? location } : null
  }
  /** A US state has to be spelled "Oakland,CA,US". */
  const cityState = CITY_STATE_RE.exec(location)
  const q = cityState ? `${cityState[1]},${cityState[2]},US` : location
  const { body } = await get(`geo/1.0/direct?q=${encodeURIComponent(q)}&limit=1`, key)
  /** A list of matches, best first. */
  const hit = (Array.isArray(body) ? body[0] : undefined) as
    { lat?: number; lon?: number; name?: string; state?: string; country?: string } | undefined
  if (!hit?.lat || !hit.lon || !hit.name) return null
  /** US places by state, since every state has a Springfield; elsewhere by country. */
  const where = hit.country === 'US' ? hit.state : hit.country
  return { lat: hit.lat, lon: hit.lon, name: where ? `${hit.name}, ${where}` : hit.name }
}

interface Conditions {
  main?: { temp: number; feels_like: number; humidity: number }
  weather?: { main: string; description: string }[]
}

export async function getForecast(key: string, { lat, lon }: Place): Promise<Forecast> {
  const query = `lat=${lat}&lon=${lon}&units=imperial`
  const [now, ahead] = await Promise.all([
    get(`data/2.5/weather?${query}`, key),
    get(`data/2.5/forecast?${query}`, key),
  ])
  /** `timezone` is the place's current UTC offset, in seconds. */
  const current = now.body as Conditions & { timezone?: number }
  const { list } = ahead.body as {
    list?: (Conditions & {
      dt: number
      pop?: number
      wind?: { speed: number }
      /** Part of day: "d" or "n". */
      sys?: { pod?: string }
    })[]
  }
  if (!current.main || !list?.length) throw new Error('OpenWeather sent no forecast')

  return {
    current: {
      temp: Math.round(current.main.temp),
      feelsLike: Math.round(current.main.feels_like),
      condition: current.weather?.[0]?.main ?? 'Unknown',
      description: current.weather?.[0]?.description ?? '',
    },
    slots: list.map((item) => {
      const temp = Math.round(item.main?.temp ?? 0)
      return {
        at: item.dt * 1000,
        temp,
        temps: [temp],
        feelsLike: Math.round(item.main?.feels_like ?? temp),
        condition: item.weather?.[0]?.main ?? 'Unknown',
        description: item.weather?.[0]?.description ?? '',
        pop: Math.round((item.pop ?? 0) * 100),
        humidity: item.main?.humidity ?? 0,
        windSpeed: Math.round(item.wind?.speed ?? 0),
        night: item.sys?.pod === 'n',
      }
    }),
    tz: zoneFromOffset(current.timezone ?? NaN),
  }
}
