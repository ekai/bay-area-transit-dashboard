const TZ = 'America/Los_Angeles'

/** Timetables write after-midnight sailings as "24:30"; show that as 12:30 AM, not PM. */
export function formatFerryTime(t: string): string {
  const [rawH, m] = t.split(':').map(Number)
  const h = rawH % 24
  const hour = h % 12 || 12
  const ampm = h < 12 ? 'AM' : 'PM'
  return `${hour}:${m.toString().padStart(2, '0')} ${ampm}`
}

/** "YYYY-MM-DD" and minutes since midnight, both in Pacific time. */
export function pacificToday(now: number): { date: string; minutes: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: TZ,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(now))
      .map((p) => [p.type, p.value])
  )
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  }
}

/** "24:30" → 1470, so after-midnight calls sort and compare after the evening's. */
export function ferryMinutes(t: string): number {
  const [h, m] = t.split(':').map(Number)
  return h * 60 + m
}
