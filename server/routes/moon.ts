import { Router } from 'express'
import { Moon } from 'lunarphase-js'

const router = Router()

router.get('/', async (_req, res) => {
  try {
    const date = new Date()
    const phase = Moon.lunarPhase(date)
    const emoji = Moon.lunarPhaseEmoji(date)
    const agePercent = Moon.lunarAgePercent(date)
    const illumination = Math.round(((1 - Math.cos(2 * Math.PI * agePercent)) / 2) * 100)

    res.json({
      phase,
      illumination,
      emoji,
    })
  } catch (err) {
    console.error('Moon error:', err)
    res.status(500).json({ error: 'Failed to calculate moon phase' })
  }
})

export default router
