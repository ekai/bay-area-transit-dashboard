import { bartStation, nearestBartStation } from './bart-network.js'
import { nearestFerryTerminal } from './ferry-network.js'
import { milesBetween, NEARBY_MI } from './geo.js'
import { getSettings, settingsSaved, type LatLng } from './settings.js'

/**
 * Whether BART and the ferries are any use to this household: chosen on the card, or close to home.
 * Alerts and the phone widgets leave out the ones that aren't.
 */
export function relevant(): { bart: boolean; ferry: boolean } {
  const { home, bart, ferry } = getSettings()
  return {
    bart: bart !== undefined || milesBetween(home, nearestBartStation(home)) <= NEARBY_MI,
    ferry: ferry !== undefined || milesBetween(home, nearestFerryTerminal(home)) <= NEARBY_MI,
  }
}

/** The middle of San Francisco, which is as far as SF Muni goes. */
const MUNI: LatLng = { lat: 37.76, lng: -122.44 }

/** Enough of Caltrain's stations that anyone near the line is near one of these. */
const CALTRAIN: LatLng[] = [
  { lat: 37.7764, lng: -122.3947 }, // San Francisco
  { lat: 37.6003, lng: -122.3867 }, // Millbrae
  { lat: 37.5377, lng: -122.2973 }, // Hillsdale
  { lat: 37.4434, lng: -122.1651 }, // Palo Alto
  { lat: 37.3945, lng: -122.0761 }, // Mountain View
  { lat: 37.3299, lng: -121.9026 }, // San Jose
  { lat: 37.1297, lng: -121.6503 }, // Morgan Hill
  { lat: 37.0037, lng: -121.5667 }, // Gilroy
]

/**
 * AC Transit's area: around the East Bay BART stations its buses meet, plus Pinole past the end of
 * that line. In San Francisco it only calls at the Transbay terminal.
 */
const AC_TRANSIT: LatLng[] = [
  { lat: 38.0044, lng: -122.2889 }, // Pinole
  ...(
    'RICH DELN PLZA NBRK DBRK ASHB ROCK MCAR 19TH WOAK LAKE FTVL COLS SANL BAYF CAST HAYW SHAY ' +
    'UCTY FRMT WARM'
  )
    .split(' ')
    .flatMap((id) => bartStation(id) ?? []),
]
const AC_TRANSIT_MI = 4
const TRANSBAY: LatLng = { lat: 37.7897, lng: -122.3962 }
const TRANSBAY_MI = 1

/** VTA's towns: Santa Clara County, from Palo Alto to Gilroy. */
const VTA: LatLng[] = [
  { lat: 37.4434, lng: -122.1651 }, // Palo Alto
  { lat: 37.3945, lng: -122.0761 }, // Mountain View
  { lat: 37.3786, lng: -122.0308 }, // Sunnyvale
  { lat: 37.323, lng: -122.0322 }, // Cupertino
  { lat: 37.3531, lng: -121.9365 }, // Santa Clara
  { lat: 37.4103, lng: -121.891 }, // Milpitas
  { lat: 37.3352, lng: -121.8905 }, // San Jose
  { lat: 37.3259, lng: -121.8108 }, // Eastridge
  { lat: 37.2872, lng: -121.95 }, // Campbell
  { lat: 37.2266, lng: -121.9747 }, // Los Gatos
  { lat: 37.2196, lng: -121.8628 }, // Almaden
  { lat: 37.2366, lng: -121.7892 }, // Santa Teresa
  { lat: 37.1297, lng: -121.6503 }, // Morgan Hill
  { lat: 37.0037, lng: -121.5667 }, // Gilroy
]
const VTA_MI = 4

