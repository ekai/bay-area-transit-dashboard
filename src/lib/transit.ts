/** The operators on the transit cards, by 511 id. */
export const AGENCY_NAMES = {
  SF: 'SF Muni',
  AC: 'AC Transit',
  CT: 'Caltrain',
  SC: 'VTA',
  GG: 'Golden Gate Transit',
  MA: 'Marin Transit',
} as const
export type Agency = keyof typeof AGENCY_NAMES

/** Whose stop it is: "SF:16992" → "SF". */
export const agencyOf = (stop: string) => stop.slice(0, stop.indexOf(':')) as Agency

/** One way along a line, as a choice of what a stop shows. */
export interface Line {
  agency: Agency
  line: string
  /** GTFS direction_id, "0" or "1". */
  direction: string
  /** Where it goes from there, most often first. */
  destinations: string[]
}

/** "SF:N:0", for saving. */
export const lineId = ({ agency, line, direction }: Omit<Line, 'destinations'>) =>
  `${agency}:${line}:${direction}`

/** Whether a departure is on one of these. Without its direction, the line will do. */
export const isOnLine = (
  chosen: string[],
  d: { agency: Agency; line: string; direction?: string }
) => {
  const { direction } = d
  return direction === undefined
    ? chosen.some((id) => id.startsWith(`${d.agency}:${d.line}:`))
    : chosen.includes(lineId({ ...d, direction }))
}

/** "SF:N:0", "SF:N:1", "SF:J:0" → "N, J" */
export const lineNames = (chosen: string[]) =>
  [...new Set(chosen.map((id) => badgeText(id.split(':')[1])))].join(', ')

/** "SF,SC" → "SF Muni, VTA" */
export const agencyList = (agencies: string) =>
  agencies
    .split(',')
    .map((id) => AGENCY_NAMES[id as Agency])
    .join(', ')

/** Service colors for the line badges. */
export function badgeColor(agency: Agency, line: string): string {
  if (agency === 'SF') {
    const metro: Record<string, string> = {
      J: '#B36E1E',
      K: '#3D8DA6',
      L: '#8B3F96',
      M: '#2E8B57',
      N: '#1F5FA8',
      T: '#C0392B',
      S: '#6B7280',
      F: '#C2662D',
      E: '#C2662D',
    }
    return metro[line.toUpperCase()] ?? '#475569'
  }
  if (agency === 'SC') {
    /** Light rail in its own colors, darkened a little for white text. */
    const rail: Record<string, string> = {
      'Blue Line': '#0071BC',
      'Green Line': '#2F7A00',
      'Orange Line': '#B85A00',
    }
    return rail[line] ?? (/^Rapid/.test(line) ? '#B4122A' : '#29588C')
  }
  if (agency === 'AC') {
    /** Near its own: Tempo, the frequent lines, Transbay and All Nighter, school, and the rest. */
    if (line === '1T') return '#782B84'
    if (/^(6|9|18|40|51A|51B|52|57)$/.test(line)) return '#A30D11'
    if (/^([A-Z]+\d?|8\d\d)$/.test(line)) return '#8F6A1A'
    return /^6\d\d$/.test(line) ? '#515553' : '#2B589C'
  }
  /** Its own maps' colors: blue for the all-day routes, red for the commute ones. */
  if (agency === 'GG') return /^(101|120|580X?)$/.test(line) ? '#2B5FC7' : '#B93232'
  /** One color for its everyday routes, gray for the school ones. */
  if (agency === 'MA') return /^6\d\d$/.test(line) ? '#515553' : '#1B65AC'
  if (/express|bullet/i.test(line)) return '#B91C1C'
  if (/limited/i.test(line)) return '#B45309'
  return '#475569'
}

/**
 * Caltrain names services "Local Weekday", "Limited Weekend"; the day adds nothing to a badge. Nor
 * does VTA's "Rapid" in "Rapid 522", or "Line" in "Blue Line".
 */
export const badgeText = (line: string) =>
  line
    .replace(/\s+(weekdays?|weekends?|saturday|sunday|line)$/i, '')
    .replace(/^(rapid|express|school)\s+(?=\d)/i, '')

const TZ = 'America/Los_Angeles'
const dayOf = (ms: number) => new Date(ms).toLocaleDateString('en-US', { timeZone: TZ })

/** "6:25 PM", or "Wed 4:51 AM" once it's another day: after the last one, the next is tomorrow. */
export const departureClock = (ms: number, now: number) =>
  new Date(ms).toLocaleTimeString('en-US', {
    ...(dayOf(ms) === dayOf(now) ? {} : { weekday: 'short' }),
    hour: 'numeric',
    minute: '2-digit',
    timeZone: TZ,
  })

/** "Now", "12 min", "3 hr 5 min", "2 days". */
export function departureWait(ms: number): string {
  const mins = Math.max(0, Math.round(ms / 60000))
  if (mins === 0) return 'Now'
  if (mins < 100) return `${mins} min`
  if (mins < 36 * 60) return `${Math.floor(mins / 60)} hr ${mins % 60} min`
  return `${Math.round(mins / (24 * 60))} days`
}
