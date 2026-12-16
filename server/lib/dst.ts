export type DstChange = {
  /** Calendar date of the change, local time, YYYY-MM-DD. */
  date: string
  /** Local wall-clock time the clocks change at, e.g. "2:00 AM". */
  time: string
  /** "back" in November (gain an hour), "forward" in March (lose one). */
  direction: 'forward' | 'back'
  /** Size of the change in minutes (60 for US DST). */
  minutes: number
  /** Whole calendar days from today; 0 = today, 1 = tomorrow. */
  daysAway: number
}

const HOUR_MS = 60 * 60 * 1000

/** UTC offset in minutes at an instant, e.g. -420 for PDT. */
function offsetMinutes(utcMs: number, tz: string): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'shortOffset' })
    .formatToParts(new Date(utcMs))
    .find((p) => p.type === 'timeZoneName')?.value
  /** "GMT-7", "GMT-7:30", or plain "GMT" for UTC itself. */
  const m = name?.match(/GMT(?:([+-])(\d{1,2})(?::(\d{2}))?)?/)
  if (!m || !m[1]) return 0
  const mins = Number(m[2]) * 60 + Number(m[3] ?? 0)
  return m[1] === '-' ? -mins : mins
}

function localYmd(utcMs: number, tz: string): string {
  return new Date(utcMs).toLocaleDateString('en-CA', { timeZone: tz })
}

function daysBetween(fromYmd: string, toYmd: string): number {
  return Math.round((Date.parse(`${toYmd}T00:00:00Z`) - Date.parse(`${fromYmd}T00:00:00Z`)) / 864e5)
}

/**
 * The next daylight-saving change in `tz` within `windowDays`, or null. Found by watching the UTC
 * offset rather than hardcoding the US rule, so it stays right if the rule changes (California has
 * repeatedly considered permanent DST).
 */
export function nextDstChange(nowMs: number, tz: string, windowDays: number): DstChange | null {
  const startOffset = offsetMinutes(nowMs, tz)
  const limit = nowMs + windowDays * 24 * HOUR_MS
  let before = nowMs
  for (let t = nowMs + HOUR_MS; t <= limit + HOUR_MS; t += HOUR_MS) {
    if (offsetMinutes(t, tz) === startOffset) {
      before = t
      continue
    }
    /** Narrow the hour down to the exact minute of the change. */
    let lo = before
    let hi = t
    while (hi - lo > 60 * 1000) {
      const mid = lo + Math.floor((hi - lo) / 2)
      if (offsetMinutes(mid, tz) === startOffset) lo = mid
      else hi = mid
    }
    const changeAt = hi - (hi % (60 * 1000))
    const newOffset = offsetMinutes(changeAt, tz)
    /** The wall clock just before the change, read in the old offset: "2:00 AM" both ways. */
    const wall = new Date(changeAt + startOffset * 60 * 1000)
    const h = wall.getUTCHours()
    const time = `${h % 12 || 12}:${String(wall.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
    const date = wall.toISOString().slice(0, 10)
    const daysAway = daysBetween(localYmd(nowMs, tz), date)
    if (daysAway > windowDays) return null
    return {
      date,
      time,
      direction: newOffset > startOffset ? 'forward' : 'back',
      minutes: Math.abs(newOffset - startOffset),
      daysAway,
    }
  }
  return null
}
