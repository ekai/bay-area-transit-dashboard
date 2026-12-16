import { useState, useEffect, useId, useRef } from 'react'
import type { RainOutlook, WeatherData, WeatherForecastDetail } from '../App'
import { useNow } from '../lib/time'
import Card from './Card'
import AlertBox from './AlertBox'
import IconButton from './IconButton'
import RadarMap, { radarCovers } from './RadarMap'

const ZIP_RE = /^\d{5}$/

/** OpenWeather's condition categories, which the server uses for every source, as emoji. */
function weatherEmoji(condition: string, night = false): string {
  switch (condition) {
    case 'Clear':
      return night ? '🌙' : '☀️'
    case 'Clouds':
      return '☁️'
    case 'Rain':
      return '🌧️'
    case 'Drizzle':
      return '🌦️'
    case 'Thunderstorm':
      return '⛈️'
    case 'Snow':
      return '❄️'
    case 'Mist':
    case 'Fog':
    case 'Haze':
    case 'Smoke':
    case 'Dust':
    case 'Sand':
    case 'Ash':
      return '🌫️'
    case 'Squall':
    case 'Tornado':
      return '🌪️'
    default:
      return '🌡️'
  }
}

/** Temperature (°F) → color stops, blue for cold through orange for hot. */
const TEMP_STOPS: [number, [number, number, number]][] = [
  [40, [96, 165, 250]], // blue-400
  [52, [45, 212, 191]], // teal-400
  [62, [163, 230, 53]], // lime-400
  [72, [251, 191, 36]], // amber-400
  [85, [249, 115, 22]], // orange-500
]

function tempColor(t: number): string {
  const first = TEMP_STOPS[0]
  const last = TEMP_STOPS[TEMP_STOPS.length - 1]
  if (t <= first[0]) return `rgb(${first[1].join(' ')})`
  if (t >= last[0]) return `rgb(${last[1].join(' ')})`
  const i = TEMP_STOPS.findIndex(([stop]) => stop >= t)
  const [t0, c0] = TEMP_STOPS[i - 1]
  const [t1, c1] = TEMP_STOPS[i]
  const f = (t - t0) / (t1 - t0)
  return `rgb(${c0.map((c, k) => Math.round(c + (c1[k] - c) * f)).join(' ')})`
}

/** Only worth a glance when rain is a real possibility. */
const SHOW_POP_AT = 20

/** "5:00 PM" → "5 PM", for the compact "until" note on a cut-off day. */
function shortTime(time: string): string {
  return time.replace(':00', '')
}

/**
 * One row per day. Every bar shares one scale (the week's lowest low to highest high), so each
 * day's position and length show how it compares, and its gradient shows how warm it actually is.
 */
