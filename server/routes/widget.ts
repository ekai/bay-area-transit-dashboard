import { Router } from 'express'
import { getBart } from './bart.js'
import { apiKey, noneWithoutKey } from '../lib/keys.js'
import { relevant } from '../lib/relevance.js'
import { getSettings } from '../lib/settings.js'
import { getCommuteDrivingTimes } from './traffic.js'
import { buildActransitPayloadSafe } from '../services/actransit/payload.js'
import { busProfiles } from '../services/actransit/profiles.js'
import { collectAlerts } from '../services/alert-watcher.js'
import { getFerryBoard } from '../services/ferry-schedule.js'
import { pacificWallTime } from '../lib/pacific.js'

/**
 * GET /api/widget — one compact snapshot for the iPhone Scriptable widget (scriptable/Commute.js).
 * Departures are absolute epoch-ms times, not "in N min": iOS redraws a widget only every few
 * minutes, and clock times stay true in between. Every part comes from the cards' own caches, and
 * a part that fails is null rather than failing the whole snapshot. A part this household has no
 * use for (no ferry or bus near home, no commute, no key) is left out, and the widget drops its row.
 */

const router = Router()

async function bart(now: number) {
  if (!relevant().bart) return undefined
  const { status, body } = await getBart()
  if (status !== 200) return null
  const b = body as {
    from?: { name: string }
    fetchedAt?: number
    nextTrains: {
      minutes: string
      delay?: number
      hexcolor?: string | null
      destination?: string | null
    }[]
  }
  const base = b.fetchedAt ?? now
  return {
    from: b.from?.name,
    departures: b.nextTrains
      .map((t) => ({
        at: base + (t.minutes === 'Leaving' ? 0 : parseInt(t.minutes, 10)) * 60_000,
        color: t.hexcolor ?? null,
        destination: t.destination ?? null,
        late: t.delay ?? 0,
      }))
      .filter((t) => Number.isFinite(t.at) && t.at >= now - 60_000)
      .slice(0, 3),
  }
}

async function ferry(now: number) {
  if (!relevant().ferry || !apiKey('API_511_TOKEN')) return undefined
  const { out } = await getFerryBoard()
  if (!out) return null
  const { on, today, departures } = out
  return {
    from: on.from,
    /** True for any later day; `day` says which. */
    tomorrow: on !== today,
    day: on.label === 'Tomorrow' ? 'tmrw' : on.day,
    departures: departures
      .map((time) => ({ at: pacificWallTime(on.date, time) }))
      .filter((d) => d.at >= now - 60_000)
      .slice(0, 2),
  }
}

async function buses(now: number) {
  if (!apiKey('API_511_TOKEN') && !apiKey('ACTRANSIT_API_TOKEN')) return undefined
  const profiles = await busProfiles().catch(noneWithoutKey)
  if (profiles.length === 0) return undefined
  const panels = await Promise.all(profiles.map(buildActransitPayloadSafe))
  return (
    panels
      .flatMap(({ line, departures = [] }) => {
        /** A panel of every line at a stop becomes one entry per line, soonest first. */
        const routes = line ? [line] : [...new Set(departures.map((d) => d.line ?? ''))]
        return routes.map((route) => ({
          route,
          departures: departures
            .filter((d) => line || (d.line ?? '') === route)
            .map((d) => ({ at: now + Number(d.minutes) * 60_000 }))
            .filter((d) => Number.isFinite(d.at))
            .slice(0, 2),
        }))
      })
      /** The widget's row has room for two. */
      .slice(0, 2)
  )
}

async function drive() {
  if (!getSettings().commute) return undefined
  const t = await getCommuteDrivingTimes()
  if (!t) return null
  /** "180 Main St, SF" → "Main St": the widget has room for little more. */
  const to = t.to.split(',')[0].replace(/^\d+\S*\s+/, '')
  return { to, minutes: t.drivingTime, back: t.reverseDrivingTime }
}

async function alerts() {
  const { alerts: all } = await collectAlerts()
  const unique = [...new Map(all.map((a) => [a.id, a])).values()]
  return {
    count: unique.length,
    top: unique.slice(0, 2).map((a) => ({ title: a.title, body: a.body })),
  }
}

router.get('/', async (_req, res) => {
  const now = Date.now()
  const parts = await Promise.allSettled([bart(now), ferry(now), buses(now), drive(), alerts()])
  const value = <T>(r: PromiseSettledResult<T>): T | null =>
    r.status === 'fulfilled' ? r.value : null
  parts.forEach((r, i) => {
    if (r.status === 'rejected') console.log(`[widget] part ${i} failed:`, r.reason)
  })
  res.json({
    generatedAt: now,
    bart: value(parts[0]),
    ferry: value(parts[1]),
    buses: value(parts[2]),
    drive: value(parts[3]),
    alerts: value(parts[4]),
  })
})

export default router
