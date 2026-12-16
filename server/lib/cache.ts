/** A route response held for reuse, so upstream quota is not spent once per browser tab. */
export interface CachedResponse {
  status: number
  body: unknown
}

interface Entry<T> {
  value: T
  expiresAt: number
}

export interface TtlCache<T> {
  get(key: string, load: () => Promise<T>): Promise<T>
}

export function createTtlCache<T>({
  ttlMs,
  maxEntries = 8,
  shouldCache = () => true,
}: {
  /** A function is read each time an entry is stored, for TTLs that vary by time of day. */
  ttlMs: number | (() => number)
  maxEntries?: number
  /** Failures must not be cached, or one upstream blip persists for the whole TTL. */
  shouldCache?: (value: T) => boolean
}): TtlCache<T> {
  const entries = new Map<string, Entry<T>>()
  const inFlight = new Map<string, Promise<T>>()

  return {
    async get(key, load) {
      const hit = entries.get(key)
      if (hit && hit.expiresAt > Date.now()) return hit.value

      /** Collapse concurrent misses so N simultaneous requests cause one upstream call. */
      const pending = inFlight.get(key)
      if (pending) return pending

      const loading = (async () => {
        const value = await load()
        if (shouldCache(value)) {
          const ttl = typeof ttlMs === 'function' ? ttlMs() : ttlMs
          entries.set(key, { value, expiresAt: Date.now() + ttl })
          if (entries.size > maxEntries) {
            const oldest = [...entries.entries()].sort((a, b) => a[1].expiresAt - b[1].expiresAt)[0]
            if (oldest) entries.delete(oldest[0])
          }
        }
        return value
      })()

      inFlight.set(key, loading)
      try {
        return await loading
      } finally {
        inFlight.delete(key)
      }
    },
  }
}
