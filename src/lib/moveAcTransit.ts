import type { StopChoice } from '../components/TransitCard'

/**
 * AC Transit had a card of its own, with stops kept for the whole household, until it joined Buses
 * & Light Rail, where each device picks its own. This carries a device's layout over, once, and
 * has the card add those stops to the ones picked there. (With none picked, the server starts the
 * card with them.) Safe to delete when every device has opened the dashboard since.
 */
const DONE_KEY = 'acTransitMoved'
/** Set until the stops have been added: which end of the card's list they go on. */
const ADD_KEY = 'acTransitStopsToAdd'

function read(key: string): string[] | null {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
    return Array.isArray(raw) ? (raw as string[]) : null
  } catch {
    return null
  }
}

function write(key: string, list: string[]) {
  if (list.length > 0) localStorage.setItem(key, JSON.stringify(list))
  else localStorage.removeItem(key)
}

export function moveAcTransitCard(): void {
  try {
    if (localStorage.getItem(DONE_KEY)) return
    const order = read('cardOrder')
    const hidden = read('hiddenCards') ?? []
    const shown = read('shownCards') ?? []
    const far = read('farCards') ?? []
    const picked = read('transitStops') !== null
    const isShowing = (id: string, hasStops = false) =>
      !hidden.includes(id) && (!far.includes(id) || shown.includes(id) || hasStops)
    const acTransit = isShowing('actransit')
    const showing = acTransit || isShowing('transit', picked)
    const isEither = (id: string) => id === 'actransit' || id === 'transit'
    const merge = (list: string[], keep: boolean) => [
      ...list.filter((id) => !isEither(id)),
      ...(keep && list.some(isEither) ? ['transit'] : []),
    ]
    /** AC Transit came first in the standard order. */
    const first = order?.find(isEither) ?? 'actransit'
    if (order) {
      /** In place of whichever was on screen, or the first when both were. */
      const spot =
        acTransit && isShowing('transit', picked) ? first : acTransit ? 'actransit' : 'transit'
      const at = order.includes(spot) ? spot : first
      write(
        'cardOrder',
        order.flatMap((id) => (id === at ? ['transit'] : isEither(id) ? [] : [id]))
      )
    }
    write('hiddenCards', merge(hidden, !showing))
    write('shownCards', merge(shown, showing))
    write('farCards', merge(far, far.includes('actransit') && far.includes('transit')))
    if (acTransit && picked) {
      localStorage.setItem(ADD_KEY, first === 'actransit' ? 'first' : 'last')
    }
    localStorage.setItem(DONE_KEY, '1')
  } catch {
    /** Storage disabled: there's nothing saved to carry over. */
  }
}

/** The household's AC Transit stops, if this device's card has yet to add them. */
export async function acTransitStopsToAdd(): Promise<{
  stops: StopChoice[]
  first: boolean
} | null> {
  try {
    const where = localStorage.getItem(ADD_KEY)
    if (!where) return null
    const r = await fetch('/api/transit/household')
    if (!r.ok) return null
    const { stops } = (await r.json()) as { stops: StopChoice[] }
    return { stops, first: where === 'first' }
  } catch {
    /** The next visit tries again. */
    return null
  }
}

export const acTransitStopsAdded = () => localStorage.removeItem(ADD_KEY)
