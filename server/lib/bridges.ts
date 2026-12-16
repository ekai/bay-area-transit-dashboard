import { milesBetween, NEARBY_MI } from './geo.js'
import type { LatLng } from './settings.js'

/** The Bay Area's toll bridges, and how to tell that a 511 event is on one. */
interface Bridge {
  id: BridgeId
  name: string
  /** What 511 calls it in an event's text. */
  mentions: RegExp
  /** 511's name for its road ("I-80 E", "CA-92 W"), for events that don't mention the bridge. */
  road: RegExp
  /** The span and its approaches. */
  bounds: { minLat: number; maxLat: number; minLng: number; maxLng: number }
}

export const BRIDGE_IDS = [
  'bay',
  'golden-gate',
  'richmond',
  'san-mateo',
  'dumbarton',
  'carquinez',
  'benicia',
  'antioch',
] as const
export type BridgeId = (typeof BRIDGE_IDS)[number]

export const BRIDGES: Bridge[] = [
  {
    id: 'bay',
    name: 'Bay Bridge',
    mentions: /\b(bay bridge|sfobb|yerba buena|treasure island)\b/i,
    road: /\bI-?\s?80\b/i,
    /**
     * From the US-101 interchange in SF to the Oakland toll plaza and maze. Stops short of
     * Emeryville so East Shore incidents don't count as bridge delays.
     */
    bounds: { minLat: 37.765, maxLat: 37.835, minLng: -122.41, maxLng: -122.28 },
  },
  {
    id: 'golden-gate',
    name: 'Golden Gate Bridge',
    mentions: /\bgolden gate (bridge|br)\b/i,
    road: /\bUS-?\s?101\b/i,
    bounds: { minLat: 37.803, maxLat: 37.84, minLng: -122.49, maxLng: -122.465 },
  },
  {
    id: 'richmond',
    name: 'Richmond–San Rafael Bridge',
    mentions: /\brichmond[\s-]+san rafael\b/i,
    road: /\bI-?\s?580\b/i,
    bounds: { minLat: 37.925, maxLat: 37.95, minLng: -122.49, maxLng: -122.395 },
  },
  {
    id: 'san-mateo',
    name: 'San Mateo Bridge',
    mentions: /\bsan mateo([\s-]+hayward)? bridge\b/i,
    road: /\b(CA|SR)-?\s?92\b/i,
    bounds: { minLat: 37.565, maxLat: 37.63, minLng: -122.275, maxLng: -122.115 },
  },
  {
    id: 'dumbarton',
    name: 'Dumbarton Bridge',
    mentions: /\bdumbarton\b/i,
    road: /\b(CA|SR)-?\s?84\b/i,
    bounds: { minLat: 37.48, maxLat: 37.54, minLng: -122.15, maxLng: -122.06 },
  },
  {
    id: 'carquinez',
    name: 'Carquinez Bridge',
    mentions: /\b(carquinez|zampa)\b/i,
    road: /\bI-?\s?80\b/i,
    bounds: { minLat: 38.05, maxLat: 38.075, minLng: -122.235, maxLng: -122.215 },
  },
  {
    id: 'benicia',
    name: 'Benicia Bridge',
    mentions: /\bbenicia([\s-]+martinez)? bridge\b/i,
    road: /\bI-?\s?680\b/i,
    bounds: { minLat: 38.02, maxLat: 38.06, minLng: -122.135, maxLng: -122.1 },
  },
  {
    id: 'antioch',
    name: 'Antioch Bridge',
    mentions: /\bantioch bridge\b/i,
    road: /\b(CA|SR)-?\s?160\b/i,
    bounds: { minLat: 38.005, maxLat: 38.045, minLng: -121.765, maxLng: -121.735 },
  },
]

/** How far past the approaches (~2 mi) an event that names the bridge can still be about it. */
const MENTION_MARGIN = 0.03

const within = (p: LatLng, b: Bridge['bounds'], margin = 0) =>
  p.lat >= b.minLat - margin &&
  p.lat <= b.maxLat + margin &&
  p.lng >= b.minLng - margin &&
  p.lng <= b.maxLng + margin

/**
 * The bridges an event is on. 511 covers all nine counties, so a name needs to be near the bridge
 * (San Jose has a Yerba Buena Rd too) and a road needs to be on it (I-80 runs to Fairfield).
 */
export function bridgesFor(event: {
  text: string
  roads: string[]
  point: LatLng | null
}): BridgeId[] {
  const { text, roads, point } = event
  return BRIDGES.filter(
    (b) =>
      (b.mentions.test(text) && (!point || within(point, b.bounds, MENTION_MARGIN))) ||
      (point !== null && within(point, b.bounds) && roads.some((r) => b.road.test(r)))
  ).map((b) => b.id)
}

export interface RoadWatch {
  bridges: BridgeId[]
  /** The Webster and Posey tubes between Alameda and Oakland. */
  tubes: boolean
}

/** Between the tubes' two ends. */
const TUBES: LatLng = { lat: 37.792, lng: -122.277 }
const TUBES_NEAR_MI = 4

/** Until someone chooses: the closest bridge, if any is near, and the tubes for homes near them. */
export function defaultRoadWatch(home: LatLng): RoadWatch {
  const distance = ({ bounds: b }: Bridge) =>
    milesBetween(home, { lat: (b.minLat + b.maxLat) / 2, lng: (b.minLng + b.maxLng) / 2 })
  const nearest = BRIDGES.reduce((best, b) => (distance(b) < distance(best) ? b : best))
  return {
    bridges: distance(nearest) <= NEARBY_MI ? [nearest.id] : [],
    tubes: milesBetween(home, TUBES) < TUBES_NEAR_MI,
  }
}

export function parseRoadWatch(v: unknown): RoadWatch | undefined {
  const { bridges, tubes } = (v && typeof v === 'object' ? v : {}) as {
    bridges?: unknown
    tubes?: unknown
  }
  if (!Array.isArray(bridges) || typeof tubes !== 'boolean') return undefined
  return { bridges: BRIDGE_IDS.filter((id) => bridges.includes(id)), tubes }
}
