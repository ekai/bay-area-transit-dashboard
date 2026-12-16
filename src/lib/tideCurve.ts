import type { TideDay } from '../App'
import { useNow } from './time'

export { useNow }

/** NOAA is queried with time_zone=lst_ldt, so every timestamp is SF Pacific wall-clock time. */
const STATION_TZ = 'America/Los_Angeles'

const stationClock = new Intl.DateTimeFormat('en-US', {
  timeZone: STATION_TZ,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
})

/** Pacific's offset from UTC at the given instant, in ms (e.g. -7h during PDT). */
function stationOffsetMs(utcMs: number): number {
  const p = Object.fromEntries(
    stationClock.formatToParts(new Date(utcMs)).map((x) => [x.type, Number(x.value)])
  )
  const wallAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return wallAsUtc - (utcMs - (utcMs % 1000))
}

/**
 * "YYYY-MM-DD HH:MM" in Pacific time → epoch ms. Parsing it as the *browser's* local time put
 * every curve point, and so the "Now" marker, hours off whenever the viewer wasn't on Pacific
 * time (e.g. checking over Tailscale while traveling).
 */
export function parseTime(t: string): number {
  const m = t.match(/(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2})/)
  if (!m) return 0
  const wallAsUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])
  /**
   * The offset depends on the instant we're solving for; guess with the offset at the wall time
   * read as UTC, then correct once in case that guess landed across a DST change.
   */
  const guess = wallAsUtc - stationOffsetMs(wallAsUtc)
  return wallAsUtc - stationOffsetMs(guess)
}

/** Linear interpolation between the two curve points bracketing `t`, clamped to the curve's ends. */
export function valueAtTime(times: number[], values: number[], t: number): number | null {
  if (times.length === 0) return null
  if (t <= times[0]) return values[0]
  const last = times.length - 1
  if (t >= times[last]) return values[last]
  for (let i = 1; i <= last; i++) {
    if (t <= times[i]) {
      const [t0, t1, v0, v1] = [times[i - 1], times[i], values[i - 1], values[i]]
      const frac = t1 === t0 ? 0 : (t - t0) / (t1 - t0)
      return v0 + (v1 - v0) * frac
    }
  }
  return values[last]
}

export interface CurvePoint {
  time: number
  value: number
}

export interface AxisTick {
  time: number
  label: string
}

export function formatClockTime(timePart: string): string {
  const [h, m] = timePart.split(':').map(Number)
  const hour = h % 12 || 12
  const ampm = h < 12 ? 'AM' : 'PM'
  return `${hour}:${m.toString().padStart(2, '0')} ${ampm}`
}

const POINTS_PER_SEGMENT = 20

/**
 * NOAA's hilo predictions give only the extrema, not a continuous curve. Between each consecutive
 * pair, ease with a cosine curve — exact at every real data point and visually close to a real
 * tide curve, without fetching 6-minute-interval data just to draw a line. Used for both the
 * single-day and whole-week charts; pass one day or several.
 */
export function buildInterpolatedCurve(days: TideDay[]): CurvePoint[] {
  const flat = days
    .flatMap((day) => day.predictions)
    .map((p) => ({ t: parseTime(p.time), v: p.value }))
    .sort((a, b) => a.t - b.t)

  const points: CurvePoint[] = []
  for (let i = 0; i < flat.length; i++) {
    points.push({ time: flat[i].t, value: flat[i].v })
    if (i < flat.length - 1) {
      const a = flat[i]
      const b = flat[i + 1]
      for (let j = 1; j < POINTS_PER_SEGMENT; j++) {
        const frac = j / POINTS_PER_SEGMENT
        const eased = (1 - Math.cos(frac * Math.PI)) / 2
        points.push({ time: a.t + (b.t - a.t) * frac, value: a.v + (b.v - a.v) * eased })
      }
    }
  }
  return points
}
