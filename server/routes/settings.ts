import { Router } from 'express'
import { checkAlerts } from '../services/alert-watcher.js'
import { parseBartTrip } from '../lib/bart-network.js'
import { parseFerryTrip } from '../lib/ferry-network.js'
import { parseRoadWatch } from '../lib/bridges.js'
import { farCards } from '../lib/relevance.js'
import {
  getSettings,
  inBayArea,
  parseBuses,
  parseCommute,
  parseHome,
  saveSettings,
  settingsSaved,
  type Settings,
} from '../lib/settings.js'

const router = Router()

const current = () => ({ saved: settingsSaved(), ...getSettings(), farCards: farCards() })

/** GET /api/settings — home, commute and any chosen stations, stops and bridges; `saved` is false until the first-run question is answered; `farCards` are the cards with nothing near home. */
router.get('/', (_req, res) => {
  res.json(current())
})

/**
 * PUT /api/settings { home?, commute?, bart?, buses?, roads?, ferry? } — a part left out stays as
 * it was. `commute: null` clears it, and null for the last four goes back to following home. An empty
 * body saves the starting point, which is how "skip" is remembered. JSON PUTs need a CORS
 * preflight, so other sites' pages can't send one (see lib/cors.ts).
 */
router.put('/', async (req, res) => {
  const body = (req.body ?? {}) as Record<string, unknown>
  const change: Partial<Settings> = {}

  if (body.home !== undefined) {
    const home = parseHome(body.home)
    if (!home) return res.status(400).json({ error: 'That home location can’t be used' })
    if (!inBayArea(home)) {
      return res.status(400).json({
        error: `${home.label} is outside the Bay Area, which is all this dashboard covers`,
      })
    }
    change.home = home
  }
  if (body.commute !== undefined) {
    const commute = body.commute === null ? null : parseCommute(body.commute)
    if (commute === undefined) {
      return res.status(400).json({ error: 'That destination can’t be used' })
    }
    change.commute = commute
  }
  /** A hand-picked map view framed the old home; without it the map fits the new one. */
  if (change.home && change.commute === undefined) {
    const { commute } = getSettings()
    if (commute?.view) change.commute = { ...commute, view: undefined }
  }
  if (body.bart !== undefined) {
    change.bart = parseBartTrip(body.bart)
    if (body.bart !== null && !change.bart) {
      return res.status(400).json({ error: 'No single train runs between those stations' })
    }
  }
  if (body.buses !== undefined) {
    change.buses = parseBuses(body.buses)
    if (body.buses !== null && !change.buses) {
      return res.status(400).json({ error: 'Those stops can’t be used' })
    }
  }
  if (body.roads !== undefined) {
    change.roads = parseRoadWatch(body.roads)
    if (body.roads !== null && !change.roads) {
      return res.status(400).json({ error: 'Those bridges can’t be used' })
    }
  }
  if (body.ferry !== undefined) {
    change.ferry = parseFerryTrip(body.ferry)
    if (body.ferry !== null && !change.ferry) {
      return res.status(400).json({ error: 'No single boat runs between those terminals' })
    }
  }

  try {
    await saveSettings(change)
    /** What's already going on at a newly chosen place isn't news; only what comes next is. */
    if (Object.keys(change).length > 0) void checkAlerts({ quiet: true })
    res.json(current())
  } catch (err) {
    console.error('[settings] save failed:', err)
    res.status(500).json({ error: 'Couldn’t save the settings' })
  }
})

export default router
