import { existsSync, promises as fs, readFileSync } from 'fs'
import path from 'path'
import { parseBartTrip, type BartTrip } from './bart-network.js'
import { parseFerryTrip, type FerryTrip } from './ferry-network.js'
import { parseRoadWatch, type RoadWatch } from './bridges.js'

/**
 * Where this dashboard's household is: the home every card defaults to, and the drive the Traffic
 * card shows. Kept in data/settings.json (gitignored), written by the first-run question or by
 * hand, so no one's address is in the code. Devices can still override single cards.
 */
const DATA_FILE = path.join(process.cwd(), 'data', 'settings.json')

export interface LatLng {
  lat: number
  lng: number
}

export interface Home extends LatLng {
  /** An address or a looser name: "1 Main St, Oakland", "Berkeley". */
  label: string
  /** The town alone, for headings: "Oakland". */
  town: string
  /** What the Weather card looks up: a ZIP or "Town, CA". */
  weatherPlace: string
}

export interface Commute extends LatLng {
  label: string
  /** The street address, when `label` is a place name. */
  address?: string
  /** Optional hand-picked framing for the small static map; otherwise it fits both ends. */
  view?: LatLng & { zoom: number }
}

/** One section of the AC Transit card: a stop, and one line there or all of them. */
export interface BusPanel {
  /** AC Transit's stop number, as on the pole. */
  stop: string
  stopName: string
  line?: string
  /** A heading to use instead of "Line 51A". */
  label?: string
}

export interface Settings {
  home: Home
  /** null until someone picks a destination: the Traffic card then shows no drive times. */
  commute: Commute | null
  /** These follow home until someone chooses; see each one's default. */
  bart?: BartTrip
  buses?: BusPanel[]
  roads?: RoadWatch
  ferry?: FerryTrip
}

/** Where a new copy starts: BART, SF Muni and the ferry all meet here. */
const DEFAULT_HOME: Home = {
  label: 'Embarcadero, San Francisco',
  town: 'San Francisco',
  weatherPlace: '94111',
  lat: 37.79555,
  lng: -122.39347,
}

/** The nine counties and a little beyond; the transit and traffic feeds stop about here. */
const BAY_AREA = { w: -123.6, e: -121.5, s: 36.85, n: 38.9 }
export const inBayArea = ({ lat, lng }: LatLng) =>
  lat >= BAY_AREA.s && lat <= BAY_AREA.n && lng >= BAY_AREA.w && lng <= BAY_AREA.e

/** What the weather route accepts: a ZIP, or a name that starts with a letter. */
const WEATHER_PLACE_RE = /^(\d{5}|[\p{L}\p{M}][\p{L}\p{M} .,'’-]{1,79})$/u

const asRecord = (v: unknown) =>
  v && typeof v === 'object' ? (v as Record<string, unknown>) : undefined

const asText = (v: unknown) => {
  const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : ''
  return s && s.length <= 200 ? s : undefined
}

function asPoint(v: unknown): LatLng | undefined {
  const { lat, lng } = asRecord(v) ?? {}
  if (typeof lat !== 'number' || typeof lng !== 'number') return undefined
  /** Rounded: ~1 m is plenty, and it keeps cache keys and URLs short. */
  const round = (n: number) => Math.round(n * 1e5) / 1e5
  return Math.abs(lat) <= 85 && Math.abs(lng) <= 180
    ? { lat: round(lat), lng: round(lng) }
    : undefined
}

/** A usable home from a file or a request; undefined when anything needed is missing. */
export function parseHome(v: unknown): Home | undefined {
  const raw = asRecord(v)
  const point = asPoint(v)
  const label = asText(raw?.label)
  const town = asText(raw?.town)
  const weatherPlace = asText(raw?.weatherPlace)
  if (!point || !label || !town || !weatherPlace || !WEATHER_PLACE_RE.test(weatherPlace)) {
    return undefined
  }
  return { label, town, weatherPlace, ...point }
}

export function parseCommute(v: unknown): Commute | undefined {
  const raw = asRecord(v)
  const point = asPoint(v)
  const label = asText(raw?.label)
  if (!point || !label) return undefined
  const address = asText(raw?.address)
  const center = asPoint(raw?.view)
  const zoom = asRecord(raw?.view)?.zoom
  return {
    label,
    ...(address ? { address } : {}),
    ...point,
    ...(center && typeof zoom === 'number' && zoom >= 1 && zoom <= 20
      ? { view: { ...center, zoom } }
      : {}),
  }
}

export const MAX_BUS_PANELS = 4

export function parseBuses(v: unknown): BusPanel[] | undefined {
  if (!Array.isArray(v) || v.length > MAX_BUS_PANELS) return undefined
  const panels = v.flatMap((item): BusPanel[] => {
    const raw = asRecord(item)
    const stop = asText(raw?.stop)
    const stopName = asText(raw?.stopName)
    const line = asText(raw?.line)
    const label = asText(raw?.label)
    /** Both go into upstream URLs, so accept only the shapes AC Transit uses. */
    if (!stop || !/^\d{1,7}$/.test(stop) || !stopName) return []
    if (line && !/^[A-Za-z0-9]{1,6}$/.test(line)) return []
    return [{ stop, stopName, ...(line ? { line } : {}), ...(label ? { label } : {}) }]
  })
  return panels.length === v.length ? panels : undefined
}

/** Whether anyone has answered (or skipped) the first-run question. */
export const settingsSaved = () => existsSync(DATA_FILE)

/** Read from disk each time: it's tiny, and an edit by hand then applies without a restart. */
export function getSettings(): Settings {
  let raw: Record<string, unknown> | undefined
  if (settingsSaved()) {
    try {
      raw = asRecord(JSON.parse(readFileSync(DATA_FILE, 'utf8')))
      if (!parseHome(raw?.home)) console.error('[settings] no usable home in', DATA_FILE)
    } catch (err) {
      console.error(
        '[settings] could not read',
        DATA_FILE,
        err instanceof Error ? err.message : err
      )
    }
  }
  return {
    home: parseHome(raw?.home) ?? DEFAULT_HOME,
    commute: parseCommute(raw?.commute) ?? null,
    bart: parseBartTrip(raw?.bart),
    buses: parseBuses(raw?.buses),
    roads: parseRoadWatch(raw?.roads),
    ferry: parseFerryTrip(raw?.ferry),
  }
}

/** Writes are chained so two quick saves can't interleave. */
let writing: Promise<void> = Promise.resolve()

/** Saves the given parts and keeps the rest. */
export function saveSettings(change: Partial<Settings>): Promise<void> {
  const run = writing.then(async () => {
    const json = JSON.stringify({ ...getSettings(), ...change }, null, 2)
    await fs.mkdir(path.dirname(DATA_FILE), { recursive: true })
    /** Write-then-rename, so a crash mid-write can't leave a truncated file. */
    const tmp = `${DATA_FILE}.tmp`
    await fs.writeFile(tmp, `${json}\n`)
    await fs.rename(tmp, DATA_FILE)
  })
  writing = run.catch(() => {})
  return run
}
