/**
 * Looking up a typed address or place name, for the Traffic destination and the home
 * setup form. Uses the server's OpenStreetMap geocoder (GET /api/traffic/geocode).
 */

export interface FoundPlace {
  /** What the card calls it: a place name as typed ("Oracle Park"), or a tidied address. */
  label: string
  /** The street address, when `label` is a place name rather than an address. */
  address?: string
  lat: number
  lng: number
  /** When the match has them: used for naming a home and its weather. */
  town?: string
  zip?: string
}

/**
 * What to call a looked-up place. A typed address ("24 willie mays plaza") takes the geocoder's tidy
 * form; a place name ("Oracle Park") is kept as typed, with the address alongside — unless the
 * address only repeats the name ("Lake Merritt" → "Lake Merritt, Oakland").
 */
export function namePlace(typed: string, found: string): { label: string; address?: string } {
  if (/^\d/.test(typed)) return { label: found }
  const sameName = found.split(',')[0].trim().toLowerCase() === typed.toLowerCase()
  return sameName ? { label: found } : { label: typed, address: found }
}

/** Resolves typed text to a place; throws with a message fit to show when it can't. */
export async function findPlace(q: string): Promise<FoundPlace> {
  let r: Response
  try {
    r = await fetch(`/api/traffic/geocode?q=${encodeURIComponent(q)}`)
  } catch {
    throw new Error('Could not reach the dashboard server')
  }
  const body = (await r.json().catch(() => ({}))) as {
    label?: string
    lat?: number
    lng?: number
    town?: string
    zip?: string
    error?: string
  }
  if (!r.ok || typeof body.lat !== 'number' || typeof body.lng !== 'number') {
    throw new Error(body.error ?? 'Couldn’t find that place')
  }
  return {
    ...namePlace(q, body.label ?? q),
    lat: body.lat,
    lng: body.lng,
    ...(body.town ? { town: body.town } : {}),
    ...(body.zip ? { zip: body.zip } : {}),
  }
}

/** The town at a point ("Alameda, CA"), or null when it can't be named. */
export async function nameSpot(lat: number, lng: number): Promise<string | null> {
  try {
    const r = await fetch(`/api/traffic/place-name?lat=${lat.toFixed(2)}&lng=${lng.toFixed(2)}`)
    if (!r.ok) return null
    const body = (await r.json()) as { name?: string }
    return body.name ?? null
  } catch {
    return null
  }
}
