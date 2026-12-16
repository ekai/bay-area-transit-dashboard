import fetch, { type RequestInit, type Response } from 'node-fetch'
import { createTtlCache } from './cache.js'

/** Upstreams occasionally accept a connection and then never respond; without this a request hangs forever. */
export const DEFAULT_TIMEOUT_MS = 10_000

export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } catch (err) {
    throw redactError(err)
  } finally {
    clearTimeout(timer)
  }
}

const SECRET_PARAM_RE = /([?&](?:api_key|key|token|appid)=)[^&\s'"]+/gi

export function redactSecrets(s: string): string {
  return s.replace(SECRET_PARAM_RE, '$1REDACTED')
}

/**
 * node-fetch puts the full request URL — API keys included — in its error messages, and callers
 * log those errors (message and stack) straight to the launchd log file. Rebuild the error from a
 * redacted message rather than editing it in place, since the original stack embeds the message.
 */
function redactError(err: unknown): unknown {
  if (!(err instanceof Error)) return err
  const clean = new Error(redactSecrets(err.message))
  /** describeFetchError relies on the name to recognize timeouts. */
  clean.name = err.name
  const code = (err as { code?: unknown }).code
  if (code !== undefined) Object.assign(clean, { code })
  return clean
}

/**
 * Several upstreams (notably 511) answer with an HTML error page instead of JSON during an
 * outage, which makes a bare `.json()` throw. Returns null instead so one bad response cannot
 * discard a sibling request's good data.
 */
export async function fetchJsonOrNull(
  url: string,
  label: string,
  init: RequestInit = {},
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<unknown> {
  try {
    const resp = await fetchWithTimeout(url, init, timeoutMs)
    if (!resp.ok) {
      console.log(`[http] ${label} HTTP ${resp.status}`)
      return null
    }
    return (await resp.json()) as unknown
  } catch (err) {
    console.log(`[http] ${label} failed:`, describeFetchError(err))
    return null
  }
}

export interface CachedBody {
  ok: boolean
  status: number
  body: Buffer
}

/**
 * GET with the raw body held for `ttlMs`, keyed by URL. For upstreams that several callers hit
 * with the identical request — e.g. both AC Transit panels share one stop, so without this every
 * refresh fetched the same 511 and actransit.org responses twice. Concurrent callers share one
 * request; non-2xx responses are not cached.
 */
export function createUrlCache(ttlMs: number): (url: string) => Promise<CachedBody> {
  const cache = createTtlCache<CachedBody>({ ttlMs, maxEntries: 16, shouldCache: (r) => r.ok })
  return (url) =>
    cache.get(url, async () => {
      const res = await fetchWithTimeout(url)
      return { ok: res.ok, status: res.status, body: Buffer.from(await res.arrayBuffer()) }
    })
}

/** Turns an AbortError into something a log reader can act on. */
export function describeFetchError(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === 'AbortError') return 'timed out'
    return err.message
  }
  return String(err)
}
