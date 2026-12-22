import { apiKey } from '../lib/keys.js'
import { relevant } from '../lib/relevance.js'
import { bartStationName, getBartAdvisories, getBartStationNotices } from '../routes/bart.js'
import { currentRoadWatch, getWatchedIncidents } from '../routes/traffic.js'
import { fetchActransitAlerts } from './actransit/line-alerts.js'
import { getSpareTheAirAlerts } from './air-quality.js'
import { busProfiles } from './actransit/profiles.js'
import { fetchCaltransTunnelAdvisories } from './caltrans-tunnel-news.js'
import { getFerryBoard } from './ferry-schedule.js'
import {
  loadState,
  pushConfigured,
  saveState,
  sendPush,
  setUpPush,
  type PushMessage,
} from './push.js'

/**
 * Watches every alert source the cards show and pushes the ones it hasn't seen before. Reads each
 * source through the same cached functions the cards use, so with the dashboard open this costs no
 * extra upstream calls; with it closed, a run every 10 minutes stays well inside the 511 quota.
 */

interface Alert {
  /** Source + fingerprint of the alert's text; the identity "new" is judged by. */
  id: string
  title: string
  body: string
}

const INTERVAL_MS = 10 * 60 * 1000
/** Let the server's caches warm before the first run. */
const FIRST_RUN_DELAY_MS = 60 * 1000
/** An alert that vanishes and returns within this window isn't announced twice. */
const FORGET_AFTER_MS = 14 * 24 * 60 * 60 * 1000
/** More new alerts than this in one run are summarized rather than sent one by one. */
const MAX_INDIVIDUAL = 4
const BODY_MAX = 180

function fingerprint(s: string): string {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}

const clip = (s: string) =>
  s.length > BODY_MAX ? `${s.slice(0, BODY_MAX - 1).replace(/\s+\S*$/, '')}…` : s

/** The dashboard card each source's alerts appear on; a notification tap opens it. */
const CARD_FOR_SOURCE: Record<string, string> = {
  bart: 'bart',
  'bart-station': 'bart',
  ferry: 'ferry',
  actransit: 'transit',
  'bay-bridge': 'traffic',
  tubes: 'traffic',
  caltrans: 'traffic',
  'spare-the-air': 'weather',
}

/** `/#card-bart` for an alert whose id starts with "bart-station:", say. */
function cardUrl(a: Alert): string {
  const card = CARD_FOR_SOURCE[a.id.slice(0, a.id.indexOf(':'))]
  return card ? `/#card-${card}` : '/'
}

const alert = (source: string, title: string, text: string): Alert => ({
  id: `${source}:${fingerprint(text.replace(/\s+/g, ' ').trim().toLowerCase())}`,
  title,
  body: clip(text.replace(/\s+/g, ' ').trim()),
})

/**
 * Each source returns its current alerts, or null when it couldn't be read (logged). Alerts missing
 * from one run aren't forgotten — the seen record keeps them for two weeks — so a source blipping
 * out and back never re-announces what it had.
 */
const SOURCES: Record<string, () => Promise<Alert[] | null>> = {
  bart: async () => {
    if (!relevant().bart) return []
    const advisories = await getBartAdvisories()
    return advisories?.map((a) => alert('bart', '🚇 BART advisory', a)) ?? null
  },
  bartStation: async () => {
    if (!relevant().bart) return []
    const title = `🚇 ${bartStationName()} station`
    const notices = await getBartStationNotices()
    return notices.map((n) => alert('bart-station', title, n.title))
  },
  ferry: async () => {
    if (!relevant().ferry) return []
    const { alerts, operator } = await getFerryBoard()
    return alerts.map((a) => alert('ferry', `⛴️ ${operator}`, a.header))
  },
  actransit: async () => {
    if (!apiKey('API_511_TOKEN')) return []
    const lines = await busProfiles()
    const results = await Promise.all(lines.map((p) => fetchActransitAlerts(p)))
    if (results.some((r) => r === null)) return null
    /** One alert often covers both lines; the id ignores the line, so it's sent once. */
    return results.flatMap((alerts, i) =>
      (alerts ?? []).map((a) =>
        alert('actransit', `🚌 AC Transit ${lines[i].routeDisplay}`, a.header)
      )
    )
  },
  traffic: async () => {
    /**
     * Used even when incomplete: 511's work-zone feed fails often, and skipping the source then
     * would hold back bridge alerts the other feed did return. Seen alerts are remembered for
     * weeks either way, so a partial read never re-announces anything.
     */
    const { bridges, websterPoseyClosures } = await getWatchedIncidents()
    return [
      /** One event can be on two bridges; the id ignores which, so it's sent once. */
      ...bridges.flatMap((b) => b.delays.map((d) => alert('bay-bridge', `🚗 ${b.name}`, d))),
      ...websterPoseyClosures.map((c) => alert('tubes', '🚗 Webster/Posey tubes', c)),
    ]
  },
  caltrans: async () => {
    if (!currentRoadWatch().tubes) return []
    const advisories = await fetchCaltransTunnelAdvisories()
    return advisories.map((a) => alert('caltrans', '🚗 Caltrans · Webster Tube', a.title))
  },
  spareTheAir: async () => {
    const days = await getSpareTheAirAlerts()
    /** The day is part of the text, so each alert day is announced once. */
    return (
      days?.map((d) => alert('spare-the-air', '🌫️ Spare the Air', `${d.label}: ${d.status}`)) ??
      null
    )
  },
}

