import { createTtlCache } from '../lib/cache.js'
import { fetchWithTimeout } from '../lib/http.js'

/**
 * Announcements for one BART station — the BART card's alert box. BART's API and its
 * GTFS-RT alerts only carry system-wide advisories (which the card already shows), so this reads
 * what bart.gov itself publishes per station:
 * - the escalator and elevator outage tables behind bart.gov/stations/escalators (JSON-wrapped
 *   HTML, each row linked to /stations/<CODE>/accessible);
 * - the station page's News list, where parking and access changes (e.g. lot closures for
 *   construction) are announced, filtered to access-related items.
 */

export interface StationNotice {
  kind: 'escalator' | 'elevator' | 'news'
  title: string
  detail?: string
  url?: string
  /** "Sep 1" for news. */
  date?: string
}

const BART = 'https://www.bart.gov'
const HEADERS = { 'User-Agent': 'BayAreaTransitDashboard/1.0' }
/** News older than this is history, even if it's still listed on the station page. */
const NEWS_MAX_AGE_DAYS = 120
const MAX_NEWS = 3

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  rsquo: '’',
  lsquo: '‘',
  ldquo: '“',
  rdquo: '”',
  ndash: '–',
  mdash: '—',
}

/** Tags out, entities decoded, whitespace collapsed. */
export function htmlText(s: string): string {
  return s
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, e: string) => ENTITIES[e.toLowerCase()] ?? m)
    .replace(/\s+/g, ' ')
    .trim()
}

async function getText(url: string): Promise<string | null> {
  try {
    const res = await fetchWithTimeout(url, { headers: HEADERS })
    return res.ok ? await res.text() : null
  } catch (err) {
    console.log('[bart] station fetch failed:', url, err instanceof Error ? err.message : err)
    return null
  }
}

/** Rows of an outage table (Station, Location, Reason, Est. Return) for one station code. */
export function parseOutageTable(html: string, code: string): string[][] {
  const rows: string[][] = []
  for (const [, row] of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    if (!new RegExp(`/stations/${code}/`, 'i').test(row)) continue
    rows.push([...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => htmlText(m[1])))
  }
  return rows
}

async function outages(kind: 'escalator' | 'elevator', code: string): Promise<StationNotice[]> {
  const body = await getText(`${BART}/schedules/advisories_table/bart_${kind}_service_advisories`)
  if (!body) return []
  let html: string
  try {
    html = (JSON.parse(body) as { html?: string }).html ?? ''
  } catch {
    return []
  }
  const label = kind === 'escalator' ? 'Escalator' : 'Elevator'
  return parseOutageTable(html, code).map(([, location, reason, back]) => ({
    kind,
    title: `${label} out of service`,
    /** "Street - 7th St entrance - Up Direction" reads better without the trailing direction. */
    detail: [
      location?.replace(/\s*-\s*(?:Up|Down|Bi-Directional) Direction$/i, ''),
      reason,
      back ? `back ~${back}` : '',
    ]
      .filter(Boolean)
      .join(' · '),
    url: `${BART}/stations/${kind === 'escalator' ? 'escalators' : 'elevators'}`,
  }))
}

/** Station-specific access news, as opposed to system news that's listed on every station page. */
const ACCESS_RE =
  /\b(parking|garage|lot|entrances?|exits?|elevators?|escalators?|closures?|closed|closing|construction|bike station|pick-?up|drop-?off|shuttle|bus bridge)\b/i

interface NewsItem {
  title: string
  url: string
  /** Epoch ms, from the article URL (/news/articles/2026/news20260901-0). */
  published: number | null
}

export function parseStationNews(html: string, stationName: string): NewsItem[] {
  /** From the News heading to the next section ("station-news" also recurs as a class inside). */
  const start = html.indexOf('class="station-news"')
  if (start < 0) return []
  const block = html.slice(start).split('station-section')[0]
  const nameRe = new RegExp(stationName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
  const items: NewsItem[] = []
  for (const [, href, rawTitle] of block.matchAll(/<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const title = htmlText(rawTitle)
    if (!nameRe.test(title) && !ACCESS_RE.test(title)) continue
    const d = href.match(/news(\d{4})(\d{2})(\d{2})/)
    items.push({
      title,
      url: href.startsWith('http') ? href : `${BART}${href}`,
      published: d ? Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), 12) : null,
    })
  }
  return items
}

/**
 * The paragraph worth showing under a news title: the one with parking specifics (spaces removed
 * or left — what this box is mostly for), else any about parking, else the first substantive one.
 * Skips the "Subscribe" boilerplate.
 */
export function articleSummary(html: string): string | undefined {
  const body = html.split('node--news-article--full')[1] ?? html
  const paragraphs = [...body.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/g)]
    .map((m) => htmlText(m[1]))
    .filter((p) => p.length > 60 && !/subscribe|news alerts sent by/i.test(p))
  const pick =
    paragraphs.find(
      (p) => /\b(?:parking )?(?:spaces|spots)\b/i.test(p) && /\bparking\b/i.test(p)
    ) ??
    paragraphs.find((p) => /\bparking\b/i.test(p)) ??
    paragraphs[0]
  if (!pick) return undefined
  return pick.length > 320 ? `${pick.slice(0, 317).replace(/\s+\S*$/, '')}…` : pick
}

/** Articles don't change once published. */
const summaryCache = createTtlCache<string | null>({ ttlMs: 12 * 60 * 60 * 1000, maxEntries: 16 })

async function news(slug: string, stationName: string): Promise<StationNotice[]> {
  const page = await getText(`${BART}/stations/${slug}`)
  if (!page) return []
  const cutoff = Date.now() - NEWS_MAX_AGE_DAYS * 24 * 60 * 60 * 1000
  const items = parseStationNews(page, stationName)
    .filter((n) => n.published === null || n.published >= cutoff)
    .slice(0, MAX_NEWS)
  return Promise.all(
    items.map(async (n): Promise<StationNotice> => {
      const summary = await summaryCache.get(n.url, async () => {
        const html = await getText(n.url)
        return html ? (articleSummary(html) ?? null) : null
      })
      return {
        kind: 'news',
        title: n.title,
        url: n.url,
        ...(summary ? { detail: summary } : {}),
        ...(n.published
          ? {
              date: new Date(n.published).toLocaleDateString('en-US', {
                month: 'short',
                day: 'numeric',
                timeZone: 'America/Los_Angeles',
              }),
            }
          : {}),
      }
    })
  )
}

/** Outages change within hours; station news within days. */
const noticesCache = createTtlCache<StationNotice[]>({ ttlMs: 15 * 60 * 1000, maxEntries: 2 })

/**
 * Everything for the station, outages first. Each source fails independently to [], since these
 * are supplementary to the departures.
 */
export function getStationNotices(
  code: string,
  slug: string,
  stationName: string
): Promise<StationNotice[]> {
  return noticesCache.get(code, async () => {
    const [esc, elev, newsItems] = await Promise.all([
      outages('escalator', code),
      outages('elevator', code),
      news(slug, stationName),
    ])
    return [...elev, ...esc, ...newsItems]
  })
}
