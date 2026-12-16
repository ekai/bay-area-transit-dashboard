import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

/**
 * Esri's Dark Gray Canvas, shared by the dashboard's Leaflet maps: free for non-commercial use with
 * attribution, and no key. (CARTO's dark tiles now answer every keyless request with an "API key
 * required" image.) Labels are a separate layer, drawn above shapes and routes so place names stay
 * readable through them.
 */
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas'
const BASE_TILES = `${ESRI}/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}`
const LABEL_TILES = `${ESRI}/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}`
const TILE_ATTRIBUTION = 'Esri, HERE, Garmin, &copy; OpenStreetMap contributors'
/** The canvas has detail through zoom 16 in North America. */
export const BASEMAP_MAX_ZOOM = 16

/**
 * A map with the dark basemap. Leaflet keeps the previous zoom level's tiles on screen until every
 * new tile counts as shown, and the label layer is transparent, so any lag doubles every place
 * name (oversized copies from the old level). Hence whole zoom levels only — fractional ones keep
 * a neighbouring level indefinitely — and no tile fade-in, which only marks a tile shown after its
 * fade animation has run and could leave the old level up for good.
 */
export function createDarkMap(el: HTMLElement, options: L.MapOptions = {}): L.Map {
  const map = L.map(el, {
    zoomSnap: 1,
    fadeAnimation: false,
    maxZoom: BASEMAP_MAX_ZOOM,
    ...options,
  })
  L.tileLayer(BASE_TILES, { maxZoom: BASEMAP_MAX_ZOOM, attribution: TILE_ATTRIBUTION }).addTo(map)
  map.createPane('labels')
  const labelPane = map.getPane('labels')
  if (labelPane) {
    /** Above shapes and lines (400) and below markers (600); clicks fall through to the shapes. */
    labelPane.style.zIndex = '450'
    labelPane.style.pointerEvents = 'none'
  }
  L.tileLayer(LABEL_TILES, { maxZoom: BASEMAP_MAX_ZOOM, pane: 'labels' }).addTo(map)
  map.attributionControl.setPrefix(false)
  return map
}
