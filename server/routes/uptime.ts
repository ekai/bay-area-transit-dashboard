import { Router } from 'express'
import { getUptimeStats } from '../services/uptime.js'

const router = Router()

router.get('/', (_req, res) => {
  try {
    const stats = getUptimeStats()
    res.json(stats)
  } catch (err) {
    console.error('Uptime error:', err)
    res.status(500).json({
      up: false,
      uptime24h: 0,
      lastCheck: new Date().toISOString(),
      lastOutage: null,
      error: 'Failed to get uptime stats',
    })
  }
})

export default router
