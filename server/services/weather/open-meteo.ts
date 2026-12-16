import { fetchWithTimeout } from '../../lib/http.js'
import { isValidZone } from '../timezone.js'
import { CITY_STATE_RE, ZIP_RE, type Forecast, type Place, type Slot } from './types.js'

/**
 * Open-Meteo, which needs no key: the forecast for a copy without an OpenWeather key, or when
 * OpenWeather can't answer. Free for non-commercial use, with credit (the card gives it).
 */

const HOUR_MS = 60 * 60 * 1000

async function get<T>(url: string): Promise<T> {
  const res = await fetchWithTimeout(url)
  if (!res.ok) throw new Error(`Open-Meteo HTTP ${res.status}`)
  return (await res.json()) as T
}

/** Its place search knows states only by name. */
const STATES: Record<string, string> = Object.fromEntries(
  (
    'AL Alabama,AK Alaska,AZ Arizona,AR Arkansas,CA California,CO Colorado,CT Connecticut,' +
    'DE Delaware,DC District of Columbia,FL Florida,GA Georgia,HI Hawaii,ID Idaho,IL Illinois,' +
    'IN Indiana,IA Iowa,KS Kansas,KY Kentucky,LA Louisiana,ME Maine,MD Maryland,' +
    'MA Massachusetts,MI Michigan,MN Minnesota,MS Mississippi,MO Missouri,MT Montana,' +
    'NE Nebraska,NV Nevada,NH New Hampshire,NJ New Jersey,NM New Mexico,NY New York,' +
    'NC North Carolina,ND North Dakota,OH Ohio,OK Oklahoma,OR Oregon,PA Pennsylvania,' +
    'RI Rhode Island,SC South Carolina,SD South Dakota,TN Tennessee,TX Texas,UT Utah,VT Vermont,' +
    'VA Virginia,WA Washington,WV West Virginia,WI Wisconsin,WY Wyoming'
  )
    .split(',')
    .map((s) => [s.slice(0, 2), s.slice(3)])
)

interface Hit {
  name: string
  latitude: number
  longitude: number
  country_code?: string
  /** The state or region. */
  admin1?: string
  postcodes?: string[]
}

/** A ZIP or a city name → coordinates; null when nothing matches. */
export async function findPlace(location: string): Promise<Place | null> {
  const isZip = ZIP_RE.test(location)
  const [, city, code] = CITY_STATE_RE.exec(location) ?? []
  const state = STATES[code?.toUpperCase() ?? '']
  const params = new URLSearchParams({ name: state ? city : location, count: '20' })
  if (isZip || state) params.set('countryCode', 'US')
  const { results = [] } = await get<{ results?: Hit[] }>(
    `https://geocoding-api.open-meteo.com/v1/search?${params}`
  )
  const hit = results.find((h) =>
    isZip ? h.postcodes?.includes(location) : !state || h.admin1 === state
  )
  if (!hit) return null
  const where = hit.country_code === 'US' ? hit.admin1 : hit.country_code
  return {
    lat: hit.latitude,
    lon: hit.longitude,
    name: isZip || !where ? hit.name : `${hit.name}, ${where}`,
  }
}

/** WMO weather codes, in OpenWeather's categories. */
const CODES: Record<number, [condition: string, description: string]> = {
  0: ['Clear', 'clear sky'],
  1: ['Clear', 'mostly clear'],
  2: ['Clouds', 'partly cloudy'],
  3: ['Clouds', 'overcast'],
  45: ['Fog', 'fog'],
  48: ['Fog', 'freezing fog'],
  51: ['Drizzle', 'light drizzle'],
  53: ['Drizzle', 'drizzle'],
  55: ['Drizzle', 'heavy drizzle'],
  56: ['Drizzle', 'light freezing drizzle'],
  57: ['Drizzle', 'freezing drizzle'],
  61: ['Rain', 'light rain'],
  63: ['Rain', 'rain'],
  65: ['Rain', 'heavy rain'],
  66: ['Rain', 'light freezing rain'],
  67: ['Rain', 'freezing rain'],
  71: ['Snow', 'light snow'],
  73: ['Snow', 'snow'],
  75: ['Snow', 'heavy snow'],
  77: ['Snow', 'snow grains'],
  80: ['Rain', 'light showers'],
  81: ['Rain', 'showers'],
  82: ['Rain', 'heavy showers'],
  85: ['Snow', 'light snow showers'],
  86: ['Snow', 'snow showers'],
  95: ['Thunderstorm', 'thunderstorm'],
  96: ['Thunderstorm', 'thunderstorm with hail'],
  99: ['Thunderstorm', 'thunderstorm with heavy hail'],
}
/** From here up, something is falling. */
const FIRST_WET_CODE = 51
const describe = (code: number) => {
  const [condition, description] = CODES[code] ?? ['Unknown', '']
  return { condition, description }
}

type Hourly = Record<
  | 'time'
  | 'temperature_2m'
  | 'apparent_temperature'
  | 'relative_humidity_2m'
  | 'precipitation_probability'
  | 'weather_code'
  | 'wind_speed_10m'
  | 'is_day',
  (number | null)[]
>

/** Hours, from midnight local time → the 3-hour slots still to start. */
export function toSlots(h: Hourly, now: number): Slot[] {
  const slots: Slot[] = []
  for (let i = 0; i < h.time.length; i += 3) {
    const at = (h.time[i] ?? 0) * 1000
    const temps = h.temperature_2m.slice(i, i + 3).flatMap((t) => (t === null ? [] : Math.round(t)))
    if (at <= now || temps.length === 0) continue
    /** An hour's rain in the middle of a slot shouldn't go unmentioned. */
    const codes = h.weather_code.slice(i, i + 3).map((c) => c ?? 0)
    const worst = Math.max(...codes)
    slots.push({
      at,
      temp: temps[0],
      temps,
      feelsLike: Math.round(h.apparent_temperature[i] ?? temps[0]),
      ...describe(worst >= FIRST_WET_CODE ? worst : codes[0]),
      pop: Math.max(...h.precipitation_probability.slice(i, i + 3).map((p) => p ?? 0)),
      humidity: Math.round(h.relative_humidity_2m[i] ?? 0),
      windSpeed: Math.round(h.wind_speed_10m[i] ?? 0),
      night: h.is_day[i] === 0,
    })
  }
  return slots
}

export async function getForecast({ lat, lon }: Place): Promise<Forecast> {
  const body = await get<{
    timezone?: string
    current?: { temperature_2m: number; apparent_temperature: number; weather_code: number }
    hourly?: Hourly
  }>(
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
      '&current=temperature_2m,apparent_temperature,weather_code' +
      '&hourly=temperature_2m,apparent_temperature,relative_humidity_2m,' +
      'precipitation_probability,weather_code,wind_speed_10m,is_day' +
      '&temperature_unit=fahrenheit&wind_speed_unit=mph&timeformat=unixtime' +
      '&timezone=auto&forecast_days=7'
  )
  const { current, hourly, timezone } = body
  if (!current || !hourly?.time?.length) throw new Error('Open-Meteo sent no forecast')
  /** The slot that began within the last hour is still mostly ahead. */
  const slots = toSlots(hourly, Date.now() - HOUR_MS)
  return {
    current: {
      temp: Math.round(current.temperature_2m),
      feelsLike: Math.round(current.apparent_temperature),
      ...describe(current.weather_code),
    },
    slots,
    tz: timezone && isValidZone(timezone) ? timezone : null,
  }
}
