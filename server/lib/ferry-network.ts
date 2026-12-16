import { milesBetween } from './geo.js'
import type { LatLng } from './settings.js'

/** The bay's ferry terminals, and which operator's feed has each one under what name. */

/** 511's operator ids. Angel Island Tiburon Ferry is left out: its feed stopped in 2024. */
export type FerryOperator = 'SB' | 'GF' | 'TF'

export const FERRY_OPERATORS: Record<
  FerryOperator,
  { name: string; page: string; hosts: string[] }
> = {
  SB: {
    name: 'SF Bay Ferry',
    page: 'https://www.sfbayferry.com/routes-schedules/',
    hosts: ['sfbayferry.com', 'sfbf.mobi'],
  },
  GF: {
    name: 'Golden Gate Ferry',
    page: 'https://www.goldengate.org/ferry/schedules-maps/',
    hosts: ['goldengate.org'],
  },
  TF: { name: 'Treasure Island Ferry', page: 'https://tisf.com/', hosts: ['tisf.com'] },
}

interface Terminal extends LatLng {
  id: string
  /** Short, for the card's title. */
  name: string
  /** In full, where there's room. */
  place: string
  /** Its stops in each operator's feed, by name: ids change between feeds, and gates vary. */
  stops: Partial<Record<FerryOperator, RegExp>>
  /** Boats from here go to San Francisco all year, so it can be someone's starting point. */
  toSf?: boolean
}

const TERMINALS: Terminal[] = [
  {
    id: 'sf',
    name: 'SF',
    place: 'SF Ferry Building',
    lat: 37.7955,
    lng: -122.3937,
    stops: {
      SB: /^san francisco ferry building/i,
      GF: /^san francisco/i,
      TF: /^san francisco/i,
    },
    toSf: true,
  },
  {
    id: 'seaplane',
    name: 'Seaplane',
    place: 'Alameda Seaplane Lagoon',
    lat: 37.7772,
    lng: -122.2983,
    stops: { SB: /seaplane/i },
    toSf: true,
  },
  {
    id: 'mainst',
    name: 'Main St Alameda',
    place: 'Main St Alameda',
    lat: 37.7908,
    lng: -122.2939,
    stops: { SB: /^(?!.*seaplane)(?=.*\bmain\b)(?=.*alameda)/i },
    toSf: true,
  },
  {
    id: 'oakland',
    name: 'Oakland',
    place: 'Oakland (Jack London Square)',
    lat: 37.7951,
    lng: -122.2797,
    stops: { SB: /^oakland ferry/i },
    toSf: true,
  },
  {
    id: 'harborbay',
    name: 'Harbor Bay',
    place: 'Harbor Bay',
    lat: 37.7366,
    lng: -122.2569,
    stops: { SB: /^harbor bay/i },
    toSf: true,
  },
  {
    id: 'richmond',
    name: 'Richmond',
    place: 'Richmond',
    lat: 37.9095,
    lng: -122.3592,
    stops: { SB: /^richmond/i },
    toSf: true,
  },
  {
    id: 'vallejo',
    name: 'Vallejo',
    place: 'Vallejo',
    lat: 38.1001,
    lng: -122.2626,
    stops: { SB: /^vallejo/i },
    toSf: true,
  },
  {
    id: 'mareisland',
    name: 'Mare Island',
    place: 'Mare Island',
    lat: 38.1013,
    lng: -122.2694,
    stops: { SB: /^mare island/i },
    toSf: true,
  },
  {
    id: 'ssf',
    name: 'South SF',
    place: 'South San Francisco',
    lat: 37.6627,
    lng: -122.3772,
    stops: { SB: /^south san francisco/i },
  },
  {
    id: 'pier41',
    name: 'Pier 41',
    place: 'SF Pier 41',
    lat: 37.8093,
    lng: -122.412,
    stops: { SB: /pier 41/i },
  },
  {
    id: 'pier48',
    name: 'Pier 48',
    place: 'SF Pier 48 (Oracle Park)',
    lat: 37.7751,
    lng: -122.3865,
    stops: { SB: /pier 48/i },
  },
  {
    id: 'bohol',
    name: 'Bohol Circle',
    place: 'Alameda Bohol Circle (water shuttle)',
    lat: 37.792,
    lng: -122.2784,
    stops: { SB: /bohol/i },
  },
  {
    id: 'jacklondon',
    name: 'Jack London dock',
    place: 'Jack London Square (water shuttle)',
    lat: 37.7942,
    lng: -122.2777,
    stops: { SB: /jack london.*shuttle/i },
  },
  {
    id: 'larkspur',
    name: 'Larkspur',
    place: 'Larkspur',
    lat: 37.9447,
    lng: -122.5083,
    stops: { GF: /^larkspur/i },
    toSf: true,
  },
  {
    id: 'sausalito',
    name: 'Sausalito',
    place: 'Sausalito',
    lat: 37.8562,
    lng: -122.4775,
    stops: { GF: /^sausalito/i },
    toSf: true,
  },
  {
    id: 'tiburon',
    name: 'Tiburon',
    place: 'Tiburon',
    lat: 37.8727,
    lng: -122.4559,
    stops: { GF: /^tiburon/i },
    toSf: true,
  },
  {
    id: 'angelisland',
    name: 'Angel Island',
    place: 'Angel Island',
    lat: 37.8685,
    lng: -122.4349,
    stops: { GF: /^angel island/i },
  },
  {
    id: 'treasureisland',
    name: 'Treasure Island',
    place: 'Treasure Island',
    lat: 37.8167,
    lng: -122.3721,
    stops: { TF: /^treasure island/i },
    toSf: true,
  },
]

