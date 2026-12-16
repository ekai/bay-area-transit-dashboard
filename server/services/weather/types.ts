/** What the Weather route needs from a forecast, whichever service it came from. */

export interface Place {
  lat: number
  lon: number
  /** "Alameda" for a ZIP; "Oakland, California" or "Paris, FR" for a city search. */
  name: string
}

/** Three hours of forecast. Temperatures are whole °F, wind is mph, chances are percent. */
export interface Slot {
  /** Epoch ms. */
  at: number
  temp: number
  /** Every temperature known within it, for the day's high and low. */
  temps: number[]
  feelsLike: number
  /** One of OpenWeather's categories, which the card picks its icons by: "Clear", "Rain"… */
  condition: string
  description: string
  pop: number
  humidity: number
  windSpeed: number
  night: boolean
}

export interface Forecast {
  current: { temp: number; feelsLike: number; condition: string; description: string } | null
  slots: Slot[]
  /** The place's IANA timezone, when the service gave a usable one. */
  tz: string | null
}

export const ZIP_RE = /^\d{5}$/
/** "Oakland, CA". */
export const CITY_STATE_RE = /^(.+?),\s*([A-Za-z]{2})$/
