import { Router } from 'express'
import { createTtlCache, type CachedResponse } from '../lib/cache.js'
import {
  BART_STATIONS,
  bartStation,
  defaultBartTrip,
  directStations,
  trainReaches,
  type BartTrip,
} from '../lib/bart-network.js'
import { fetchWithTimeout } from '../lib/http.js'
import { getSettings } from '../lib/settings.js'
import { getStationNotices } from '../services/bart-station.js'

const router = Router()
const BART_KEY = 'MW9S-E7SL-26DU-VV8V'

/** Live departures, so this is only long enough to absorb refreshes and extra tabs. */
const BART_CACHE_MS = 45 * 1000
const bartCache = createTtlCache<CachedResponse>({
  ttlMs: BART_CACHE_MS,
  shouldCache: (r) => r.status === 200,
})

/** The household's trip: the chosen stations, or ones picked from home. */
function currentTrip(): BartTrip {
  const { bart, home } = getSettings()
  return bart ?? defaultBartTrip(home)
}

/** A station as the card names and links it. */
const named = (id: string) => {
  const name = bartStation(id)?.name ?? id
  return { id, name, url: `https://www.bart.gov/stations/${id.toLowerCase()}` }
}

/** GET /api/bart/stations — for the card's picker; `direct` are those one train reaches. */
router.get('/stations', (_req, res) => {
  res.json({
    places: BART_STATIONS.map(({ id, name }) => ({ id, name, direct: directStations(id) })).sort(
      (a, b) => a.name.localeCompare(b.name)
    ),
  })
})

router.get('/', async (_req, res) => {
  try {
    /** Notices keep their own, longer cache; a failure there never blocks the departures. */
    const [{ status, body }, stationNotices] = await Promise.all([
      getBart(),
      getBartStationNotices().catch(() => []),
    ])
    res.status(status).json(status === 200 ? { ...(body as object), stationNotices } : body)
  } catch (err) {
    console.error('BART error:', err)
    res.status(500).json({ error: 'Failed to fetch BART' })
  }
})

/** The card's response (departures, advisories), from its cache — for the watcher and widget. */
export function getBart(): Promise<CachedResponse> {
  const trip = currentTrip()
  return bartCache.get(`${trip.from}>${trip.to ?? ''}`, () => loadBart(trip))
}

/** The boarding station's outages and access news — for the card and the alert watcher. */
export const getBartStationNotices = () => {
  const { id, name } = named(currentTrip().from)
  return getStationNotices(id, id.toLowerCase(), name)
}

/** The boarding station's name, for the watcher's alerts. */
export const bartStationName = () => named(currentTrip().from).name

/**
 * BART's system-wide advisories, from the same cache as the card — for the alert watcher. null when
 * the fetch failed, so a blip isn't mistaken for "all advisories cleared".
 */
export async function getBartAdvisories(): Promise<string[] | null> {
  const { status, body } = await getBart()
  return status === 200 ? ((body as { advisories?: string[] }).advisories ?? []) : null
}

/**
 * BART's `delay` is in seconds (a train 2 minutes out reported 326), but it was shown as minutes —
 * "+326 min". Convert, and drop anything under a minute as noise.
 */
function delayMinutes(raw: string | undefined): number {
  const sec = raw ? parseInt(raw, 10) : 0
  return Number.isFinite(sec) && sec >= 60 ? Math.round(sec / 60) : 0
}

async function loadBart({ from, to }: BartTrip): Promise<CachedResponse> {
  const [etdRes, bsaRes] = await Promise.all([
    fetchWithTimeout(
      `https://api.bart.gov/api/etd.aspx?cmd=etd&orig=${from}&key=${BART_KEY}&json=y`
    ),
    fetchWithTimeout(`https://api.bart.gov/api/bsa.aspx?cmd=bsa&key=${BART_KEY}&json=y`),
  ])

  const etdData = (await etdRes.json()) as {
    root?: {
      station?: {
        etd?: {
          destination: string
          abbreviation: string
          estimate: {
            minutes: string
            direction: string
            delay?: string
            color?: string
            hexcolor?: string
          }[]
        }[]
      }[]
    }
  }
  const bsaData = (await bsaRes.json()) as {
    root?: { bsa?: { description?: { '#cdata-section'?: string }[] }[] }
  }

  const station = etdData.root?.station?.[0]
  const estimates =
    station?.etd?.flatMap((e) =>
      (e.estimate ?? [])
        .filter(
          (est) =>
            !to || trainReaches(from, to, { color: est.color ?? '', terminus: e.abbreviation })
        )
        .map((est) => ({
          ...est,
          destination: e.destination,
          abbreviation: e.abbreviation,
        }))
    ) ?? []
  estimates.sort((a, b) => {
    const am = a.minutes === 'Leaving' ? 0 : parseInt(a.minutes, 10)
    const bm = b.minutes === 'Leaving' ? 0 : parseInt(b.minutes, 10)
    return am - bm
  })

  const advisories =
    bsaData.root?.bsa?.map((b) => b.description?.[0]?.['#cdata-section']).filter(Boolean) ?? []

  const nowMs = Date.now()

  return {
    status: 200,
    body: {
      from: named(from),
      to: to ? named(to) : null,
      nextTrains: estimates.slice(0, 5).map((e) => {
        const mins = e.minutes === 'Leaving' ? 0 : parseInt(e.minutes, 10)
        const depTime = new Date(nowMs + mins * 60 * 1000)
        const timeStr = depTime.toLocaleTimeString('en-US', {
          hour: 'numeric',
          minute: '2-digit',
          hour12: true,
          timeZone: 'America/Los_Angeles',
        })
        return {
          minutes: e.minutes,
          departureTime: mins === 0 ? 'Now' : timeStr,
          direction: e.direction,
          delay: delayMinutes(e.delay),
          color: e.color ?? null,
          hexcolor: e.hexcolor ?? null,
          destination: e.destination ?? null,
        }
      }),
      advisories,
      /** What `minutes` is relative to; the response is cached, so it can be up to 45 s old. */
      fetchedAt: nowMs,
    },
  }
}

export default router
