import { Router } from 'express'
import { checkAlerts } from '../services/alert-watcher.js'
import {
  addSubscription,
  isValidSubscription,
  loadState,
  noteDashboardAddress,
  pushConfigured,
  removeSubscription,
  sendPush,
  vapidPublicKey,
} from '../services/push.js'

const router = Router()

/** The public half of the VAPID key pair, which the browser needs to subscribe. */
router.get('/key', (_req, res) => {
  if (!pushConfigured()) {
    res.status(503).json({ error: 'Push notifications are not set up on the server' })
    return
  }
  res.json({ publicKey: vapidPublicKey() })
})

router.post('/subscribe', async (req, res) => {
  const sub: unknown = req.body?.subscription
  if (!pushConfigured()) {
    res.status(503).json({ error: 'Push notifications are not set up on the server' })
    return
  }
  if (!isValidSubscription(sub)) {
    res.status(400).json({ error: 'Not a valid push subscription' })
    return
  }
  await noteDashboardAddress(req.get('origin'))
  await addSubscription(sub)
  /** Record what's current now, so the next new alert is the first one sent. */
  void checkAlerts()
  res.status(201).json({ ok: true })
})

router.post('/unsubscribe', async (req, res) => {
  const endpoint: unknown = req.body?.endpoint
  if (typeof endpoint !== 'string') {
    res.status(400).json({ error: 'Missing endpoint' })
    return
  }
  await removeSubscription(endpoint)
  res.json({ ok: true })
})

/** Whether this device's subscription is still on file (it can be dropped server-side). */
router.post('/status', async (req, res) => {
  const endpoint: unknown = req.body?.endpoint
  const state = await loadState()
  res.json({ subscribed: state.subscriptions.some((s) => s.endpoint === endpoint) })
})

/** A sample notification to the requesting device only. */
router.post('/test', async (req, res) => {
  const endpoint: unknown = req.body?.endpoint
  if (typeof endpoint !== 'string') {
    res.status(400).json({ error: 'Missing endpoint' })
    return
  }
  const sent = await sendPush(
    {
      title: '🔔 Bay Area Transit Dashboard',
      body: 'Notifications are working. New alerts from the cards will appear like this.',
      tag: 'test',
      url: '/',
    },
    (s) => s.endpoint === endpoint
  )
  if (sent === 0) {
    res.status(404).json({ error: 'This device isn’t subscribed — turn notifications on again' })
    return
  }
  res.json({ ok: true })
})

export default router