/** Golden Gate Transit's towns along 101, where most of its riders are. */
const GOLDEN_GATE_TOWNS: LatLng[] = [
  { lat: 37.8592, lng: -122.4851 }, // Sausalito
  { lat: 37.9022, lng: -122.5289 }, // Mill Valley
  { lat: 37.9379, lng: -122.517 }, // Larkspur
  { lat: 37.9711, lng: -122.5226 }, // San Rafael
  { lat: 37.9765, lng: -122.5628 }, // San Anselmo
  { lat: 38.0337, lng: -122.5367 }, // Marinwood
  { lat: 38.1064, lng: -122.5706 }, // Novato
  { lat: 38.2365, lng: -122.6361 }, // Petaluma
  { lat: 38.3493, lng: -122.712 }, // Rohnert Park
  { lat: 38.4387, lng: -122.7134 }, // Santa Rosa
]
const GOLDEN_GATE_TOWN_MI = 4
/** Its stops over the bridges, for those within a walk: elsewhere there it's no use. */
const GOLDEN_GATE_CITY: LatLng[] = [
  { lat: 37.8072, lng: -122.4752 }, // Golden Gate Bridge toll plaza
  { lat: 37.7999, lng: -122.4363 }, // Lombard & Fillmore
  { lat: 37.8069, lng: -122.4106 }, // North Point & Stockton
  { lat: 37.7921, lng: -122.4225 }, // Van Ness & Clay
  { lat: 37.7788, lng: -122.4166 }, // Civic Center
  TRANSBAY,
  { lat: 37.9252, lng: -122.3559 }, // Richmond
  { lat: 37.9245, lng: -122.3167 }, // El Cerrito del Norte BART
]
const GOLDEN_GATE_CITY_MI = 1

/** Marin Transit's towns, out to the coast its Stage buses reach. */
const MARIN: LatLng[] = [
  { lat: 37.8592, lng: -122.4851 }, // Sausalito
  { lat: 37.8757, lng: -122.4594 }, // Tiburon
  { lat: 37.9022, lng: -122.5289 }, // Mill Valley
  { lat: 37.9379, lng: -122.517 }, // Larkspur
  { lat: 37.9711, lng: -122.5226 }, // San Rafael
  { lat: 37.9871, lng: -122.5888 }, // Fairfax
  { lat: 38.0337, lng: -122.5367 }, // Marinwood
  { lat: 38.1064, lng: -122.5706 }, // Novato
  { lat: 38.0144, lng: -122.6679 }, // San Geronimo
  { lat: 38.0679, lng: -122.8056 }, // Point Reyes Station
  { lat: 38.0965, lng: -122.8515 }, // Inverness
  { lat: 37.8985, lng: -122.6395 }, // Stinson Beach
  { lat: 37.9093, lng: -122.6865 }, // Bolinas
]
/** Short of San Francisco from Sausalito and Tiburon. */
const MARIN_MI = 3

/** Where each operator on the Buses & Light Rail card runs. */
const LOCAL_TRANSIT: Record<string, { places: LatLng[]; miles: number }[]> = {
  SF: [{ places: [MUNI], miles: NEARBY_MI }],
  AC: [
    { places: AC_TRANSIT, miles: AC_TRANSIT_MI },
    { places: [TRANSBAY], miles: TRANSBAY_MI },
  ],
  SC: [{ places: VTA, miles: VTA_MI }],
  GG: [
    { places: GOLDEN_GATE_TOWNS, miles: GOLDEN_GATE_TOWN_MI },
    { places: GOLDEN_GATE_CITY, miles: GOLDEN_GATE_CITY_MI },
  ],
  MA: [{ places: MARIN, miles: MARIN_MI }],
}

const anyWithin = (home: LatLng, places: LatLng[], miles: number) =>
  places.some((p) => milesBetween(home, p) <= miles)

/** Whether one of those operators, by its 511 id, is any use from here. */
export const runsNear = (operator: string, home: LatLng) =>
  (LOCAL_TRANSIT[operator] ?? []).some((area) => anyWithin(home, area.places, area.miles))

/**
 * The cards with nothing near home, which start out hidden. A list of places rather than a lookup,
 * so it works before there are any keys. None until home has been set: the starting point isn't
 * anyone's, and nothing should vanish before it's been seen.
 */
export function farCards(): string[] {
  if (!settingsSaved()) return []
  const { home, buses } = getSettings()
  const within = (places: LatLng[], miles: number) => anyWithin(home, places, miles)
  const { bart, ferry } = relevant()
  const near: Record<string, boolean> = {
    ferry,
    bart,
    transit:
      buses !== undefined ||
      Object.keys(LOCAL_TRANSIT).some((operator) => runsNear(operator, home)),
    caltrain: within(CALTRAIN, NEARBY_MI),
  }
  return Object.keys(near).filter((id) => !near[id])
}
