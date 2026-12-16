/**
 * `cors()` with no options reflects any origin, which lets any page the browser visits read this
 * dashboard's data from localhost. The dashboard is only ever loaded from this machine, the LAN
 * (Vite dev server, a preview build, or a wall tablet), or a device on the same Tailscale tailnet
 * (for remote access from a phone), so those are the only origins allowed.
 */

const LOOPBACK = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/
const PRIVATE_LAN =
  /^https?:\/\/(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(:\d+)?$/
/** mDNS names, e.g. http://my-mac.local:5173 */
const MDNS = /^https?:\/\/[a-z0-9-]+\.local(:\d+)?$/i
/** Tailscale's private CGNAT range (100.64.0.0/10), for remote access over a tailnet. */
const TAILSCALE_CGNAT =
  /^https?:\/\/100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}(:\d+)?$/
/** Tailscale MagicDNS names, e.g. http://my-mac.tail1234.ts.net:5173 */
const TAILSCALE_MAGICDNS = /^https?:\/\/[a-z0-9-]+\.[a-z0-9-]+\.ts\.net(:\d+)?$/i

export function createOriginChecker(allowedOrigins?: string): (origin?: string) => boolean {
  const allowlist = (allowedOrigins ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)

  return function isAllowedOrigin(origin?: string): boolean {
    /**
     * No Origin header means it is not a cross-origin browser request: curl, a same-origin
     * navigation, or the Vite dev proxy. Blocking these would break local tooling and buys nothing.
     */
    if (!origin) return true

    if (allowlist.length > 0) return allowlist.includes(origin)

    return (
      LOOPBACK.test(origin) ||
      PRIVATE_LAN.test(origin) ||
      MDNS.test(origin) ||
      TAILSCALE_CGNAT.test(origin) ||
      TAILSCALE_MAGICDNS.test(origin)
    )
  }
}
