import { createRequire } from 'module'
import { createUrlCache } from '../../lib/http.js'
import {
  alertActiveNowJson,
  longToSeconds,
  normalizeGtfsKeys,
  safeAlertUrl,
  textFromAlertField,
} from '../../lib/gtfs-alerts.js'
import { lineMatchesAny } from './lines.js'
import type { ActransitAlert } from './types.js'
import { firstString } from './util.js'

const require = createRequire(import.meta.url)
const gtfs = require('gtfs-realtime-bindings')

/**
 * The feed is agency-wide, so both panels fetched the identical response on every refresh.
 * Service alerts change on the scale of hours, not seconds.
 */
const fetchServiceAlerts = createUrlCache(5 * 60 * 1000)

const AC_HOSTS = ['actransit.org']

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * AC Transit descriptions repeat in Spanish and Chinese after "---" separators, and end with a
 * "Please see the AC Transit website…: <url>" line. Keep the first (English) section, and drop
 * that line when the alert's link is shown separately anyway.
 */
export function tidyAlertDescription(desc: string, hasUrl: boolean): string {
  let out = desc.split(/\n\s*-{3,}\s*\n/)[0]
  if (hasUrl) out = out.replace(/\s*Please see the AC Transit website[^\n]*$/i, '')
  return out.trim()
}

/** Stop ids can arrive prefixed (e.g. "AC:58222"). */
function stopMatches(stopId: string, stops: ReadonlySet<string>): boolean {
  return stops.has(stopId) || stops.has(stopId.split(':').pop() ?? '')
}

/** Match free-text (headers/descriptions): short codes use word boundaries; long names use substring. */
export function blobMatchesRoute(blob: string, routeFilters: string[]): boolean {
  const bLower = blob.toLowerCase()
  for (const raw of routeFilters) {
    const f = raw.trim()
    if (f.length < 2) continue
    const compact = f.replace(/\s/g, '')
    const isShortCode = compact.length <= 5 && /^[A-Z0-9-]+$/i.test(compact)
    if (isShortCode) {
      if (new RegExp(`\\b${escapeRegex(f)}\\b`, 'i').test(blob)) return true
    } else if (bLower.includes(f.toLowerCase())) {
      return true
    }
  }
  return false
}

/** Any string nested in an informed_entity (route IDs, internal names, etc.). */
export function informedEntityStrings(ie: Record<string, unknown>, maxDepth = 8): string[] {
  const out: string[] = []
  const walk = (node: unknown, d: number) => {
    if (d > maxDepth || node == null) return
    if (typeof node === 'string') {
      const t = node.trim()
      if (t) out.push(t)
      return
    }
    if (Array.isArray(node)) {
      for (const x of node) walk(x, d + 1)
      return
    }
    if (typeof node === 'object') {
      for (const v of Object.values(node as Record<string, unknown>)) walk(v, d + 1)
    }
  }
  walk(ie, 0)
  return out
}

export function alertAffectsRouteJson(
  alert: Record<string, unknown>,
  routeFilters: string[],
  stops: ReadonlySet<string>,
  nowSec: number
): boolean {
  const periods = alert.activePeriod ?? alert.active_period
  if (!alertActiveNowJson(periods, nowSec)) return false

  const header = textFromAlertField(alert.headerText ?? alert.header_text)
  const desc = textFromAlertField(alert.descriptionText ?? alert.description_text)
  const blob = `${header} ${desc}`
  const blobMatches = blobMatchesRoute(blob, routeFilters)

  const entities = (alert.informedEntity ?? alert.informed_entity) as
    Record<string, unknown>[] | undefined
  if (!entities || entities.length === 0) {
    return blobMatches
  }

  for (const ie of entities) {
    if (!ie || typeof ie !== 'object') continue
    const o = ie as Record<string, unknown>
    const rid = firstString(o.routeId ?? o.route_id)
    if (rid && lineMatchesAny(rid, routeFilters)) return true
    const sid = firstString(o.stopId ?? o.stop_id)
    if (sid && stopMatches(sid, stops)) return true
    const trip = o.trip as Record<string, unknown> | undefined
    if (trip) {
      const tr = firstString(trip.routeId ?? trip.route_id)
      if (tr && lineMatchesAny(tr, routeFilters)) return true
    }
    for (const s of informedEntityStrings(o)) {
      if (s.length > 120) continue
      if (lineMatchesAny(s, routeFilters)) return true
    }
  }

  return blobMatches
}

export function dedupeAlerts(items: ActransitAlert[]): ActransitAlert[] {
  const seen = new Set<string>()
  const out: ActransitAlert[] = []
  for (const a of items) {
    const k = a.header.slice(0, 200)
    if (seen.has(k)) continue
    seen.add(k)
    out.push(a)
  }
  return out
}

export function findGtfsEntityArray(node: unknown, depth = 0): unknown[] | null {
  if (depth > 12 || node == null) return null
  if (Array.isArray(node)) {
    if (
      node.length > 0 &&
      typeof node[0] === 'object' &&
      node[0] !== null &&
      'alert' in (node[0] as object)
    ) {
      return node
    }
    return null
  }
  if (typeof node !== 'object') return null
  const ent = (node as Record<string, unknown>).entity
  if (Array.isArray(ent)) {
    const hit = findGtfsEntityArray(ent, depth + 1)
    if (hit) return hit
    if (
      ent.length > 0 &&
      typeof ent[0] === 'object' &&
      ent[0] !== null &&
      'alert' in (ent[0] as object)
    ) {
      return ent
    }
  }
  for (const v of Object.values(node as Record<string, unknown>)) {
    const hit = findGtfsEntityArray(v, depth + 1)
    if (hit) return hit
  }
  return null
}

