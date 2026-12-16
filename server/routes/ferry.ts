import { Router } from 'express'
import { apiKey } from '../lib/keys.js'
import { getFerryBoard, getFerryDay, getFerryTerminals } from '../services/ferry-schedule.js'

const router = Router()

router.get('/', async (_req, res) => {
  try {
    res.json(await getFerryBoard())
  } catch (err) {
    console.error('Ferry error:', err)
    res.status(500).json({ error: 'Failed to fetch ferry schedule' })
  }
})

/** GET /api/ferry/terminals — for the card's picker; `direct` are those one boat reaches. */
router.get('/terminals', async (_req, res) => {
  try {
    const places = await getFerryTerminals()
    if (places.length > 0) return res.json({ places })
    res.status(502).json({
      error: apiKey('API_511_TOKEN')
        ? 'Couldn’t load the ferry schedules from 511'
        : 'The list of terminals needs a 511 key',
    })
  } catch (err) {
    console.error('Ferry terminals error:', err)
    res.status(500).json({ error: 'Couldn’t load the ferry schedules' })
  }
})

/**
 * GET /api/ferry/day?date=2026-11-02&way=out — that day's every sailing between the card's
 * terminals, for its popup. `way=back` for the other direction.
 */
router.get('/day', async (req, res) => {
  const { date, way } = req.query
  if (
    typeof date !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    Number.isNaN(Date.parse(date)) ||
    (way !== 'out' && way !== 'back')
  ) {
    return res.status(400).json({ error: 'Bad date or direction' })
  }
  try {
    res.json(await getFerryDay(date, way))
  } catch (err) {
    console.error('Ferry day error:', err)
    res.status(500).json({ error: 'Failed to load the schedule' })
  }
})

export default router
