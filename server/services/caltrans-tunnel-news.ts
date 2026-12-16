import { createTtlCache } from '../lib/cache.js'
import { fetchWithTimeout } from '../lib/http.js'

export type CaltransTunnelAdvisory = {
  title: string
  url: string
  /** When we could parse article body: schedule / dates / times for the closure. */
  summary?: string
  /** ISO datetime from <time itemprop="datePublished"> when present. */
  published?: string
}

const CALTRANS_HOST = 'https://dot.ca.gov'
const NEWS_INDEX_URL = `${CALTRANS_HOST}/caltrans-near-me/district-4/d4-news`

const CACHE_MS = 60 * 60 * 1000
/** Shared cache also collapses simultaneous misses, so two devices don't both crawl the index. */
const newsCache = createTtlCache<CaltransTunnelAdvisory[]>({ ttlMs: CACHE_MS, maxEntries: 1 })

const MONTH_KEYS = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
] as const

function monthIndexFromName(monthStr: string): number | null {
  const k = monthStr.toLowerCase().replace(/\.$/, '').slice(0, 3)
  const i = MONTH_KEYS.findIndex((mk) => mk === k)
  return i >= 0 ? i : null
}

function defaultYearFromPublished(published?: string): number {
  if (published) {
    const t = Date.parse(published)
    if (!Number.isNaN(t)) return new Date(t).getFullYear()
  }
  return new Date().getFullYear()
}

