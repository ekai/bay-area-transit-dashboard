import { milesBetween } from './geo.js'
import type { LatLng } from './settings.js'

/**
 * BART's stations and lines, from its API's `stns` and `routeinfo` (December 2026). Built in
 * rather than fetched: they change every few years, and the card then can't fail for want of them.
 * The airport connector is left out, since no one starts from there.
 */
export interface BartStation extends LatLng {
  /** BART's code, as its API takes it. */
  id: string
  /** Shortened from BART's, to fit the card's title. */
  name: string
}

export const BART_STATIONS: BartStation[] = [
  { id: '12TH', name: '12th St Oakland', lat: 37.8038, lng: -122.2715 },
  { id: '16TH', name: '16th St Mission', lat: 37.7651, lng: -122.4197 },
  { id: '19TH', name: '19th St Oakland', lat: 37.8083, lng: -122.2686 },
  { id: '24TH', name: '24th St Mission', lat: 37.7525, lng: -122.4181 },
  { id: 'ANTC', name: 'Antioch', lat: 37.9954, lng: -121.7804 },
  { id: 'ASHB', name: 'Ashby', lat: 37.8528, lng: -122.2701 },
  { id: 'BALB', name: 'Balboa Park', lat: 37.7216, lng: -122.4475 },
  { id: 'BAYF', name: 'Bay Fair', lat: 37.6969, lng: -122.1265 },
  { id: 'BERY', name: 'Berryessa', lat: 37.3685, lng: -121.8747 },
  { id: 'CAST', name: 'Castro Valley', lat: 37.6907, lng: -122.0756 },
  { id: 'CIVC', name: 'Civic Center', lat: 37.7797, lng: -122.4141 },
  { id: 'COLS', name: 'Coliseum', lat: 37.7537, lng: -122.1969 },
  { id: 'COLM', name: 'Colma', lat: 37.6846, lng: -122.4662 },
  { id: 'CONC', name: 'Concord', lat: 37.9737, lng: -122.0291 },
  { id: 'DALY', name: 'Daly City', lat: 37.7061, lng: -122.4691 },
  { id: 'DBRK', name: 'Downtown Berkeley', lat: 37.8701, lng: -122.2681 },
  { id: 'DUBL', name: 'Dublin/Pleasanton', lat: 37.7017, lng: -121.8992 },
  { id: 'DELN', name: 'El Cerrito del Norte', lat: 37.9251, lng: -122.3168 },
  { id: 'PLZA', name: 'El Cerrito Plaza', lat: 37.9026, lng: -122.2989 },
  { id: 'EMBR', name: 'Embarcadero', lat: 37.7929, lng: -122.397 },
  { id: 'FRMT', name: 'Fremont', lat: 37.5575, lng: -121.9766 },
  { id: 'FTVL', name: 'Fruitvale', lat: 37.7748, lng: -122.2242 },
  { id: 'GLEN', name: 'Glen Park', lat: 37.7331, lng: -122.4338 },
  { id: 'HAYW', name: 'Hayward', lat: 37.6697, lng: -122.087 },
  { id: 'LAFY', name: 'Lafayette', lat: 37.8932, lng: -122.1246 },
  { id: 'LAKE', name: 'Lake Merritt', lat: 37.797, lng: -122.2652 },
  { id: 'MCAR', name: 'MacArthur', lat: 37.8291, lng: -122.267 },
  { id: 'MLBR', name: 'Millbrae', lat: 37.6003, lng: -122.3867 },
  { id: 'MLPT', name: 'Milpitas', lat: 37.4103, lng: -121.8911 },
  { id: 'MONT', name: 'Montgomery St', lat: 37.7894, lng: -122.4011 },
  { id: 'NBRK', name: 'North Berkeley', lat: 37.874, lng: -122.2834 },
  { id: 'NCON', name: 'North Concord', lat: 38.0032, lng: -122.0247 },
  { id: 'ORIN', name: 'Orinda', lat: 37.8784, lng: -122.1838 },
  { id: 'PCTR', name: 'Pittsburg Center', lat: 38.0169, lng: -121.8895 },
  { id: 'PITT', name: 'Pittsburg/Bay Point', lat: 38.0189, lng: -121.9452 },
  { id: 'PHIL', name: 'Pleasant Hill', lat: 37.9285, lng: -122.056 },
  { id: 'POWL', name: 'Powell St', lat: 37.7845, lng: -122.408 },
  { id: 'RICH', name: 'Richmond', lat: 37.9369, lng: -122.3531 },
  { id: 'ROCK', name: 'Rockridge', lat: 37.8447, lng: -122.2514 },
  { id: 'SBRN', name: 'San Bruno', lat: 37.6378, lng: -122.4163 },
  { id: 'SFIA', name: 'SFO Airport', lat: 37.616, lng: -122.3924 },
  { id: 'SANL', name: 'San Leandro', lat: 37.7219, lng: -122.1608 },
  { id: 'SHAY', name: 'South Hayward', lat: 37.6344, lng: -122.0572 },
  { id: 'SSAN', name: 'South San Francisco', lat: 37.6642, lng: -122.444 },
  { id: 'UCTY', name: 'Union City', lat: 37.5906, lng: -122.0174 },
  { id: 'WCRK', name: 'Walnut Creek', lat: 37.9055, lng: -122.0675 },
  { id: 'WARM', name: 'Warm Springs', lat: 37.5022, lng: -121.9393 },
  { id: 'WDUB', name: 'West Dublin', lat: 37.6998, lng: -121.9282 },
  { id: 'WOAK', name: 'West Oakland', lat: 37.8049, lng: -122.2951 },
]

