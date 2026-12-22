import { createRequire } from 'module'
import { createTtlCache } from '../lib/cache.js'
import { alertActiveNowJson, safeAlertUrl, textFromAlertField } from '../lib/gtfs-alerts.js'
import { getTimetableLines, getTimetableStops } from './timetable.js'
import {
  AGENCIES,
  downloadTimetable,
  fetch511,
  fromTimetable,
  parseRef,
  quotaLow,
  type Agency,
  type StopRef,
} from './transit511.js'

const require = createRequire(import.meta.url)
const gtfs = require('gtfs-realtime-bindings')

/**
 * Service alerts for the stops on the Buses & Light Rail card. Most of what an operator sends is
 * about one stop somewhere else, so each is matched to the stops and lines it's really about.
 */

/** Where an alert applies: a stop on the card, and which of its lines; null for all of them. */
interface AffectedStop {
  id: StopRef
  lines: string[] | null
}

export interface TransitAlert {
  agency: Agency
  header: string
  description?: string
  url?: string
  stops: AffectedStop[]
}

interface FeedAlert {
  header: string
  description: string
  url?: string
  periods: unknown
  start: number
  /** Stop → the lines there it's about, where the feed pairs them up (SF Muni). */
  pairs: Map<string, Set<string>>
  /** Stops named by themselves, and lines by themselves. */
  stops: Set<string>
  lines: Set<string>
}

/** The operators' own sites, for links. */
const HOSTS: Partial<Record<Agency, string[]>> = {
  SF: ['sfmta.com'],
  AC: ['actransit.org'],
  SC: ['vta.org'],
  GG: ['goldengate.org'],
  MA: ['marintransit.org', 'marintransit.gov'],
}

/** They change over hours, and 511's hourly limit is shared with the departures. */
const alertsCache = createTtlCache<FeedAlert[]>({
  ttlMs: () => (quotaLow() ? 30 : 15) * 60 * 1000,
  maxEntries: Object.keys(AGENCIES).length,
})
/** Kept through a failed refresh. */
const lastGood = new Map<Agency, FeedAlert[]>()

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

/**
 * Marin Transit and AC Transit repeat themselves in other languages after a line of dashes, and AC
 * Transit ends by pointing to its website, which the alert links to.
 */
const tidyDescription = (s: string) =>
  s
    .replace(/\r/g, '')
    .split(/\n\s*-+\s*\n/)[0]
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\s*Please see the AC Transit website[^\n]*$/i, '')
    .trim()

/** "Save Money with Clipper!" is sent as an alert too. */
const isPromotion = (header: string) => /\bsave money\b/i.test(header)

/**
 * VTA puts a closed stop's whole line on the alert, and often names the stop only in the text:
 * "the stop at San Carlos & Josefa (RTI: 60604) will be closed", then the nearest other one.
 */
function stopsInText(header: string, description: string): string[] {
  if (!/\bstop\b/i.test(header)) return []
  const [closed] = description.split(/(?:closest|nearest|temporary) (?:bus )?stop/i)
  return [...closed.matchAll(/\bRTI:?\s*(\d+)/g)].map((m) => m[1])
}

/** SF Muni writes links into the text: "visit: SFMTA.com/Weather". */
const linkInText = (text: string, hosts: readonly string[]) => {
  const found = text.match(/\b(?:https?:\/\/)?([\w.-]+\.(?:com|org|gov)\/[\w/-]+)/i)?.[1]
  return found && safeAlertUrl(`https://${found}`, hosts)
}

interface AlertEntity {
  alert?: {
    headerText?: unknown
    descriptionText?: unknown
    url?: unknown
    activePeriod?: { start?: unknown }[]
    informedEntity?: { routeId?: string; stopId?: string; trip?: { routeId?: string } }[]
  }
}

function readAlert(agency: Agency, { alert }: AlertEntity): FeedAlert[] {
  const header = oneLine(textFromAlertField(alert?.headerText))
  if (!alert || !header || isPromotion(header)) return []
  const description = tidyDescription(textFromAlertField(alert.descriptionText))
  const hosts = HOSTS[agency] ?? []
  const pairs: FeedAlert['pairs'] = new Map()
  const stops = new Set(stopsInText(header, description))
  const lines = new Set<string>()
  for (const { routeId, stopId, trip } of alert.informedEntity ?? []) {
    const line = routeId || trip?.routeId
    if (line && stopId) {
      pairs.set(stopId, (pairs.get(stopId) ?? new Set()).add(line))
      /** AC Transit lists the stops a detour misses, but it matters all along the line. */
      if (/\bdetours?\b/i.test(header)) lines.add(line)
    } else if (stopId) stops.add(stopId)
    else if (line) lines.add(line)
  }
  return [
    {
      header,
      description:
        oneLine(description) === header
          ? ''
          : description.replace(/ ?\(RTI:?\s*\d+\)/g, '').slice(0, 500),
      url:
        safeAlertUrl(textFromAlertField(alert.url), hosts) ??
        linkInText(`${header} ${description}`, hosts),
      periods: alert.activePeriod,
      start: Number(alert.activePeriod?.[0]?.start ?? 0),
      pairs,
      stops,
      lines,
    },
  ]
}

