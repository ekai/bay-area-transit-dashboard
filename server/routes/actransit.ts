import { Router } from 'express'
import { describeFetchError } from '../lib/http.js'
import { apiKey, MissingKey } from '../lib/keys.js'
import { cached511Debug, debugTokenMatches } from '../services/actransit/debug.js'
import { buildActransitPayloadSafe } from '../services/actransit/payload.js'
import { busProfiles } from '../services/actransit/profiles.js'
import { linesAtStop } from '../services/actransit/stop-lines.js'
import { getTripSchedule } from '../services/actransit/trip.js'

const router = Router()

/**
 * GET /api/actransit/511-debug?panel=0
 * Each call spends 511 quota on several StopMonitoring requests, so it is disabled unless
 * DEBUG_ROUTES_TOKEN is set and supplied. Responds 404 either way, so probing cannot tell whether
 * diagnostics are enabled. No API keys appear in the response.
 */
router.get('/511-debug', async (req, res) => {
  const expected = process.env.DEBUG_ROUTES_TOKEN?.trim()
  const provided =
    (typeof req.query.token === 'string' ? req.query.token : req.header('x-debug-token')) ?? ''
  if (!expected || !provided || !debugTokenMatches(provided, expected)) {
    return res.status(404).json({ error: 'Not found' })
  }

  const panel = Number(req.query.panel ?? 0)
  if (!Number.isInteger(panel) || panel < 0 || panel > 9) {
    return res.status(400).json({ error: 'Bad panel' })
  }
  try {
    const { status, body } = await cached511Debug(panel)
    res.status(status).json(body)
  } catch (err) {
    console.error('[actransit] 511-debug failed:', describeFetchError(err))
    res.status(500).json({ ok: false, error: 'Diagnostic failed' })
  }
})

/**
 * GET /api/actransit/trip?route=51A&tripId=123 (actransit.org departures) or &tripNumber=456 (511
 * departures) — one bus run's full stop list, with live estimates for stops still ahead.
 */
router.get('/trip', async (req, res) => {
  const token = apiKey('ACTRANSIT_API_TOKEN')
  if (!token) {
    return res
      .status(503)
      .json({ error: 'Full schedules need an AC Transit key', needsKey: 'ACTRANSIT_API_TOKEN' })
  }
  const q = (k: string) => (typeof req.query[k] === 'string' ? (req.query[k] as string) : '')
  /** These go into the upstream URL path, so accept only the shapes AC Transit actually uses. */
  const route = q('route')
  const tripId = q('tripId')
  const tripNumber = q('tripNumber')
  if (!/^[A-Za-z0-9]{1,6}$/.test(route) || !/^\d{1,12}$/.test(tripId || tripNumber)) {
    return res.status(400).json({ error: 'Invalid trip' })
  }
  try {
    const schedule = await getTripSchedule(token, {
      route,
      ...(tripId ? { tripId: Number(tripId) } : { tripNumber }),
    })
    if (!schedule) return res.status(404).json({ error: 'This run isn’t in today’s timetable' })
    res.json(schedule)
  } catch (err) {
    console.error('[actransit] trip schedule failed:', describeFetchError(err))
    res.status(502).json({ error: 'Couldn’t load the schedule from AC Transit' })
  }
})

/**
 * GET /api/actransit/lines?stops=58222,50123 — the lines at each stop, for the card's picker. Empty
 * for a stop when they can't be told, which leaves "all lines" to choose.
 */
router.get('/lines', async (req, res) => {
  const ids = typeof req.query.stops === 'string' ? req.query.stops.split(',') : []
  if (ids.length === 0 || ids.length > 12 || !ids.every((id) => /^\d{1,7}$/.test(id))) {
    return res.status(400).json({ error: 'Bad stops' })
  }
  res.json({
    stops: await Promise.all(ids.map(async (id) => ({ id, lines: await linesAtStop(id) }))),
  })
})

router.get('/', async (_req, res) => {
  try {
    /** Stops come from 511, so it's the key to start with; AC Transit's own adds better times. */
    if (!apiKey('API_511_TOKEN') && !apiKey('ACTRANSIT_API_TOKEN')) {
      return res.json({ panels: [], needsKey: 'API_511_TOKEN' })
    }
    const profiles = await busProfiles().catch((err: unknown) =>
      err instanceof MissingKey ? { needsKey: err.key } : { error: describeFetchError(err) }
    )
    if (!Array.isArray(profiles)) return res.json({ panels: [], ...profiles })
    res.json({ panels: await Promise.all(profiles.map(buildActransitPayloadSafe)) })
  } catch (err) {
    console.error('[actransit] route failed:', err)
    res.status(500).json({ error: 'Failed to fetch AC Transit' })
  }
})

export default router