function ForecastList({
  forecast,
  currentTemp,
  onSelect,
}: {
  forecast: NonNullable<WeatherData['forecast']>
  currentTemp: number | undefined
  onSelect: (index: number) => void
}) {
  const weekLow = Math.min(...forecast.map((f) => f.low))
  const weekHigh = Math.max(...forecast.map((f) => f.high))
  const span = weekHigh - weekLow || 1
  const pct = (t: number) => ((t - weekLow) / span) * 100

  return (
    <ul className="divide-y divide-slate-700/60">
      {forecast.map((f, i) => {
        const isToday = f.day === 'Today'
        const lastSlot = f.details?.[f.details.length - 1]?.time
        const note = isToday ? null : f.partial && lastSlot ? `until ${shortTime(lastSlot)}` : null
        return (
          <li key={f.day}>
            <button
              type="button"
              onClick={() => onSelect(i)}
              className="grid w-full grid-cols-[4.25rem_2rem_2rem_1fr_2rem] items-center gap-1.5 rounded-md px-1 py-2 text-left hover:bg-slate-700/30 focus:outline-none focus:ring-2 focus:ring-sky-500/50"
              title={`${f.day}: ${f.condition}, ${f.low}°–${f.high}°`}
            >
              <span className="leading-tight">
                <span className="block text-sm font-medium text-slate-200">{f.day}</span>
                {note && <span className="block text-[10px] text-slate-500">{note}</span>}
              </span>
              {/** Rain chance sits under the icon, not in its own column, so the bar keeps the width. */}
              <span className="flex flex-col items-center leading-none" aria-label={f.condition}>
                <span className="text-lg">{weatherEmoji(f.condition)}</span>
                {(f.pop ?? 0) >= SHOW_POP_AT && (
                  <span className="mt-0.5 text-[10px] text-sky-400 tabular-nums">{f.pop}%</span>
                )}
              </span>
              <span className="text-right text-sm text-slate-400 tabular-nums">{f.low}°</span>
              <span className="relative h-1.5 rounded-full bg-slate-700/80">
                <span
                  className={`absolute inset-y-0 rounded-full ${f.partial && !isToday ? 'opacity-60' : ''}`}
                  style={{
                    left: `${pct(f.low)}%`,
                    width: `${Math.max(pct(f.high) - pct(f.low), 3)}%`,
                    background: `linear-gradient(to right, ${tempColor(f.low)}, ${tempColor(f.high)})`,
                  }}
                />
                {isToday && currentTemp !== undefined && (
                  <span
                    className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white ring-2 ring-slate-800"
                    style={{ left: `${pct(currentTemp)}%` }}
                    title={`Now ${currentTemp}°`}
                  />
                )}
              </span>
              <span className="text-right text-sm font-medium text-slate-100 tabular-nums">
                {f.high}°
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/**
 * A day's 3-hour slots in the same style as the 5-day list. Each bar runs from the day's coolest
 * slot to that slot's temperature, so reading down the list traces the day's warm-up and cool-down.
 */
function HourlyList({ slots }: { slots: WeatherForecastDetail[] }) {
  const temps = slots.map((s) => s.temp)
  const dayLow = Math.min(...temps)
  const dayHigh = Math.max(...temps)
  /** A little headroom below the low, so the coolest slot still gets a visible bar. */
  const floor = dayLow - Math.max(2, (dayHigh - dayLow) * 0.15)
  const span = dayHigh - floor || 1

  return (
    <ul className="divide-y divide-slate-700/60">
      {slots.map((slot, i) => (
        <li key={i} className="py-2">
          <div className="grid grid-cols-[3.25rem_2rem_1fr_2.25rem] items-center gap-1.5">
            <span className="text-sm font-medium text-slate-200 tabular-nums">
              {shortTime(slot.time)}
            </span>
            <span className="flex flex-col items-center leading-none" aria-label={slot.condition}>
              <span className="text-lg">{weatherEmoji(slot.condition, slot.night)}</span>
              {slot.pop >= SHOW_POP_AT && (
                <span className="mt-0.5 text-[10px] text-sky-400 tabular-nums">{slot.pop}%</span>
              )}
            </span>
            <span className="relative h-1.5 rounded-full bg-slate-700/80">
              <span
                className="absolute inset-y-0 left-0 rounded-full"
                style={{
                  width: `${((slot.temp - floor) / span) * 100}%`,
                  background: `linear-gradient(to right, ${tempColor(dayLow)}, ${tempColor(slot.temp)})`,
                }}
              />
            </span>
            <span className="text-right text-sm font-medium text-slate-100 tabular-nums">
              {slot.temp}°
            </span>
          </div>
          <p className="mt-0.5 pl-24 text-xs text-slate-500">
            <span className="capitalize">{slot.description}</span> · feels {slot.feelsLike}° ·{' '}
            {slot.windSpeed} mph wind · {slot.humidity}% humidity
          </p>
        </li>
      ))}
    </ul>
  )
}

/** A ZIP shows as "Alameda, 94501"; a city search shows as the name found. */
function PlaceBadge({
  place,
  label,
  onSubmit,
}: {
  place: string
  label: string
  onSubmit: (place: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(place)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!editing) return
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [editing])

  const commit = () => {
    const next = value.trim().replace(/\s+/g, ' ')
    if (next && next !== place) onSubmit(next)
    else setValue(place)
    setEditing(false)
  }

  if (editing) {
    return (
      <input
        ref={inputRef}
        type="text"
        enterKeyHint="go"
        autoComplete="off"
        maxLength={80}
        value={value}
        placeholder="ZIP or city"
        onChange={(e) => setValue(e.target.value)}
        onClick={(e) => e.stopPropagation()}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            commit()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            setValue(place)
            setEditing(false)
          }
        }}
        aria-label="ZIP code or city"
        /** 16px text: iOS zooms the page into any smaller input. */
        className="w-48 max-w-full rounded border border-sky-500 bg-slate-700 px-1.5 text-base font-semibold text-slate-100 placeholder:font-normal placeholder:text-slate-400 focus:outline-none"
      />
    )
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        setValue(place)
        setEditing(true)
      }}
      className="underline decoration-slate-500 decoration-dotted underline-offset-2 hover:text-sky-400 focus:outline-none focus:text-sky-400"
      title="Click to change: a ZIP code or a city"
    >
      {label}
    </button>
  )
}

/** EPA AQI categories, in colors that read on the dark card, with the EPA's guidance for each. */
const AQI_LEVELS = [
  {
    max: 50,
    label: 'Good',
    color: '#4ade80',
    meaning: 'Air quality is satisfactory, with little or no risk.',
  },
  {
    max: 100,
    label: 'Moderate',
    color: '#facc15',
    meaning: 'Acceptable, though a few unusually sensitive people may feel effects.',
  },
  {
    max: 150,
    label: 'Unhealthy for sensitive groups',
    color: '#fb923c',
    meaning:
      'Children, older adults and people with heart or lung conditions should cut back on long or heavy outdoor exertion.',
  },
  {
    max: 200,
    label: 'Unhealthy',
    color: '#f87171',
    meaning:
      'Anyone may feel effects; sensitive groups should avoid long or heavy outdoor exertion.',
  },
  {
    max: 300,
    label: 'Very unhealthy',
    color: '#c084fc',
    meaning: 'Health alert: everyone is more likely to be affected. Limit time outdoors.',
  },
  {
    max: Infinity,
    label: 'Hazardous',
    color: '#f43f5e',
    meaning: 'Health warning of emergency conditions: everyone should avoid outdoor activity.',
  },
]

/**
 * One line under the temperature: a colored AQI pill, then its category and main pollutant. The
 * pill explains the reading in a tooltip, on hover or, since phones can't hover, on tap.
 */
function AirQualityLine({ aqi, pollutant }: { aqi: number; pollutant: string }) {
  const level = AQI_LEVELS.find((l) => aqi <= l.max) ?? AQI_LEVELS[AQI_LEVELS.length - 1]
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLSpanElement>(null)
  const tipId = useId()

  /** A tap anywhere else, or Escape, closes a tapped-open tooltip. */
  useEffect(() => {
    if (!open) return
    const onPointer = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      <span ref={ref} className="group relative inline-flex shrink-0">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-describedby={tipId}
          aria-expanded={open}
          className="peer inline-flex cursor-help items-center gap-1.5 rounded-full px-2.5 py-0.5 font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/60"
          style={{ backgroundColor: `${level.color}26`, color: level.color }}
        >
          <span
            aria-hidden
            className="h-2 w-2 rounded-full"
            style={{ backgroundColor: level.color }}
          />
          AQI {aqi}
        </button>
        <span
          id={tipId}
          role="tooltip"
          className={`pointer-events-none absolute left-0 top-full z-20 mt-1.5 w-64 max-w-[calc(100vw-4rem)] rounded-lg bg-slate-700 px-3 py-2 text-xs font-normal leading-snug text-slate-100 shadow-lg transition-opacity peer-focus-visible:opacity-100 [@media(hover:hover)]:group-hover:opacity-100 ${
            open ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <span className="block font-semibold" style={{ color: level.color }}>
            {aqi} · {level.label}
          </span>
          <span className="mt-0.5 block">{level.meaning}</span>
          <span className="mt-1.5 block text-slate-400">
            The US Air Quality Index runs 0–500; lower is cleaner, and over 100 is unhealthy for
            some. Estimated hourly for this location by Open-Meteo.
          </span>
        </span>
      </span>
      <span className="text-slate-400">
        {level.label}
        {pollutant && <span className="text-slate-500"> · {pollutant}</span>}
      </span>
    </div>
  )
}

/** "in 45 min" under an hour, then "in 3 hr". */
function inTime(ms: number): string {
  const min = Math.max(5, Math.round(ms / 60_000 / 5) * 5)
  return min < 60 ? `in ${min} min` : `in ${Math.round(min / 60)} hr`
}

/**
 * Rain due in the next 12 hours, from the server's 15-minute forecast. Times are absolute, so the
 * "in 2 hr" and the switch to "Raining now" stay right between refreshes.
 */
function RainLine({ rain }: { rain: RainOutlook }) {
  const now = useNow()
  if (rain.end !== null && rain.end <= now) return null
  const raining = rain.start <= now
  const easing = rain.endLabel
    ? `easing around ${rain.endLabel}`
    : 'not easing in the next 12 hours'
  const details = [
    raining ? rain.intensity : `${rain.intensity} at its heaviest`,
    !raining && rain.chance !== null ? `${rain.chance}% chance` : null,
    easing,
  ].filter(Boolean)
  return (
    <div className="mb-4 rounded-lg bg-sky-500/10 px-3 py-2 ring-1 ring-sky-500/30">
      <p className="text-sm font-medium text-sky-200">
        🌧️{' '}
        {raining ? (
          'Raining now'
        ) : (
          <>
            Rain around {rain.startLabel}{' '}
            <span className="font-normal text-sky-300/80">· {inTime(rain.start - now)}</span>
          </>
        )}
      </p>
      <p className="mt-0.5 text-xs text-sky-200/70">
        {details.join(' · ').replace(/^\w/, (c) => c.toUpperCase())}
      </p>
    </div>
  )
}

const RADAR_KEY = 'weatherRadarOpen'

function loadRadarOpen(): boolean {
  try {
    return localStorage.getItem(RADAR_KEY) !== '0'
  } catch {
    return true
  }
}

/** Open by default; closing it is remembered per device, so a phone can skip the tiles. */
function RadarSection({ coords, label }: { coords: { lat: number; lon: number }; label: string }) {
  const [open, setOpen] = useState(loadRadarOpen)
  const toggle = () => {
    setOpen(!open)
    try {
      localStorage.setItem(RADAR_KEY, open ? '0' : '1')
    } catch {
      /** Storage disabled — the choice still holds until the page reloads. */
    }
  }
  return (
    <div className="mb-4 border-t border-slate-700 pt-3">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        className="mb-2 flex w-full items-center justify-between text-xs text-slate-500 hover:text-slate-300 focus:outline-none focus-visible:text-sky-400"
      >
        <span>Radar · past hour</span>
        <span aria-hidden>{open ? '▾' : '▸'}</span>
      </button>
      {open &&
        (radarCovers(coords.lat, coords.lon) ? (
          <RadarMap lat={coords.lat} lon={coords.lon} label={label} />
        ) : (
          <p className="text-sm text-slate-500">Radar covers the lower 48 US states only.</p>
        ))}
    </div>
  )
}

interface Props {
  data: WeatherData | null
  /** This device's own pick, a ZIP or a city name; null follows the household's home. */
  place: string | null
  /** The home's place, which the reset button goes back to; undefined until settings load. */
  defaultPlace?: string
  /** null goes back to the default. */
  onPlaceChange: (place: string | null) => void
}

export default function WeatherCard({ data, place: picked, defaultPlace, onPlaceChange }: Props) {
  const place = picked ?? defaultPlace ?? data?.location ?? ''
  const [detailDay, setDetailDay] = useState<number | null>(null)
  /**
   * A long city name inside the header's icon+title flex row wrapped awkwardly (e.g. splitting
   * mid-parenthetical). Its own line below the title can wrap freely without disturbing that row.
   */
  const isZip = ZIP_RE.test(place)
  const locationLine = (
    <p className="mb-3 text-sm text-slate-400">
      📍 {isZip && data?.city ? `${data.city}, ` : ''}
      <PlaceBadge
        place={place}
        label={isZip ? place : (data?.city ?? place)}
        onSubmit={onPlaceChange}
      />
      {picked && defaultPlace && picked.toLowerCase() !== defaultPlace.toLowerCase() && (
        <span className="ml-1.5 inline-flex align-middle">
          <IconButton
            icon="↩️"
            label={`Reset location to ${defaultPlace}`}
            align="left"
            onClick={() => onPlaceChange(null)}
          />
        </span>
      )}
    </p>
  )

  useEffect(() => {
    if (detailDay == null) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDetailDay(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [detailDay])

  if (!data) {
    return (
      <Card title="Weather" icon="🌤️">
        {locationLine}
        <div className="animate-pulse h-24 bg-slate-700/50 rounded" />
      </Card>
    )
  }

  if (data.error && !data.current) {
    return (
      <Card title="Weather" icon="🌤️">
        {locationLine}
        <p className="text-amber-400">{data.error}</p>
      </Card>
    )
  }

  const current = data.current
  const forecast = data.forecast ?? []
  const spareTheAir = data.spareTheAir ?? []
  const selectedForecast = detailDay != null ? forecast[detailDay] : null
  const hasDetails = selectedForecast?.details && selectedForecast.details.length > 0

  return (
    <>
      <Card title="Weather" icon="🌤️">
        {locationLine}
        {data.alerts.length > 0 && (
          <AlertBox
            id="weather"
            title="Alerts"
            count={data.alerts.length}
            content={data.alerts.map((a) => `${a.event} ${a.description}`).join('|')}
            className="mb-4"
          >
            {data.alerts.map((a, i) => (
              <p key={i} className="text-sm text-amber-200 mt-1">
                {a.event}: {a.description.slice(0, 100)}...
              </p>
            ))}
          </AlertBox>
        )}
        {current && (
          <div className="flex items-center gap-4 mb-4">
            <span className="text-5xl font-bold text-sky-400">{current.temp}°</span>
            <div>
              <p className="capitalize text-slate-300">{current.description}</p>
              <p className="text-slate-500 text-sm">Feels like {current.feelsLike}°</p>
            </div>
          </div>
        )}
        {data.airQuality && <AirQualityLine {...data.airQuality} />}
        {data.rain && <RainLine rain={data.rain} />}
        {data.coords && <RadarSection coords={data.coords} label={data.city ?? place} />}
        {forecast.length > 0 && (
          <div className="border-t border-slate-700 pt-3">
            <p className="text-xs text-slate-500 mb-1">
              {forecast[0]?.day === 'Today'
                ? `Today + next ${forecast.length - 1} days`
                : `Next ${forecast.length} days`}{' '}
              · tap a day for hourly detail
            </p>
            <ForecastList forecast={forecast} currentTemp={current?.temp} onSelect={setDetailDay} />
          </div>
        )}
        {data.source && (
          <p className="mt-2 text-right text-[11px] text-slate-500">
            Forecast:{' '}
            <a
              href={data.source.url}
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-slate-300 hover:underline"
            >
              {data.source.name}
            </a>
          </p>
        )}
        {spareTheAir.length > 0 && (
          <AlertBox
            id="spare-the-air"
            title="Spare the Air"
            count={spareTheAir.length}
            content={spareTheAir.map((d) => `${d.date} ${d.status}`).join('|')}
            className="mt-4"
          >
            <ul className="space-y-1 mt-1">
              {spareTheAir.map((d) => (
                <li key={d.date} className="text-sm text-amber-100/95">
                  <span className="text-amber-200/70">{d.label}:</span> {d.status}
                </li>
              ))}
            </ul>
            <a
              href="https://www.sparetheair.org/"
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1 inline-block text-xs text-amber-400/80 hover:underline"
            >
              sparetheair.org →
            </a>
          </AlertBox>
        )}
      </Card>

      {detailDay != null && selectedForecast && (
        <div
          className="safe-area-pad [--safe-pad:1rem] fixed inset-0 z-50 flex items-center justify-center bg-black/60"
          onClick={() => setDetailDay(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Forecast detail"
        >
          <div
            className="bg-slate-800 rounded-xl border border-slate-600 shadow-xl max-w-md w-full max-h-[85vh] overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between p-4 border-b border-slate-700">
              <div>
                <h3 className="text-lg font-semibold text-slate-100">{selectedForecast.day}</h3>
                <p className="text-sm text-slate-400">
                  {weatherEmoji(selectedForecast.condition)} {selectedForecast.condition} ·{' '}
                  {selectedForecast.low}°–{selectedForecast.high}°
                  {(selectedForecast.pop ?? 0) >= SHOW_POP_AT && (
                    <span className="text-sky-400"> · {selectedForecast.pop}% rain</span>
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailDay(null)}
                className="text-slate-400 hover:text-slate-200 p-1 rounded focus:outline-none focus:ring-2 focus:ring-sky-500"
                aria-label="Close"
              >
                ×
              </button>
            </div>
            <div className="px-4 py-2 overflow-y-auto">
              {hasDetails ? (
                <HourlyList slots={selectedForecast.details!} />
              ) : (
                <p className="text-slate-500 text-sm">
                  {weatherEmoji(selectedForecast.condition)} {selectedForecast.condition} · High{' '}
                  {selectedForecast.high}° / Low {selectedForecast.low}°
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
