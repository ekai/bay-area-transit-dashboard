import { promises as fs } from 'fs'
import path from 'path'

/**
 * Monthly and daily caps on billable Google Maps elements, kept on disk so restarts don't reset
 * them. Google's free allowance resets on the calendar month and its quotas at midnight, both in
 * Pacific time; once a cap is reached, callers fall back to a free source until it rolls over.
 */
const DATA_FILE = path.join(process.cwd(), 'data', 'google-usage.json')
const TZ = 'America/Los_Angeles'

/**
 * Elements per month. Distance Matrix with traffic bills as the Pro SKU, which includes 5,000 free
 * elements a month; the margin covers manual testing with the same key.
 */
export const MONTHLY_CAPS = {
  distanceMatrix: 4_500,
} as const
export type GoogleSku = keyof typeof MONTHLY_CAPS

/**
 * Elements per day: just under the 200-a-day quota set in the Cloud Console, so Google never has
 * to refuse a request, and one busy day can't take a large bite out of the month.
 */
export const DAILY_CAPS: Record<GoogleSku, number> = {
  distanceMatrix: 190,
}

interface Usage {
  month: string
  elements: Partial<Record<GoogleSku, number>>
  /** "YYYY-MM-DD", Pacific. */
  day: string
  dayElements: Partial<Record<GoogleSku, number>>
}

let usage: Promise<Usage> | null = null
/** Writes are chained so two quick reservations can't interleave and lose one. */
let writing: Promise<void> = Promise.resolve()

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ })
const currentMonth = () => today().slice(0, 7)

async function read(): Promise<Usage> {
  try {
    const raw = JSON.parse(await fs.readFile(DATA_FILE, 'utf8')) as Partial<Usage>
    return {
      month: typeof raw.month === 'string' ? raw.month : currentMonth(),
      elements: raw.elements && typeof raw.elements === 'object' ? raw.elements : {},
      day: typeof raw.day === 'string' ? raw.day : today(),
      dayElements: raw.dayElements && typeof raw.dayElements === 'object' ? raw.dayElements : {},
    }
  } catch {
    return { month: currentMonth(), elements: {}, day: today(), dayElements: {} }
  }
}

/** Shares one read, so reservations racing at startup all count against the same state. */
async function load(): Promise<Usage> {
  usage ??= read()
  const state = await usage
  if (state.month !== currentMonth()) {
    state.month = currentMonth()
    state.elements = {}
  }
  if (state.day !== today()) {
    state.day = today()
    state.dayElements = {}
  }
  return state
}

function save(state: Usage): Promise<void> {
  const json = JSON.stringify(state, null, 1)
  writing = writing
    .then(async () => {
      await fs.mkdir(path.dirname(DATA_FILE), { recursive: true })
      /** Write-then-rename, so a crash mid-write can't leave a truncated file. */
      const tmp = `${DATA_FILE}.tmp`
      await fs.writeFile(tmp, json)
      await fs.rename(tmp, DATA_FILE)
    })
    .catch((err) => console.log('[google-budget] save failed:', err))
  return writing
}

/**
 * Reserves `count` elements before a request is made, since Google bills the request whether or
 * not its result is usable. False means the day's or month's cap would be exceeded: don't call
 * Google.
 */
export async function reserveGoogleElements(sku: GoogleSku, count: number): Promise<boolean> {
  const state = await load()
  const month = state.elements[sku] ?? 0
  const day = state.dayElements[sku] ?? 0
  if (month + count > MONTHLY_CAPS[sku] || day + count > DAILY_CAPS[sku]) return false
  state.elements[sku] = month + count
  state.dayElements[sku] = day + count
  void save(state)
  return true
}

/** Today's and this month's counts and caps for each SKU, for the health endpoint and logs. */
export async function googleUsage(): Promise<
  Usage & { caps: typeof MONTHLY_CAPS; dailyCaps: typeof DAILY_CAPS }
> {
  const state = await load()
  return { ...state, caps: MONTHLY_CAPS, dailyCaps: DAILY_CAPS }
}
