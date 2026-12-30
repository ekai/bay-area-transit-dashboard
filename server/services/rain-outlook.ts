import { createTtlCache } from '../lib/cache.js'
import { describeFetchError, fetchWithTimeout } from '../lib/http.js'

/**
 * When rain is due at the Weather card's place, from Open-Meteo's 15-minute forecast (no key). In
 * the US that's NOAA's HRRR, a 3 km model rerun hourly, which is what makes "around 4:15 AM"
 * meaningful; OpenWeather's free forecast only has 3-hour steps.
 */

type Intensity = 'light' | 'moderate' | 'heavy'

export interface RainOutlook {
  /** When it eases; null when it's still going at the end of the 12-hour window. */
  end: number | null
  endLabel: string | null
  /** Whether it's dark out by then. */
  endsAtNight: boolean
  /** At its heaviest from here on. */
  intensity: Intensity
  /** The highest chance of precipitation from here on, in percent. */
  chance: number | null
  /** Every quarter hour of it, from when it began (up to 12 hours back) until it eases. */
  slots: {
    /** Epoch ms the quarter hour starts. */
    start: number
    /** That as "4:15 AM", in the place's own time zone. */
    label: string
    mm: number
    /** null when it's dry: a break in the rain. */
    intensity: Intensity | null
  }[]
}

const SLOT_MS = 15 * 60 * 1000
/** 12 hours ahead, plus the slot under way. */
const SLOTS = 49
/** 12 hours back, for how much has fallen already. */
const PAST_SLOTS = 48
/** Open-Meteo reports tenths of a millimetre; one tenth in 15 minutes is a wet slot. */
const WET_MM = 0.1
/** A spell starts where the next hour brings at least this much: a lone trace isn't rain. */
const ONSET_HOUR_MM = 0.3
/** A dry hour ends a spell; a short break inside a shower doesn't. */
const DRY_SLOTS_TO_END = 4
/** Below this chance a modeled shower is more likely noise than a forecast worth showing. */
const MIN_CHANCE = 20

const outlookCache = createTtlCache<RainOutlook | null | undefined>({
  ttlMs: 10 * 60 * 1000,
  maxEntries: 16,
  /** undefined marks a failed fetch: retry next time rather than reporting "no rain". */
  shouldCache: (r) => r !== undefined,
})

interface Minutely {
  time: number[]
  precipitation: (number | null)[]
  precipitation_probability?: (number | null)[]
  is_day?: (number | null)[]
}

/** By the rate: under 2.5 mm/h light, under 7.6 moderate, past that heavy (NWS). */
const intensityOf = (slotMm: number): Intensity =>
  slotMm * 4 < 2.5 ? 'light' : slotMm * 4 < 7.6 ? 'moderate' : 'heavy'

/**
 * The first rain spell in the window, from 15-minute totals that each cover the quarter hour
 * ending at their timestamp.
 */
export function findRain(m: Minutely, now: number, tz: string): RainOutlook | null {
  const at = m.time.map((t) => t * 1000)
  const mm = m.precipitation.map((v) => v ?? 0)
  const hourFrom = (i: number) => mm.slice(i, i + 4).reduce((a, b) => a + b, 0)
  /** The slot under way is the first one ending after now. */
  const first = at.findIndex((t) => t > now)
  if (first < 0) return null

  const onset = mm.findIndex((v, i) => i >= first && v >= WET_MM && hourFrom(i) >= ONSET_HOUR_MM)
  if (onset < 0) return null

  /** Back to when it began, if this is the rest of a spell already under way. */
  let begin = onset
  for (let i = onset - 1; i >= 0 && begin - i <= DRY_SLOTS_TO_END; i--) {
    if (mm[i] >= WET_MM) begin = i
  }

  let lastWet = onset
  let ended = false
  for (let i = onset; i < mm.length; i++) {
    if (mm[i] >= WET_MM) lastWet = i
    else if (i - lastWet >= DRY_SLOTS_TO_END) {
      ended = true
      break
    }
  }

  const probs = (m.precipitation_probability ?? [])
    .slice(onset, lastWet + 1)
    .filter((p): p is number => typeof p === 'number')
  const chance = probs.length ? Math.max(...probs) : null
  if (chance !== null && chance < MIN_CHANCE) return null

  const label = (ms: number) =>
    new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz })
  const end = ended ? at[lastWet] : null
  return {
    end,
    endLabel: end === null ? null : label(end),
    endsAtNight: m.is_day?.[lastWet] === 0,
    intensity: intensityOf(Math.max(...mm.slice(onset, lastWet + 1))),
    chance,
    slots: mm.slice(begin, lastWet + 1).map((v, k) => {
      const start = at[begin + k] - SLOT_MS
      return {
        start,
        label: label(start),
        mm: v,
        intensity: v >= WET_MM ? intensityOf(v) : null,
      }
    }),
  }
}

async function loadOutlook(lat: number, lon: number): Promise<RainOutlook | null | undefined> {
  try {
    const res = await fetchWithTimeout(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
        `&minutely_15=precipitation,precipitation_probability,is_day` +
        `&past_minutely_15=${PAST_SLOTS}&forecast_minutely_15=${SLOTS}` +
        `&timezone=auto&timeformat=unixtime`
    )
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const body = (await res.json()) as { timezone?: string; minutely_15?: Minutely }
    if (!body.minutely_15?.time?.length) throw new Error('no minutely_15 in response')
    return findRain(body.minutely_15, Date.now(), body.timezone ?? 'UTC')
  } catch (err) {
    console.log('[rain] outlook failed:', describeFetchError(err))
    return undefined
  }
}

/** The next rain within 12 hours; null when none is due or the forecast couldn't be read. */
export async function getRainOutlook(lat: number, lon: number): Promise<RainOutlook | null> {
  const key = `${lat.toFixed(2)},${lon.toFixed(2)}`
  return (await outlookCache.get(key, () => loadOutlook(lat, lon))) ?? null
}