/** Each line's stations in order; trains run both ways. */
const LINES: Record<string, string[]> = {
  BLUE: 'DALY BALB GLEN 24TH 16TH CIVC POWL MONT EMBR WOAK LAKE FTVL COLS SANL BAYF CAST WDUB DUBL'.split(
    ' '
  ),
  GREEN:
    'DALY BALB GLEN 24TH 16TH CIVC POWL MONT EMBR WOAK LAKE FTVL COLS SANL BAYF HAYW SHAY UCTY FRMT WARM MLPT BERY'.split(
      ' '
    ),
  ORANGE:
    'BERY MLPT WARM FRMT UCTY SHAY HAYW BAYF SANL COLS FTVL LAKE 12TH 19TH MCAR ASHB DBRK NBRK PLZA DELN RICH'.split(
      ' '
    ),
  RED: 'MLBR SFIA SBRN SSAN COLM DALY BALB GLEN 24TH 16TH CIVC POWL MONT EMBR WOAK 12TH 19TH MCAR ASHB DBRK NBRK PLZA DELN RICH'.split(
    ' '
  ),
  YELLOW:
    'MLBR SFIA SBRN SSAN COLM DALY BALB GLEN 24TH 16TH CIVC POWL MONT EMBR WOAK 12TH 19TH MCAR ROCK ORIN LAFY WCRK PHIL CONC NCON PITT PCTR ANTC'.split(
      ' '
    ),
}

export const bartStation = (id: string) => BART_STATIONS.find((s) => s.id === id)

/** The closest station, as the crow flies. */
export const nearestBartStation = (home: LatLng): BartStation =>
  BART_STATIONS.reduce((best, s) => (milesBetween(home, s) < milesBetween(home, best) ? s : best))

/** Stations a single train reaches from here. */
export function directStations(from: string): string[] {
  const reached = new Set(Object.values(LINES).flatMap((l) => (l.includes(from) ? l : [])))
  reached.delete(from)
  return [...reached]
}

/**
 * Whether a train at `from` stops at `to`, given its line's color and where it ends. Direction
 * alone can't say: at Fruitvale both Berryessa and Daly City trains are "South". Nor can the line,
 * since some trains turn back early.
 */
export function trainReaches(
  from: string,
  to: string,
  train: { color: string; terminus: string }
): boolean {
  const rides = (line: string[]) => {
    const [start, stop, end] = [from, to, train.terminus].map((id) => line.indexOf(id))
    if (start < 0 || stop < 0 || end < 0) return false
    return end > start ? stop > start && stop <= end : stop < start && stop >= end
  }
  const own = LINES[train.color.toUpperCase()]
  /** A color that doesn't fit (a train filling in on another line): judge by any line that does. */
  return own?.includes(from) && own.includes(train.terminus)
    ? rides(own)
    : Object.values(LINES).some(rides)
}

const SF_STATIONS = new Set(['EMBR', 'MONT', 'POWL', 'CIVC', '16TH', '24TH', 'GLEN', 'BALB'])

export interface BartTrip {
  from: string
  /** null shows every train at the station, whichever way it's going. */
  to: string | null
}

/** Until someone chooses: from the nearest station into San Francisco, or every train if in it. */
export function defaultBartTrip(home: LatLng): BartTrip {
  const from = nearestBartStation(home).id
  return { from, to: SF_STATIONS.has(from) ? null : 'EMBR' }
}

export function parseBartTrip(v: unknown): BartTrip | undefined {
  const { from, to } = (v && typeof v === 'object' ? v : {}) as { from?: unknown; to?: unknown }
  if (typeof from !== 'string' || !bartStation(from)) return undefined
  if (to === null || to === undefined) return { from, to: null }
  return typeof to === 'string' && directStations(from).includes(to) ? { from, to } : undefined
}
