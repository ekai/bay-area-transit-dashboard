import {
  alertActiveNowJson,
  normalizeGtfsKeys,
  safeAlertUrl,
  textFromAlertField,
} from '../lib/gtfs-alerts.js'
import { FERRY_OPERATORS, type FerryOperator } from '../lib/ferry-network.js'
import { createUrlCache } from '../lib/http.js'

export type FerryAlert = { header: string; description?: string; url?: string }

/** Agency-wide feed; alerts change on the scale of hours. */
const fetchFeed = createUrlCache(5 * 60 * 1000)

/**
 * Alerts end with "Details: sfbf.mobi/…" or "Learn more … at sfbf.mobi/…" — redundant once the
 * alert links to its page.
 */
function stripDetailsLink(text: string): string {
  return text
    .replace(
      /\s*(?:Details(?:\s+at)?|Learn more[^:]*?)\s*:?\s*(?:https?:\/\/)?sfbf\.mobi\/\S*\s*$/i,
      ''
    )
    .trim()
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * What an alert has to be about: the card's routes today and on the next day with boats, and the
 * names of its terminals.
 */
export interface FerryInterest {
  routes: readonly string[]
  routeNames: Readonly<Record<string, string>>
  places: readonly string[]
}

const mentions = (text: string, place: string) =>
  new RegExp(`\\b${escapeRegex(place)}\\b`, 'i').test(text)

/**
 * Untagged (system-wide) alerts are kept unless they're clearly about other routes: kept when they
 * mention one of the card's terminals, dropped when they name another route's destination (e.g.
 * "…between SF and Vallejo") without that, kept otherwise ("New schedules … for most routes").
 */
export function untaggedIsRelevant(
  text: string,
  { routes, routeNames, places }: FerryInterest
): boolean {
  if (places.some((p) => mentions(text, p))) return true
  const otherPlaces = Object.entries(routeNames)
    .filter(([short]) => !routes.includes(short))
    .flatMap(([, long]) => long.split(/\s*(?:&|\/|,|\s-\s)\s*/))
    .map((p) => p.trim())
    .filter((p) => p.length >= 3)
  return !otherPlaces.some((p) => mentions(text, p))
}

/**
 * An operator's active alerts that apply to the card's trip. Route-tagged alerts must name one of them; untagged ones go through
 * untaggedIsRelevant. Failures return [] — alerts are supplementary to the schedule.
 */
export async function fetchFerryAlerts(
  apiKey: string,
  operator: FerryOperator,
  interest: FerryInterest
): Promise<FerryAlert[]> {
  try {
    const res = await fetchFeed(
      `https://api.511.org/transit/servicealerts?api_key=${encodeURIComponent(apiKey)}&agency=${operator}&format=json`
    )
    if (!res.ok) return []
    const data = normalizeGtfsKeys(
      JSON.parse(res.body.toString('utf8').replace(/^\uFEFF/, ''))
    ) as {
      entity?: { alert?: Record<string, unknown> }[]
    }
    const nowSec = Math.floor(Date.now() / 1000)
    const out: FerryAlert[] = []
    for (const e of data.entity ?? []) {
      const alert = e.alert
      if (!alert || !alertActiveNowJson(alert.activePeriod, nowSec)) continue
      const rawHeader = textFromAlertField(alert.headerText)
      const rawDesc = textFromAlertField(alert.descriptionText)
      const informed = (alert.informedEntity ?? []) as { routeId?: string }[]
      const tagged = informed.map((x) => x.routeId).filter((r): r is string => Boolean(r))
      const relevant =
        tagged.length > 0
          ? tagged.some((r) => interest.routes.includes(r))
          : untaggedIsRelevant(`${rawHeader} ${rawDesc}`, interest)
      if (!relevant) continue
      const header = stripDetailsLink(rawHeader)
      if (!header) continue
      const description = stripDetailsLink(rawDesc)
      const url = safeAlertUrl(textFromAlertField(alert.url), FERRY_OPERATORS[operator].hosts)
      out.push({
        header,
        ...(description && description !== header
          ? { description: description.slice(0, 500) }
          : {}),
        ...(url ? { url } : {}),
      })
    }
    return out
  } catch (err) {
    console.log('[ferry] alerts unavailable:', err instanceof Error ? err.message : err)
    return []
  }
}
