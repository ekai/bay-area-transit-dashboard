import { Router } from 'express'
import { apiKey } from '../lib/keys.js'
import {
  describe511Error,
  firstFew,
  fitStops,
  getDepartures,
  getLines,
  getNextDepartures,
  householdStops,
  isAgency,
  parseRef,
  quotaLow,
  searchStops,
  startingStops,
  type Agency,
  type StopRef,
} from '../services/transit511.js'
import { getTransitAlerts } from '../services/transit-alerts.js'

/** The Buses & Light Rail and Caltrain cards: stop search and departures (see transit511.ts). */
const router = Router()

router.use((_req, res, next) => {
  if (apiKey('API_511_TOKEN')) return next()
  res.status(503).json({ error: 'This needs a 511 key', needsKey: 'API_511_TOKEN' })
})

/** "N", "14R", "NBUS"; and a GTFS trip id, "12135825_M21". */
const LINE_RE = /^[\w -]{1,30}$/
const TRIP_RE = /^[\w:.-]{1,60}$/

/** "SF,SC" → both, or null if there's one it doesn't know. */
function parseAgencies(v: unknown): Agency[] | null {
  const list = typeof v === 'string' ? [...new Set(v.split(','))] : []
  return list.length > 0 && list.every(isAgency) ? list : null
}

/** GET /api/transit/stops?agencies=SF,SC&q=embarcadero — for the card's stop picker. */
router.get('/stops', async (req, res) => {
  const agencies = parseAgencies(req.query.agencies)
  const { q } = req.query
  if (!agencies) {
    res.status(400).json({ error: 'Unknown agency' })
    return
  }
  if (typeof q !== 'string' || q.trim().length < 2) {
    res.json({ stops: [] })
    return
  }
  const found = await searchStops(agencies, q.slice(0, 60))
  res.status(found.error && found.stops.length === 0 ? 502 : 200).json(found)
})

/** GET /api/transit/nearest?agencies=CT — where a card starts until its stops are picked. */
router.get('/nearest', async (req, res) => {
  const agencies = parseAgencies(req.query.agencies)
  if (!agencies) {
    res.status(400).json({ error: 'Unknown agency' })
    return
  }
  res.json({ stops: await startingStops(agencies) })
})

/** GET /api/transit/household — the household's AC Transit stops, for a card that lacks them. */
router.get('/household', async (_req, res) => {
  try {
    res.json({ stops: await householdStops() })
  } catch (err) {
    console.log('[transit] household failed:', err instanceof Error ? err.message : err)
    res.status(502).json({ error: 'Couldn’t load the AC Transit stops from 511' })
  }
})

/** "SF:16992,GG:44002" → both, or null if there's one it doesn't know. */
function parseStops(v: unknown): StopRef[] | null {
  const refs = typeof v === 'string' ? [...new Set(v.split(','))] : []
  return refs.length > 0 && refs.every((r): r is StopRef => parseRef(r) !== null) ? refs : null
}

/** GET /api/transit/lines?stops=SF:16992,SF:17217 — to choose from, for a stop on the card. */
router.get('/lines', async (req, res) => {
  const refs = parseStops(req.query.stops)
  if (!refs || fitStops(refs).length < refs.length) {
    res.status(400).json({ error: 'Unknown stop' })
    return
  }
  try {
    res.json({ lines: await getLines(refs) })
  } catch (err) {
    console.log('[transit] lines failed:', err instanceof Error ? err.message : err)
    res.status(502).json({ error: 'Couldn’t load the timetable from 511' })
  }
})

/**
 * GET /api/transit/departures?stops=SF:16992,GG:44002&everyLine=GG:44002 — the next few at each
 * stop, and at those in `everyLine` the next few of each line too, for the card to choose from.
 */
router.get('/departures', async (req, res) => {
  const refs = parseStops(req.query.stops)
  if (!refs) {
    res.status(400).json({ error: 'Unknown stop' })
    return
  }
  const everyLine = new Set(parseStops(req.query.everyLine))
  if (fitStops(refs).length < refs.length) {
    res.status(400).json({ error: 'That’s more stops than one card can show' })
    return
  }
  const results = await Promise.all(
    refs.map(async (ref) => {
      const all = await getDepartures(ref)
      return everyLine.has(ref) ? all : firstFew(all)
    })
  )
  res.json({ stops: results, quotaLow: quotaLow() })
})

/** GET /api/transit/alerts?stops=SF:16992,GG:44002 — service alerts, and which stops they're for. */
router.get('/alerts', async (req, res) => {
  const refs = parseStops(req.query.stops)
  if (!refs || fitStops(refs).length < refs.length) {
    res.status(400).json({ error: 'Unknown stop' })
    return
  }
  res.json({ alerts: await getTransitAlerts(refs) })
})

/**
 * GET /api/transit/next?stop=SF:17217&line=N&at=<epoch ms>&trip=12135825_M21 — the three
 * departures after the one tapped on the card (same line, or any train on Caltrain).
 */
router.get('/next', async (req, res) => {
  const { line, trip } = req.query
  const stop = typeof req.query.stop === 'string' ? parseRef(req.query.stop) : null
  const at = Number(req.query.at)
  if (!stop || typeof line !== 'string' || !LINE_RE.test(line) || !Number.isFinite(at)) {
    res.status(400).json({ error: 'Bad departure' })
    return
  }
  const tripId = typeof trip === 'string' && TRIP_RE.test(trip) ? trip : undefined
  try {
    res.json({ departures: await getNextDepartures(stop, line, { at, trip: tripId }) })
  } catch (err) {
    console.log('[transit] next failed:', err instanceof Error ? err.message : err)
    res.status(502).json({ error: describe511Error(err) })
  }
})

export default router
