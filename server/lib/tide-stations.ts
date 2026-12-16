import type { LatLng } from './settings.js'

export interface TideStation extends LatLng {
  /** NOAA's station id. */
  id: string
  /** Shortened from NOAA's, to fit beside the card's heading. */
  name: string
  /** The NWS marine zone its water is in, for gale and storm warnings. */
  marineZone: string
  /** Highs this far above MLLW count as king tides here; see below. */
  kingTideFt: number
}

/**
 * NOAA's tide prediction stations around the Bay Area that have a full curve. Its ~90 secondary
 * stations here publish only highs and lows, so they're left out, as is West Sacramento, where
 * there's hardly a tide.
 *
 * The same king tide reads very differently around the bay (6.8 ft at the Golden Gate, 9.8 ft at
 * Alviso, 4.5 ft at Antioch), so each station has its own level: the height that 2.5% of its
 * predicted highs from 2026 to 2030 reach. That's 6.8 ft at the Golden Gate, about 17 days a year.
 */
const STATIONS: TideStation[] = [
  {
    id: '9414290',
    name: 'Golden Gate',
    lat: 37.8063,
    lng: -122.4659,
    marineZone: 'PZZ530',
    kingTideFt: 6.8,
  },
  {
    id: '9414317',
    name: 'Rincon Point',
    lat: 37.79,
    lng: -122.387,
    marineZone: 'PZZ531',
    kingTideFt: 7.2,
  },
  {
    id: '9414358',
    name: 'Hunters Point',
    lat: 37.73,
    lng: -122.357,
    marineZone: 'PZZ531',
    kingTideFt: 7.7,
  },
  {
    id: '9414458',
    name: 'San Mateo Bridge',
    lat: 37.58,
    lng: -122.253,
    marineZone: 'PZZ531',
    kingTideFt: 8.7,
  },
  {
    id: '9414523',
    name: 'Redwood City',
    lat: 37.5068,
    lng: -122.2119,
    marineZone: 'PZZ531',
    kingTideFt: 9.2,
  },
  {
    id: '9414509',
    name: 'Dumbarton Bridge',
    lat: 37.5067,
    lng: -122.115,
    marineZone: 'PZZ531',
    kingTideFt: 9.6,
  },
  {
    id: '9414575',
    name: 'Alviso Slough',
    lat: 37.465,
    lng: -122.023,
    marineZone: 'PZZ531',
    kingTideFt: 9.8,
  },
  {
    id: '9414688',
    name: 'San Leandro Marina',
    lat: 37.695,
    lng: -122.192,
    marineZone: 'PZZ531',
    kingTideFt: 8.4,
  },
  {
    id: '9414750',
    name: 'Alameda',
    lat: 37.772,
    lng: -122.3003,
    marineZone: 'PZZ531',
    kingTideFt: 7.5,
  },
  {
    id: '9414746',
    name: 'Park Street Bridge',
    lat: 37.7717,
    lng: -122.235,
    marineZone: 'PZZ531',
    kingTideFt: 7.4,
  },
  {
    id: '9414764',
    name: 'Oakland Inner Harbor',
    lat: 37.795,
    lng: -122.282,
    marineZone: 'PZZ531',
    kingTideFt: 7.3,
  },
  {
    id: '9414816',
    name: 'Berkeley',
    lat: 37.865,
    lng: -122.307,
    marineZone: 'PZZ530',
    kingTideFt: 7.1,
  },
  {
    id: '9414863',
    name: 'Richmond',
    lat: 37.9283,
    lng: -122.4,
    marineZone: 'PZZ530',
    kingTideFt: 7,
  },
  {
    id: '9414874',
    name: 'Corte Madera Creek',
    lat: 37.9433,
    lng: -122.513,
    marineZone: 'PZZ530',
    kingTideFt: 6.7,
  },
  {
    id: '9415052',
    name: 'Gallinas Creek',
    lat: 38.015,
    lng: -122.503,
    marineZone: 'PZZ530',
    kingTideFt: 6.9,
  },
  {
    id: '9415056',
    name: 'Pinole Point',
    lat: 38.015,
    lng: -122.363,
    marineZone: 'PZZ530',
    kingTideFt: 7.2,
  },
  {
    id: '9415338',
    name: 'Sonoma Creek',
    lat: 38.1567,
    lng: -122.407,
    marineZone: 'PZZ530',
    kingTideFt: 6.2,
  },
  {
    id: '9415218',
    name: 'Mare Island',
    lat: 38.07,
    lng: -122.25,
    marineZone: 'PZZ530',
    kingTideFt: 6.4,
  },
  {
    id: '9415143',
    name: 'Crockett',
    lat: 38.0583,
    lng: -122.223,
    marineZone: 'PZZ530',
    kingTideFt: 6.6,
  },
  {
    id: '9415102',
    name: 'Martinez',
    lat: 38.0346,
    lng: -122.1252,
    marineZone: 'PZZ530',
    kingTideFt: 6.1,
  },
  {
    id: '9415265',
    name: 'Suisun Slough',
    lat: 38.1283,
    lng: -122.073,
    marineZone: 'PZZ530',
    kingTideFt: 5.6,
  },
  {
    id: '9414811',
    name: 'Nurse Slough',
    lat: 38.1833,
    lng: -121.923,
    marineZone: 'PZZ530',
    kingTideFt: 6.5,
  },
  {
    id: '9415144',
    name: 'Port Chicago',
    lat: 38.056,
    lng: -122.0395,
    marineZone: 'PZZ530',
    kingTideFt: 5.7,
  },
  {
    id: '9415112',
    name: 'Mallard Island',
    lat: 38.0433,
    lng: -121.918,
    marineZone: 'PZZ530',
    kingTideFt: 5,
  },
  {
    id: '9415064',
    name: 'Antioch',
    lat: 38.02,
    lng: -121.815,
    marineZone: 'PZZ530',
    kingTideFt: 4.5,
  },
  {
    id: '9415193',
    name: 'Threemile Slough',
    lat: 38.0867,
    lng: -121.685,
    marineZone: 'PZZ530',
    kingTideFt: 4.2,
  },
  {
    id: '9415229',
    name: 'Korths Harbor',
    lat: 38.0976,
    lng: -121.5684,
    marineZone: 'PZZ530',
    kingTideFt: 4,
  },
  {
    id: '9415316',
    name: 'Rio Vista',
    lat: 38.145,
    lng: -121.692,
    marineZone: 'PZZ530',
    kingTideFt: 4.4,
  },
  {
    id: '9414131',
    name: 'Half Moon Bay',
    lat: 37.5025,
    lng: -122.4822,
    marineZone: 'PZZ545',
    kingTideFt: 6.7,
  },
  {
    id: '9414958',
    name: 'Bolinas Lagoon',
    lat: 37.908,
    lng: -122.6785,
    marineZone: 'PZZ545',
    kingTideFt: 4.9,
  },
  {
    id: '9415020',
    name: 'Point Reyes',
    lat: 37.9942,
    lng: -122.9736,
    marineZone: 'PZZ545',
    kingTideFt: 6.9,
  },
  {
    id: '9416409',
    name: 'Green Cove',
    lat: 38.7043,
    lng: -123.4494,
    marineZone: 'PZZ540',
    kingTideFt: 6.3,
  },
  {
    id: '9413663',
    name: 'Elkhorn Slough',
    lat: 36.8567,
    lng: -121.755,
    marineZone: 'PZZ535',
    kingTideFt: 6.7,
  },
]

/** The closest station, as the crow flies. */
export function nearestTideStation({ lat, lng }: LatLng): TideStation {
  const squeeze = Math.cos((lat * Math.PI) / 180)
  const distance = (s: TideStation) => Math.hypot(s.lat - lat, (s.lng - lng) * squeeze)
  return STATIONS.reduce((best, s) => (distance(s) < distance(best) ? s : best))
}