/**
 * Alameda's two SF terminals as one choice: Seaplane Lagoon runs on weekdays and Main St takes over
 * on weekends and holidays, so someone there wants whichever is open.
 */
const ALAMEDA = {
  id: 'alameda',
  name: 'Alameda',
  place: 'Alameda (Seaplane, or Main St when it’s closed)',
  /** In order of preference. */
  members: ['seaplane', 'mainst'],
}

export const terminal = (id: string) => TERMINALS.find((t) => t.id === id)

/** The actual terminals a choice stands for: itself, or the two in Alameda. */
export const membersOf = (id: string) => (id === ALAMEDA.id ? ALAMEDA.members : [id])

/** What can be chosen, for the card's picker. */
export const FERRY_CHOICES: { id: string; name: string; place: string }[] = [
  ALAMEDA,
  ...TERMINALS,
].map(({ id, name, place }) => ({ id, name, place }))

/** The terminal a feed's stop belongs to. */
export const terminalForStop = (operator: FerryOperator, stopName: string) =>
  TERMINALS.find((t) => t.stops[operator]?.test(stopName))?.id

/** Golden Gate's triangle boats call at both, but it names the stops "No Service to" each other. */
const NOT_SOLD = ['angelisland', 'tiburon']

/** The operator with both ends. No two share a pair, though several use the Ferry Building. */
export function operatorFor(from: string, to: string): FerryOperator | undefined {
  if (NOT_SOLD.includes(from) && NOT_SOLD.includes(to)) return undefined
  const operators = (id: string) => Object.keys(terminal(membersOf(id)[0])?.stops ?? {})
  return operators(from).find((op) => operators(to).includes(op)) as FerryOperator | undefined
}

export interface FerryTrip {
  from: string
  to: string
}

/** The closest terminal with boats to San Francisco. */
export const nearestFerryTerminal = (home: LatLng): LatLng & { id: string } =>
  TERMINALS.filter((t) => t.toSf).reduce((best, t) =>
    milesBetween(home, t) < milesBetween(home, best) ? t : best
  )

/** Until someone chooses: the nearest terminal to San Francisco, or from there to Oakland. */
export function defaultFerryTrip(home: LatLng): FerryTrip {
  const { id } = nearestFerryTerminal(home)
  if (id === 'sf') return { from: 'sf', to: 'oakland' }
  return { from: ALAMEDA.members.includes(id) ? ALAMEDA.id : id, to: 'sf' }
}

export function parseFerryTrip(v: unknown): FerryTrip | undefined {
  const { from, to } = (v && typeof v === 'object' ? v : {}) as { from?: unknown; to?: unknown }
  const known = (id: unknown): id is string => FERRY_CHOICES.some((c) => c.id === id)
  if (!known(from) || !known(to)) return undefined
  if (membersOf(from).some((id) => membersOf(to).includes(id))) return undefined
  return operatorFor(from, to) ? { from, to } : undefined
}