async function collect(): Promise<{ alerts: Alert[]; failed: string[] }> {
  const names = Object.keys(SOURCES)
  const results = await Promise.allSettled(names.map((n) => SOURCES[n]()))
  const alerts: Alert[] = []
  const failed: string[] = []
  results.forEach((r, i) => {
    if (r.status === 'fulfilled' && r.value) alerts.push(...r.value)
    else failed.push(names[i])
  })
  return { alerts, failed }
}

let running = false

/**
 * One pass: record what's current, push what's new. The first pass after push is turned on (or
 * after everyone unsubscribed) only records, so existing alerts aren't sent as a burst; so does a
 * `quiet` one, for after a change of settings.
 */
export async function checkAlerts({ quiet = false } = {}): Promise<{
  new: number
  seeded: boolean
}> {
  if (running || !pushConfigured()) return { new: 0, seeded: false }
  running = true
  try {
    const state = await loadState()
    if (state.subscriptions.length === 0) return { new: 0, seeded: false }
    const { alerts, failed } = await collect()
    if (failed.length) console.log('[alerts] sources unavailable this run:', failed.join(', '))

    const now = Date.now()
    const unique = [...new Map(alerts.map((a) => [a.id, a])).values()]
    const fresh = state.seeded && !quiet ? unique.filter((a) => !(a.id in state.seen)) : []
    for (const a of unique) state.seen[a.id] = now
    for (const [id, at] of Object.entries(state.seen)) {
      if (now - at > FORGET_AFTER_MS) delete state.seen[id]
    }
    const wasSeeded = state.seeded
    state.seeded = true
    await saveState(state)

    if (fresh.length > 0) {
      const messages: PushMessage[] =
        fresh.length <= MAX_INDIVIDUAL
          ? fresh.map((a) => ({ title: a.title, body: a.body, tag: a.id, url: cardUrl(a) }))
          : [
              ...fresh.slice(0, MAX_INDIVIDUAL - 1).map((a) => ({
                title: a.title,
                body: a.body,
                tag: a.id,
                url: cardUrl(a),
              })),
              {
                title: '⚠️ More new alerts',
                body: `${fresh.length - (MAX_INDIVIDUAL - 1)} more — open the dashboard for details.`,
                tag: 'summary',
                url: '/',
              },
            ]
      for (const m of messages) await sendPush(m)
      console.log(`[alerts] pushed ${fresh.length} new alert(s)`)
    }
    return { new: fresh.length, seeded: !wasSeeded }
  } catch (err) {
    console.log('[alerts] check failed:', err instanceof Error ? err.message : err)
    return { new: 0, seeded: false }
  } finally {
    running = false
  }
}

/** For the dry run: what would be considered current right now, without touching state. */
export const collectAlerts = collect

let timer: NodeJS.Timeout | null = null
let firstRun: NodeJS.Timeout | null = null

export async function startAlertWatcher(): Promise<void> {
  await setUpPush()
  if (!pushConfigured() || timer) return
  firstRun = setTimeout(() => void checkAlerts(), FIRST_RUN_DELAY_MS)
  timer = setInterval(() => void checkAlerts(), INTERVAL_MS)
  /** Never the thing keeping the process alive at shutdown. */
  firstRun.unref()
  timer.unref()
  console.log('[alerts] watcher started (every 10 min)')
}

export function stopAlertWatcher(): void {
  if (firstRun) clearTimeout(firstRun)
  if (timer) clearInterval(timer)
  firstRun = timer = null
}
