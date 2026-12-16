import type { LatLng } from './settings.js'

/** Straight-line miles; plenty for "what's nearest" across a region this size. */
export const milesBetween = (a: LatLng, b: LatLng) =>
  69 * Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos((a.lat * Math.PI) / 180))

/**
 * As far as someone might go to a station, terminal or bridge. Past this, one that merely happens
 * to be the closest isn't theirs: San Jose's nearest ferry leaves from San Francisco.
 */
export const NEARBY_MI = 15
