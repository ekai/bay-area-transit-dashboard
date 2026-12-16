/**
 * Shared helpers for GTFS-Realtime service alerts as served by 511 (AC Transit, SF Bay Ferry).
 */

/** GTFS-RT JSON names for the keys 511 pluralizes. */
const KEY_ALIASES: Record<string, string> = {
  entities: 'entity',
  informedEntities: 'informedEntity',
  activePeriods: 'activePeriod',
  translations: 'translation',
}

/**
 * 511 serves GTFS-RT as PascalCase with plural arrays ("Entities", "Alert", "InformedEntities",
 * "Translations"), while the parser follows the GTFS-RT JSON names ("entity", "alert",
 * "informedEntity", "translation"). Unnormalized, every alert was dropped before any route check,
 * so the card never showed one.
 */
export function normalizeGtfsKeys(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(normalizeGtfsKeys)
  if (!node || typeof node !== 'object') return node
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
    const camel = k.charAt(0).toLowerCase() + k.slice(1)
    out[KEY_ALIASES[camel] ?? camel] = normalizeGtfsKeys(v)
  }
  return out
}

/** Alert links come from an outside feed and become clickable — accept the operator's own site only. */
export function safeAlertUrl(raw: string, hosts: readonly string[]): string | undefined {
  try {
    const u = new URL(raw)
    const host = u.hostname.toLowerCase()
    return u.protocol === 'https:' && hosts.some((h) => host === h || host.endsWith(`.${h}`))
      ? u.toString()
      : undefined
  } catch {
    return undefined
  }
}

export function translatedFromGtfsField(ts: unknown): string {
  if (!ts || typeof ts !== 'object') return ''
  const o = ts as { translation?: { text?: string; language?: string }[] }
  const t = o.translation
  if (!Array.isArray(t) || t.length === 0) return ''
  const en = t.find((x) => (x.language ?? '').toLowerCase().startsWith('en'))
  return (en?.text ?? t[0]?.text ?? '').trim()
}

/** 511 / GTFS-RT may use plain strings, translation objects, or CDATA wrappers. */
export function textFromAlertField(field: unknown): string {
  if (typeof field === 'string') return field.trim()
  if (!field || typeof field !== 'object') return ''
  const o = field as Record<string, unknown>
  const cdata = o['#cdata-section']
  if (typeof cdata === 'string') return cdata.trim()
  return translatedFromGtfsField(field)
}

export function longToSeconds(v: unknown): number {
  if (v == null) return 0
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'object' && v !== null && 'low' in v) {
    const lo = v as { low: number; high?: number }
    const h = lo.high ?? 0
    return lo.low + h * 4294967296
  }
  return 0
}

export function alertActiveNowJson(periods: unknown, nowSec: number): boolean {
  if (!Array.isArray(periods) || periods.length === 0) return true
  for (const p of periods) {
    if (!p || typeof p !== 'object') continue
    const o = p as { start?: unknown; end?: unknown }
    const start = longToSeconds(o.start)
    const endRaw = o.end
    const end =
      endRaw == null || longToSeconds(endRaw) === 0
        ? Number.MAX_SAFE_INTEGER
        : longToSeconds(endRaw)
    if (nowSec >= start && nowSec <= end) return true
  }
  return false
}
