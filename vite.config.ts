import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import os from 'node:os'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * This machine's bare name (e.g. "my-mac"), the form most people type on the LAN. Read at
 * startup so renaming the Mac doesn't silently re-block it; lowercased because browsers send the
 * Host header lowercased and Vite compares exactly.
 */
const MACHINE_NAME = os.hostname().split('.')[0].toLowerCase()

/**
 * The phone widgets are scripts that run in another app, so they need the dashboard's full address.
 * It's filled in as they're served, from the address they were asked for at: whatever reached the
 * dashboard once will reach it again.
 */
function widgetAddress(): Plugin {
  const serve = async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const name = /^\/scriptable\/(\w+\.js)(?:\?|$)/.exec(req.url ?? '')?.[1]
    const host = req.headers.host ?? ''
    /** It ends up inside a quoted string, so nothing that isn't a plain host. */
    if (!name || !/^[\w.-]+(:\d+)?$/.test(host)) return next()
    try {
      const code = await readFile(new URL(`./public/scriptable/${name}`, import.meta.url), 'utf8')
      /** Set by whatever adds HTTPS in front (`tailscale serve`); Vite itself is plain HTTP. */
      const scheme = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'
      res.setHeader('Content-Type', 'text/javascript; charset=utf-8')
      res.setHeader('Cache-Control', 'no-store')
      res.end(code.replace('__DASHBOARD__', `${scheme}://${host}`))
    } catch {
      next()
    }
  }
  return {
    name: 'widget-address',
    configureServer: (server) => void server.middlewares.use(serve),
    configurePreviewServer: (server) => void server.middlewares.use(serve),
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), widgetAddress()],
  server: {
    /** Listen on all interfaces, not just localhost, so the LAN and a Tailscale tailnet can reach it. */
    host: true,
    /**
     * Vite rejects requests addressed by any hostname not listed here (DNS-rebinding protection) with
     * a 403 "Blocked request" page; IP addresses and localhost always pass. Every entry is a name
     * an outside site can't point at this machine: a bare single-label name resolves only on the
     * local network, .local only via mDNS, .ts.net only via Tailscale's DNS, and the rest are the
     * suffixes home routers assign, none of which are delegated on the public internet.
     */
    allowedHosts: [
      MACHINE_NAME,
      ...(loadEnv(mode, process.cwd(), 'ALLOWED_HOSTS').ALLOWED_HOSTS ?? '')
        .split(',')
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean),
      '.local',
      '.ts.net',
      '.lan',
      '.home',
      '.home.arpa',
      '.internal',
    ],
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
        /** Default can be short; some upstream APIs (GTFS, Caltrans scraping) need headroom. */
        timeout: 120_000,
        proxyTimeout: 120_000,
      },
    },
  },
}))
