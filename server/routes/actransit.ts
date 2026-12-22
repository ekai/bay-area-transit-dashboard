import { Router } from 'express'
import { describeFetchError } from '../lib/http.js'
import { apiKey } from '../lib/keys.js'
import { linesAtStop } from '../services/actransit/profiles.js'
import { getTripSchedule } from '../services/actransit/trip.js'

/** What AC Transit has beyond the other operators on the Buses & Light Rail card. */
const router = Router()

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
 * GET /api/actransit/lines?stops=58222,50123 — the lines at each stop, for the household's picker.
 * Empty for a stop when they can't be told, which leaves "all lines" to choose.
 */
router.get('/lines', async (req, res) => {
  const ids = typeof req.query.stops === 'string' ? req.query.stops.split(',') : []
  if (ids.length === 0 || ids.length > 12 || !ids.every((id) => /^\d{1,7}$/.test(id))) {
    return res.status(400).json({ error: 'Bad stops' })
  }
  res.json({
    stops: await Promise.all(
      ids.map(async (id) => ({
        id,
        lines: (await linesAtStop(id)).map((l) => ({
          line: l.line,
          destination: l.destinations.join(', '),
        })),
      }))
    ),
  })
})

export default router
