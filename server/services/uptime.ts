import { fetchWithTimeout } from '../lib/http.js'

const CHECK_INTERVAL_MS = 60 * 1000
const WINDOW_MS = 24 * 60 * 60 * 1000
const CHECK_TIMEOUT_MS = 5_000

const CHECK_URLS = ['https://www.google.com/generate_204', 'https://cloudflare.com/cdn-cgi/trace']

interface CheckResult {
  timestamp: number
  up: boolean
}

const history: CheckResult[] = []
let lastOutage: string | null = null

async function checkConnectivity(): Promise<boolean> {
  for (const url of CHECK_URLS) {
    try {
      const resp = await fetchWithTimeout(url, {}, CHECK_TIMEOUT_MS)
      if (resp.ok || resp.status === 204) return true
    } catch {
      continue
    }
  }
  return false
}

function pruneHistory(): void {
  const cutoff = Date.now() - WINDOW_MS
  while (history.length > 0 && history[0].timestamp < cutoff) {
    history.shift()
  }
}

function runCheck(): void {
  checkConnectivity()
    .then((up) => {
      const now = Date.now()
      const wasUp = history.length > 0 ? history[history.length - 1].up : true
      if (wasUp && !up) {
        lastOutage = new Date(now).toISOString()
      }
      history.push({ timestamp: now, up })
      pruneHistory()
    })
    .catch((err) => {
      console.error('[uptime] check failed:', err)
    })
}

export function getUptimeStats(): {
  up: boolean
  uptime24h: number
  lastCheck: string
  lastOutage: string | null
} {
  pruneHistory()
  const up = history.length > 0 ? history[history.length - 1].up : false
  const lastCheck =
    history.length > 0
      ? new Date(history[history.length - 1].timestamp).toISOString()
      : new Date().toISOString()
  const total = history.length
  const successes = history.filter((r) => r.up).length
  const uptime24h = total > 0 ? Math.round((successes / total) * 1000) / 10 : 100
  return { up, uptime24h, lastCheck, lastOutage }
}

runCheck()
const checkTimer = setInterval(runCheck, CHECK_INTERVAL_MS)

/** Without this the interval keeps the event loop alive and the process never exits on SIGTERM. */
export function stopUptimeMonitor(): void {
  clearInterval(checkTimer)
}