export function parseAlertsFromJsonFeed(
  data: unknown,
  routeFilters: string[],
  stops: ReadonlySet<string>,
  nowSec: number
): ActransitAlert[] {
  const entities = findGtfsEntityArray(data)
  if (!Array.isArray(entities)) return []
  const out: ActransitAlert[] = []
  for (const e of entities) {
    if (!e || typeof e !== 'object') continue
    const alert = (e as Record<string, unknown>).alert as Record<string, unknown> | undefined
    if (!alert) continue
    if (!alertAffectsRouteJson(alert, routeFilters, stops, nowSec)) continue
    const header = textFromAlertField(alert.headerText ?? alert.header_text)
    if (!header) continue
    const url = safeAlertUrl(textFromAlertField(alert.url), AC_HOSTS)
    const description = tidyAlertDescription(
      textFromAlertField(alert.descriptionText ?? alert.description_text),
      Boolean(url)
    )
    out.push({
      header,
      ...(description ? { description: description.slice(0, 500) } : {}),
      ...(url ? { url } : {}),
    })
  }
  return dedupeAlerts(out)
}

export function parseAlertsFromProtobuf(
  buffer: Buffer,
  routeFilters: string[],
  stops: ReadonlySet<string>,
  nowSec: number
): ActransitAlert[] {
  try {
    const feed = gtfs.transit_realtime.FeedMessage.decode(buffer)
    const out: ActransitAlert[] = []
    for (const ent of feed.entity) {
      const alert = ent.alert
      if (!alert) continue
      const periods = alert.activePeriod
      if (periods?.length) {
        let any = false
        for (const p of periods) {
          const start = p.start != null ? longToSeconds(p.start as unknown) : 0
          const end =
            p.end == null || longToSeconds(p.end as unknown) === 0
              ? Number.MAX_SAFE_INTEGER
              : longToSeconds(p.end as unknown)
          if (nowSec >= start && nowSec <= end) any = true
        }
        if (!any) continue
      }

      const header = textFromAlertField(alert.headerText as unknown)
      const desc = textFromAlertField(alert.descriptionText as unknown)
      const blob = `${header} ${desc}`
      const blobMatches = blobMatchesRoute(blob, routeFilters)
      const entities = alert.informedEntity ?? []
      let hit = false
      for (const ie of entities) {
        if (ie.routeId && lineMatchesAny(String(ie.routeId), routeFilters)) {
          hit = true
          break
        }
        if (ie.stopId && stopMatches(String(ie.stopId), stops)) {
          hit = true
          break
        }
        if (ie.trip?.routeId && lineMatchesAny(String(ie.trip.routeId), routeFilters)) {
          hit = true
          break
        }
        const ieObj = ie as unknown as Record<string, unknown>
        for (const s of informedEntityStrings(ieObj)) {
          if (s.length > 120) continue
          if (lineMatchesAny(s, routeFilters)) {
            hit = true
            break
          }
        }
        if (hit) break
      }
      if (!hit && !blobMatches) continue
      if (!header) continue
      const url = safeAlertUrl(textFromAlertField(alert.url as unknown), AC_HOSTS)
      const shown = tidyAlertDescription(desc, Boolean(url))
      out.push({
        header,
        ...(shown ? { description: shown.slice(0, 500) } : {}),
        ...(url ? { url } : {}),
      })
    }
    return dedupeAlerts(out)
  } catch {
    return []
  }
}

export async function fetch511RouteAlerts(
  apiKey: string,
  agency: string,
  routeFilters: string[],
  stops: ReadonlySet<string>
): Promise<ActransitAlert[]> {
  const nowSec = Math.floor(Date.now() / 1000)
  const urlJson = `https://api.511.org/transit/servicealerts?api_key=${encodeURIComponent(apiKey)}&agency=${encodeURIComponent(agency)}&format=json`
  try {
    const res = await fetchServiceAlerts(urlJson)
    const buf = res.body
    const text = buf.toString('utf8').trim()
    if (text.startsWith('{') || text.startsWith('[')) {
      try {
        const data = normalizeGtfsKeys(JSON.parse(text))
        // Do not fall through to protobuf on empty filter results — JSON body is not protobuf.
        return parseAlertsFromJsonFeed(data, routeFilters, stops, nowSec)
      } catch {
        /* invalid JSON, try protobuf */
      }
    }
    return parseAlertsFromProtobuf(buf, routeFilters, stops, nowSec)
  } catch (err) {
    console.log('[actransit] servicealerts fetch failed:', err)
    return []
  }
}

/**
 * `stops`: the boarding stop plus every stop the line serves — many 511 alerts (e.g. a stop closed
 * for construction) are tagged with stop ids only, no route.
 */
export async function fetch511RouteAlertsMultiAgency(
  apiKey: string,
  agencies: string[],
  routeFilters: string[],
  stops: ReadonlySet<string>
): Promise<ActransitAlert[]> {
  const merged: ActransitAlert[] = []
  for (const agency of [...new Set(agencies.filter(Boolean))]) {
    const part = await fetch511RouteAlerts(apiKey, agency, routeFilters, stops)
    merged.push(...part)
  }
  return dedupeAlerts(merged)
}
