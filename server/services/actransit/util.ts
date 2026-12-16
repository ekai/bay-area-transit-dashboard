export function firstString(v: unknown): string | undefined {
  if (typeof v === 'string' && v.trim()) return v.trim()
  if (typeof v === 'number' && Number.isFinite(v)) return String(v)
  if (Array.isArray(v)) {
    for (const x of v) {
      const s = firstString(x)
      if (s) return s
    }
  }
  return undefined
}

export function toIso(ms: number | null): string | null {
  return ms != null && Number.isFinite(ms) ? new Date(ms).toISOString() : null
}