/** Build YYYY-MM-DD for comparison (Pacific calendar day vs today). */
function parseMonthDayYearToYmd(
  monthStr: string,
  dayStr: string,
  yearStr: string | undefined,
  defaultYear: number
): string | null {
  const monthIdx = monthIndexFromName(monthStr)
  if (monthIdx == null) return null
  const day = parseInt(dayStr, 10)
  if (!Number.isFinite(day) || day < 1 || day > 31) return null
  let year = yearStr ? parseInt(yearStr, 10) : defaultYear
  if (!Number.isFinite(year)) return null
  if (year < 100) year += 2000
  return `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

const MONTH_DAY_RE =
  /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2})(?:,?\s*(\d{4}))?\b/gi

/** All distinct dates mentioned in a text segment, ascending. */
function allDateYmdsInText(segment: string, defaultYear: number): string[] {
  const re = new RegExp(MONTH_DAY_RE.source, 'gi')
  const out = new Set<string>()
  let m: RegExpExecArray | null
  while ((m = re.exec(segment)) !== null) {
    const ymd = parseMonthDayYearToYmd(m[1], m[2], m[3], defaultYear)
    if (ymd) out.add(ymd)
  }
  return [...out].sort()
}

function dateAfterKeyword(full: string, keyword: string, defaultYear: number): string | null {
  const re = new RegExp(`\\b${keyword}\\b`, 'i')
  const m = full.match(re)
  if (!m || m.index === undefined) return null
  const slice = full.slice(m.index, m.index + 700)
  const dates = allDateYmdsInText(slice, defaultYear)
  return dates.length > 0 ? dates[dates.length - 1] : null
}

const DURATION_UNIT_DAYS = { day: 1, week: 7, month: 30 } as const

/** "...for approximately 6 months" starting from a "starting/begin(s)" date, or the publish date. */
function approxEndDateFromDuration(
  full: string,
  published: string | undefined,
  defaultYear: number
): string | null {
  const m = full.match(/\bfor\s+(?:approximately|about|roughly)?\s*(\d+)\s*(day|week|month)s?\b/i)
  if (!m) return null
  const n = parseInt(m[1], 10)
  const unitDays = DURATION_UNIT_DAYS[m[2].toLowerCase() as keyof typeof DURATION_UNIT_DAYS]

  const startYmd =
    dateAfterKeyword(full, 'start(?:ing|s|ed)?', defaultYear) ??
    dateAfterKeyword(full, 'begin(?:ning|s)?', defaultYear) ??
    (published ? pacificTodayYmd(Date.parse(published)) : null)
  if (!startYmd) return null

  const end = new Date(`${startYmd}T00:00:00`)
  end.setDate(end.getDate() + n * unitDays)
  return end.toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' })
}

/**
 * No calendar end date, no computable duration — including "until further notice"/indefinite
 * phrasing. Rather than show possibly-long-resolved work forever, presume it's over once it has
 * clearly outlived a normal closure window. 120 days is longer than any single closure seen in
 * practice but well short of "permanent"; tune via a code change if a legitimate advisory runs longer.
 */
const PRESUMED_STALE_AFTER_DAYS = 120

function presumedStaleYmd(published?: string): string | null {
  if (!published) return null
  const t = Date.parse(published)
  if (Number.isNaN(t)) return null
  const d = new Date(t)
  d.setDate(d.getDate() + PRESUMED_STALE_AFTER_DAYS)
  return d.toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' })
}

/** End date of the closure window, as YYYY-MM-DD, or null if it cannot be inferred at all. */
function extractEndDateYmd(fullText: string, published?: string): string | null {
  const defaultYear = defaultYearFromPublished(published)
  const full = fullText.replace(/\s+/g, ' ')

  const openEnded = /\b(until further notice|indefinite(?:ly)?|tbd|t\.b\.d\.)\b/i.test(full)

  if (!openEnded) {
    const a = dateAfterKeyword(full, 'through', defaultYear)
    if (a) return a
    const b = dateAfterKeyword(full, 'until', defaultYear)
    if (b) return b

    const range = full.match(
      /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2})(?:,?\s*(\d{4}))?\s*[-–]\s*(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2})(?:,?\s*(\d{4}))?\b/i
    )
    if (range) {
      return parseMonthDayYearToYmd(range[4], range[5], range[6], defaultYear)
    }

    /** No "through X"/"until X" phrasing — a plain list like "Apr 2; Apr 3; and Apr 4" implies the
     * closure ends on the last date mentioned. Requires 2+ distinct dates so a single incidental
     * date (e.g. a restated start date) isn't mistaken for an end date. */
    const dates = allDateYmdsInText(full, defaultYear)
    if (dates.length >= 2) return dates[dates.length - 1]

    const duration = approxEndDateFromDuration(full, published, defaultYear)
    if (duration) return duration
  }

  return presumedStaleYmd(published)
}

function pacificTodayYmd(nowMs: number): string {
  return new Date(nowMs).toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' })
}

function isCaltransAdvisoryExpired(a: CaltransTunnelAdvisory, nowMs: number): boolean {
  const text = `${a.title}\n${a.summary ?? ''}`
  const endYmd = extractEndDateYmd(text, a.published)
  if (!endYmd) return false
  return pacificTodayYmd(nowMs) > endYmd
}

function filterOutExpiredCaltrans(
  items: CaltransTunnelAdvisory[],
  nowMs: number
): CaltransTunnelAdvisory[] {
  const out = items.filter((a) => !isCaltransAdvisoryExpired(a, nowMs))
  if (out.length < items.length) {
    console.log('[caltrans-news] hid', items.length - out.length, 'expired advisory(ies)')
  }
  return out
}

function decodeBasicEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&ndash;/g, '–')
    .replace(/&mdash;/g, '—')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
}

function normalizeCaltransTitle(raw: string): string {
  let t = decodeBasicEntities(raw).replace(/\s+/g, ' ').trim()
  t = t.replace(/\s*\|\s*Caltrans\s*$/i, '').trim()
  return t
}

function isAllowedCaltransUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && u.hostname === 'dot.ca.gov'
  } catch {
    return false
  }
}

/** Inner HTML of the Sitecore `itemprop="articleBody"` div (balanced `</div>`). */
function extractArticleBodyInnerHtml(html: string): string | null {
  const openRe = /<div\b[^>]*\bitemprop\s*=\s*["']articleBody["'][^>]*>/i
  const om = html.match(openRe)
  if (!om || om.index === undefined) return null
  const contentStart = om.index + om[0].length
  let depth = 1
  let i = contentStart
  const lower = html.toLowerCase()
  while (i < html.length && depth > 0) {
    const divOpen = lower.indexOf('<div', i)
    const divClose = lower.indexOf('</div>', i)
    if (divClose === -1) break
    if (divOpen !== -1 && divOpen < divClose) {
      depth++
      i = divOpen + 4
    } else {
      depth--
      if (depth === 0) return html.slice(contentStart, divClose)
      i = divClose + 6
    }
  }
  return null
}

function htmlToPlainText(fragment: string): string {
  let s = fragment
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<sup[^>]*>([\s\S]*?)<\/sup>/gi, '$1')
    .replace(/<strong[^>]*>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h\d|li|ul|ol|tr)>/gi, '\n')
    .replace(/<\/strong>/gi, '\n')
  s = s.replace(/<[^>]+>/g, ' ')
  s = decodeBasicEntities(s)
  s = s
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/:\s*\n/g, ':\n')
    .replace(/(\d)\s+(th|st|nd|rd)\b/gi, '$1$2')
    .replace(/\(\s+/g, '(')
    .trim()
  return s
}

const FOOTER_NOISE =
  /quickmap|QuickMap|facebook|youtube|CleanCA|CleanWater|#\w*Alert|translated versions|mailto:|^###$|\|\s*X\s*\||427-ROAD|472-7623|511\.org:\s*https?:\/\/x\.com|Follow us on X:|Caltrans thanks the public|improve California's transportation/i

function isShortButRelevantChunk(c: string): boolean {
  if (/^Detour:\s*$/i.test(c)) return true
  if (/^Closure Schedule:?\s*$/i.test(c)) return true
  if (/^Detour\s*&\s*Access Changes:?\s*$/i.test(c)) return true
  if (/\b(Broadway entrance|7th Street entrance|Detour signs)\b/i.test(c)) return true
  return false
}

function buildScheduleSummary(plain: string): string {
  const chunks = plain
    .split(/\n+/)
    .map((c) => c.replace(/\s+/g, ' ').trim())
    .filter((c) => c.length >= 12 || isShortButRelevantChunk(c))

  const kept: string[] = []
  for (const c of chunks) {
    if (FOOTER_NOISE.test(c)) continue
    if (/^[|\s•·]+$/.test(c)) continue

    const hasDateOrTime =
      /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d/i.test(c) ||
      /\b\d{4}\b/.test(c) ||
      /\b\d{1,2}:\d{2}\s*(AM|PM)\b/i.test(c) ||
      /\b\d{1,2}\s*(PM|AM)\b/i.test(c)

    const weekdayWindow =
      /\bSunday\s+through\s+Thursday\b/i.test(c) ||
      (/\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/i.test(c) &&
        /\b(to|through)\b.*\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/i.test(c))

    const hit =
      hasDateOrTime ||
      weekdayWindow ||
      /^Detour:/i.test(c) ||
      /\bAlameda County\b/i.test(c) ||
      /\bClosure Schedule\b/i.test(c) ||
      /\bAccess Changes\b/i.test(c) ||
      /\b(one[\s-]?lane|survey team|field survey)\b/i.test(c) ||
      /\b(Broadway entrance|7th Street entrance|Detour signs)\b/i.test(c) ||
      (/\b(CLOSED|OPEN)\b/i.test(c) && /\b(entrance|Street|Broadway|7th)\b/i.test(c)) ||
      (/\b(nightly|closure|closures|scheduled|starting|begins?|implement)\b/i.test(c) &&
        /\b(tube|Webster|Posey|SR-?\s*260|Oakland|Alameda|Access Project)\b/i.test(c))

    if (hit) kept.push(c)
  }

  const merged = (() => {
    const out: string[] = []
    for (let i = 0; i < kept.length; i++) {
      const c = kept[i]!
      if (/^Detour:\s*$/i.test(c) && kept[i + 1]) {
        out.push(`Detour: ${kept[i + 1]!.trim()}`)
        i++
      } else out.push(c)
    }
    return out
  })()

  const joined = merged.join('\n\n')
  if (joined.length > 1400) return joined.slice(0, 1397) + '…'
  return joined || plain.replace(/\s+/g, ' ').trim().slice(0, 500)
}

function extractDatePublishedIso(html: string): string | undefined {
  const m = html.match(
    /<time\b[^>]*\bitemprop\s*=\s*["']datePublished["'][^>]*\bdatetime\s*=\s*["']([^"']+)["'][^>]*>/i
  )
  if (m?.[1]) return m[1].trim()
  const m2 = html.match(
    /<time\b[^>]*\bdatetime\s*=\s*["']([^"']+)["'][^>]*\bitemprop\s*=\s*["']datePublished["'][^>]*>/i
  )
  return m2?.[1]?.trim()
}

async function fetchPageAdvisory(url: string): Promise<CaltransTunnelAdvisory | null> {
  try {
    const res = await fetchWithTimeout(url, {
      headers: {
        'User-Agent': 'BayAreaTransitDashboard/1.0',
        Accept: 'text/html',
      },
    })
    if (!res.ok) {
      console.log('[caltrans-news] HTTP', res.status, url)
      return null
    }
    const html = await res.text()
    const m = html.match(/<title[^>]*>([^<]*)<\/title>/i)
    if (!m?.[1]) return null
    const title = normalizeCaltransTitle(m[1])
    if (!title) return null

    const published = extractDatePublishedIso(html)
    const bodyHtml = extractArticleBodyInnerHtml(html)
    const plain = bodyHtml ? htmlToPlainText(bodyHtml) : ''
    const summary = plain ? buildScheduleSummary(plain) : undefined

    return { title, url, ...(summary ? { summary } : {}), ...(published ? { published } : {}) }
  } catch (e) {
    console.log('[caltrans-news] fetch failed:', url, e)
    return null
  }
}

function looksLikeWebsterPoseyTunnelHeadline(title: string): boolean {
  const t = title.toLowerCase()
  return (
    t.includes('webster tube') ||
    t.includes('posey tube') ||
    t.includes('webster street tube') ||
    /\bsr[\s.-]*260\b/.test(t) ||
    /\bstate route 260\b/.test(t) ||
    (t.includes('webster') && (t.includes('tube') || t.includes('tunnel')))
  )
}

/** Matches `<div class="headline" itemprop="headline"><a ... href="...">Title</a></div>` on the index page. */
const HEADLINE_LINK_RE =
  /class="headline"[^>]*itemprop="headline"[^>]*>\s*<a\b[^>]*\bhref="([^"]+)"[^>]*>([^<]*)<\/a>/gi

/**
 * Two pages ≈ the last ~10-14 days of District 4 releases, newest first — enough margin for an
 * hourly poll to reliably catch a new Webster/Posey/SR-260 item before it scrolls off, without
 * crawling the full (200+ page) archive every run.
 */
const NEWS_INDEX_PAGES = 2

/** Finds current Webster/Posey/SR-260 articles by scanning the District 4 news index, so new
 * closures show up automatically instead of requiring someone to hardcode a URL every time. */
async function discoverTunnelAdvisoryUrls(): Promise<string[]> {
  const found = new Set<string>()
  for (let page = 1; page <= NEWS_INDEX_PAGES; page++) {
    try {
      const res = await fetchWithTimeout(`${NEWS_INDEX_URL}?page=${page}`, {
        headers: { 'User-Agent': 'BayAreaTransitDashboard/1.0', Accept: 'text/html' },
      })
      if (!res.ok) continue
      const html = await res.text()
      const re = new RegExp(HEADLINE_LINK_RE.source, 'gi')
      let m: RegExpExecArray | null
      while ((m = re.exec(html)) !== null) {
        const title = decodeBasicEntities(m[2]).trim()
        if (!looksLikeWebsterPoseyTunnelHeadline(title)) continue
        const href = m[1]
        const url = href.startsWith('http') ? href : `${CALTRANS_HOST}${href}`
        if (isAllowedCaltransUrl(url)) found.add(url)
      }
    } catch (e) {
      console.log('[caltrans-news] index fetch failed:', page, e)
    }
  }
  return [...found]
}

/**
 * Fetches official Caltrans dot.ca.gov news pages (titles + links).
 * Disabled with CALTRANS_TUNNEL_NEWS_DISABLE=1. Extra URLs: CALTRANS_TUNNEL_NEWS_URLS (comma-separated).
 */
export async function fetchCaltransTunnelAdvisories(): Promise<CaltransTunnelAdvisory[]> {
  if (process.env.CALTRANS_TUNNEL_NEWS_DISABLE === '1') {
    return []
  }

  /** Re-filtered on every read: an advisory can expire partway through the cache window. */
  const items = await newsCache.get('d4', scrapeTunnelAdvisories)
  return filterOutExpiredCaltrans(items, Date.now())
}

async function scrapeTunnelAdvisories(): Promise<CaltransTunnelAdvisory[]> {
  const extra = (process.env.CALTRANS_TUNNEL_NEWS_URLS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const discovered = await discoverTunnelAdvisoryUrls()
  const urls = [...new Set([...discovered, ...extra])].filter(isAllowedCaltransUrl)

  const results = await Promise.all(urls.map((u) => fetchPageAdvisory(u)))
  return filterOutExpiredCaltrans(
    results.filter((x): x is CaltransTunnelAdvisory => x != null),
    Date.now()
  )
}
