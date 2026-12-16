/**
 * The cards with nothing near home (from `GET /api/settings`), which start out hidden. Kept on the
 * device too, so on the next visit they don't flash up before the settings arrive.
 */
const STORAGE_KEY = 'farCards'

export function loadFarCards(): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    if (Array.isArray(raw)) return raw.filter((id): id is string => typeof id === 'string')
  } catch {
    /** Unreadable or storage disabled: none, until the settings arrive. */
  }
  return []
}

export function rememberFarCards(ids: string[]): void {
  try {
    if (ids.length > 0) localStorage.setItem(STORAGE_KEY, JSON.stringify(ids))
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    /** Storage disabled: they're read again next time. */
  }
}