/** About the whole operator, rather than some stops or lines. */
const isGeneral = (a: FeedAlert) => a.pairs.size + a.stops.size + a.lines.size === 0

async function loadAlerts(agency: Agency): Promise<FeedAlert[]> {
  const res = await fetch511(`servicealerts?agency=${agency}`)
  const feed = gtfs.transit_realtime.FeedMessage.decode(new Uint8Array(await res.arrayBuffer()))
  const alerts = (feed.entity as AlertEntity[])
    .flatMap((e) => readAlert(agency, e))
    .sort(
      (a, b) =>
        Number(isGeneral(a)) - Number(isGeneral(b)) ||
        b.start - a.start ||
        a.header.localeCompare(b.header)
    )
  lastGood.set(agency, alerts)
  return alerts
}

/** Alerts are an extra: without them the card is still worth having. */
async function operatorAlerts(agency: Agency): Promise<FeedAlert[]> {
  try {
    return await alertsCache.get(agency, () => loadAlerts(agency))
  } catch (err) {
    console.log(`[transit] ${agency} alerts failed:`, err instanceof Error ? err.message : err)
    return lastGood.get(agency) ?? []
  }
}

interface Stop {
  id: string
  name: string
  /** The lines that can be boarded there. */
  lines: string[]
}

/** "Metro Van Ness Station/Downtown" → "van ness" */
const stationName = (name: string) =>
  name
    .replace(/^Metro /i, '')
    .replace(/ Station.*$/i, '')
    .toLowerCase()

/** The lines at a stop that an alert is about; null for all of them, undefined if it isn't. */
export function linesAffected(alert: FeedAlert, stop: Stop): string[] | null | undefined {
  /** SF Muni's lift outages list every stop on every line through the station. */
  if (
    alert.pairs.size > 0 &&
    /\b(elevator|escalator)s?\b/i.test(alert.header) &&
    !alert.header.toLowerCase().includes(stationName(stop.name))
  ) {
    return undefined
  }
  const here = stop.lines.filter((l) => alert.lines.has(l))
  const allOr = (lines: string[]) => (stop.lines.every((l) => lines.includes(l)) ? null : lines)
  const paired = alert.pairs.get(stop.id)
  if (paired) return allOr([...paired])
  if (alert.stops.size > 0) {
    if (!alert.stops.has(stop.id)) return undefined
    return here.length > 0 ? allOr(here) : null
  }
  if (alert.lines.size > 0) return here.length > 0 ? allOr(here) : undefined
  return isGeneral(alert) ? null : undefined
}

/** What's in the timetable about these stops; an alert that names one still finds it without. */
async function describeStops(agency: Agency, ids: string[]): Promise<Stop[]> {
  const download = downloadTimetable(agency)
  try {
    const known = await getTimetableStops(agency, download)
    return await Promise.all(
      ids.map(async (id) => ({
        id,
        name: known.find((s) => s.id === id)?.name ?? id,
        lines: [
          ...new Set((await getTimetableLines(agency, id, download)).map(({ line }) => line)),
        ],
      }))
    )
  } catch {
    return ids.map((id) => ({ id, name: id, lines: [] }))
  }
}

/** The alerts in force now at these stops: each operator's newest first, then its general ones. */
export async function getTransitAlerts(refs: StopRef[]): Promise<TransitAlert[]> {
  const byAgency = new Map<Agency, string[]>()
  for (const ref of refs) {
    const { agency, id } = parseRef(ref) ?? {}
    if (!agency || !id || !fromTimetable(agency)) continue
    byAgency.set(agency, [...(byAgency.get(agency) ?? []), id])
  }
  const nowSec = Date.now() / 1000
  const found = await Promise.all(
    [...byAgency].map(async ([agency, ids]) => {
      const [alerts, stops] = await Promise.all([
        operatorAlerts(agency),
        describeStops(agency, ids),
      ])
      return alerts
        .filter((a) => alertActiveNowJson(a.periods, nowSec))
        .map((a): TransitAlert => ({
          agency,
          header: a.header,
          ...(a.description ? { description: a.description } : {}),
          ...(a.url ? { url: a.url } : {}),
          stops: stops.flatMap((stop): AffectedStop[] => {
            const lines = linesAffected(a, stop)
            return lines === undefined ? [] : [{ id: `${agency}:${stop.id}`, lines }]
          }),
        }))
        .filter((a) => a.stops.length > 0)
    })
  )
  return found.flat()
}
