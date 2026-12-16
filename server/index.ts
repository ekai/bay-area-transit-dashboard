import 'dotenv/config'
import './bootstrap-error-handlers.js'
import express from 'express'
import cors from 'cors'

import { createOriginChecker } from './lib/cors.js'
import { startOrphanSweeper, stopOrphanSweeper } from './lib/orphans.js'

import weatherRouter from './routes/weather.js'
import tidesRouter from './routes/tides.js'
import sunRouter from './routes/sun.js'
import moonRouter from './routes/moon.js'
import ferryRouter from './routes/ferry.js'
import bartRouter from './routes/bart.js'
import actransitRouter from './routes/actransit.js'
import trafficRouter from './routes/traffic.js'
import uptimeRouter from './routes/uptime.js'
import pushRouter from './routes/push.js'
import widgetRouter from './routes/widget.js'
import transitRouter from './routes/transit.js'
import settingsRouter from './routes/settings.js'
import { stopUptimeMonitor } from './services/uptime.js'
import { googleUsage } from './lib/google-budget.js'
import { startAlertWatcher, stopAlertWatcher } from './services/alert-watcher.js'

const app = express()
const PORT = process.env.PORT || 3001

const isAllowedOrigin = createOriginChecker(process.env.ALLOWED_ORIGINS)
/** Denied origins get a response with no CORS headers rather than an error status. */
app.use(cors({ origin: (origin, cb) => cb(null, isAllowedOrigin(origin ?? undefined)) }))
app.use(express.json())

app.use('/api/weather', weatherRouter)
app.use('/api/tides', tidesRouter)
app.use('/api/sun', sunRouter)
app.use('/api/moon', moonRouter)
app.use('/api/ferry', ferryRouter)
app.use('/api/bart', bartRouter)
app.use('/api/actransit', actransitRouter)
app.use('/api/traffic', trafficRouter)
app.use('/api/uptime', uptimeRouter)
app.use('/api/push', pushRouter)
app.use('/api/widget', widgetRouter)
app.use('/api/transit', transitRouter)
app.use('/api/settings', settingsRouter)

app.get('/api/health', async (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString(), google: await googleUsage() })
})

const server = app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`)
  void startAlertWatcher()
  startOrphanSweeper()
})
server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(
      `Port ${PORT} is already in use. Stop the other process (e.g. old npm run dev) or set PORT in .env.`
    )
    process.exit(1)
    return
  }
  console.error('[server] HTTP server error:', err)
})

/**
 * Without this, SIGTERM kills the process mid-request and the uptime interval keeps the event loop
 * alive, so supervisors fall back to SIGKILL. Stop accepting connections, let in-flight requests
 * finish, then exit — with a deadline so a stuck upstream cannot block shutdown forever.
 */
const SHUTDOWN_GRACE_MS = 10_000
let shuttingDown = false

function shutdown(signal: string): void {
  if (shuttingDown) return
  shuttingDown = true
  console.log(`[server] ${signal} received, shutting down`)

  const forceExit = setTimeout(() => {
    console.error('[server] shutdown timed out, exiting anyway')
    process.exit(1)
  }, SHUTDOWN_GRACE_MS)
  /** The deadline itself must not be what keeps the process alive. */
  forceExit.unref()

  stopUptimeMonitor()
  stopAlertWatcher()
  stopOrphanSweeper()
  server.close((err) => {
    if (err) {
      console.error('[server] error during close:', err)
      process.exit(1)
    }
    clearTimeout(forceExit)
    console.log('[server] closed cleanly')
    process.exit(0)
  })
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
