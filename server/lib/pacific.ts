const TZ = 'America/Los_Angeles'

/** Pacific UTC offset (ms) at an instant. */
function pacificOffset(ms: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(ms))
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  const wall = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'))
  return wall - Math.floor(ms / 1000) * 1000
}

/**
 * Epoch ms of a Pacific wall-clock "HH:MM" on a Pacific date. GTFS writes after-midnight sailings
 * as "24:30"; Date.UTC rolls those into the next day. The offset is re-read at the result so a
 * time just past a DST change comes out right.
 */
export function pacificWallTime(date: string, hhmm: string): number {
  const [y, m, d] = date.split('-').map(Number)
  const [h, mi] = hhmm.split(':').map(Number)
  const asUtc = Date.UTC(y, m - 1, d, h, mi)
  const first = asUtc - pacificOffset(asUtc)
  return asUtc - pacificOffset(first)
}
