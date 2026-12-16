import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import { createDarkMap } from '../lib/basemap'

/** Shape of GET /api/traffic/route. */
interface DrivingRoute {
  summary: string
  distanceMeters: number
  /** Typical time, without live traffic. */
  durationMin: number
  /** [lat, lng] points. */
  path: [number, number][]
}
/** A 511 event along one or more of the routes. */
interface RouteIncident {
  id: string
  lat: number
  lng: number
  type: string
  severity: string
  headline: string
  /** Indexes of the routes it's on. */
  routes: number[]
}
/** A camera along one or more of the routes, from OpenStreetMap. */
interface RoadCamera {
  id: number
  lat: number
  lng: number
  operator?: string
  /** Compass point it faces, when mapped. */
  facing?: string
  /** Degrees clockwise from north; more than one for a multi-lens mount. */
  bearings?: number[]
  routes: number[]
}
/** Speed and red-light enforcement cameras share a map tag. */
interface SpeedCamera extends RoadCamera {
  kind: 'speed' | 'red-light'
  /** The limit it enforces, when mapped: "25 mph". */
  maxspeed?: string
}
interface CameraData {
  /** Flock license-plate cameras. */
  cameras?: RoadCamera[]
  speedCameras?: SpeedCamera[]
  note?: string
  error?: string
}
interface RouteData {
  routes: DrivingRoute[]
  incidents?: RouteIncident[]
  error?: string
}

/** Same colors as the card's small map: start in sky blue, end in orange. */
const START_COLOR = '#38bdf8'
const END_COLOR = '#f97316'
const ROUTE_COLOR = '#38bdf8'
const ALT_COLOR = '#94a3b8'

const INCIDENT_KINDS: Record<string, { icon: string; label: string }> = {
  CONSTRUCTION: { icon: '🚧', label: 'Construction' },
  INCIDENT: { icon: '⚠️', label: 'Incident' },
  SPECIAL_EVENT: { icon: '🎟️', label: 'Special event' },
  ROAD_CONDITION: { icon: '🌧️', label: 'Road condition' },
  WEATHER_CONDITION: { icon: '🌧️', label: 'Weather' },
}
const FLOCK_COLOR = '#c084fc'
const SPEED_COLOR = '#f472b6'
/** Per device, like the card's other choices; each on unless turned off. */
const FLOCK_KEY = 'showFlockCameras'
const SPEED_KEY = 'showSpeedCameras'

function loadToggle(key: string): boolean {
  try {
    return localStorage.getItem(key) !== '0'
  } catch {
    return true
  }
}

function saveToggle(key: string, on: boolean) {
  try {
    localStorage.setItem(key, on ? '1' : '0')
  } catch {
    /** Storage disabled — the choice still holds while the map is open. */
  }
}

/** Wedge for each way a camera looks; the SVG's "up" is north, so it rotates by the bearing. */
const CAMERA_ICON_PX = 44
/** A 60° wedge, 20px long, pointing up from the dot. */
const CONE = 'M0 0 L-10 -17.3 A20 20 0 0 1 10 -17.3 Z'

/** Flock cameras center on a dot, speed cameras on a square, so the two read apart at a glance. */
function cameraIcon(c: RoadCamera, color: string, center: 'dot' | 'square'): L.DivIcon {
  const cones = (c.bearings ?? [])
    .map(
      (b) =>
        `<path d="${CONE}" transform="rotate(${b})" fill="${color}" fill-opacity="0.55" stroke="${color}" stroke-width="1.25" />`
    )
    .join('')
  const mark =
    center === 'dot'
      ? `<circle r="4.5" fill="${color}" stroke="#0f172a" stroke-width="1.5" />`
      : `<rect x="-5" y="-5" width="10" height="10" rx="2" fill="${color}" stroke="#0f172a" stroke-width="1.5" />`
  const half = CAMERA_ICON_PX / 2
  return L.divIcon({
    className: '',
    iconSize: [CAMERA_ICON_PX, CAMERA_ICON_PX],
    iconAnchor: [half, half],
    html: `<svg width="${CAMERA_ICON_PX}" height="${CAMERA_ICON_PX}" viewBox="${-half} ${-half} ${CAMERA_ICON_PX} ${CAMERA_ICON_PX}" aria-hidden="true">${cones}${mark}</svg>`,
  })
}

const speedTitle = (c: SpeedCamera) =>
  c.kind === 'red-light'
    ? 'Red-light camera'
    : `Speed camera${c.maxspeed ? ` · ${c.maxspeed}` : ''}`

function cameraTip(heading: string, c: RoadCamera): HTMLElement {
  const el = document.createElement('div')
  const title = document.createElement('div')
  title.style.fontWeight = '600'
  title.textContent = heading
  el.append(title)
  const detail = [c.operator, c.facing && `faces ${c.facing}`].filter(Boolean).join(' · ')
  if (detail) {
    const body = document.createElement('div')
    body.textContent = detail
    el.append(body)
  }
  return el
}

const incidentKind = (type: string) => INCIDENT_KINDS[type] ?? INCIDENT_KINDS.INCIDENT
const isMajor = (i: RouteIncident) => /major|severe/i.test(i.severity)

function incidentIcon(i: RouteIncident): L.DivIcon {
  return L.divIcon({
    className: '',
    iconSize: [26, 26],
    iconAnchor: [13, 13],
    html: `<div class="route-incident${isMajor(i) ? ' major' : ''}">${incidentKind(i.type).icon}</div>`,
  })
}

/** Built as DOM text rather than HTML: the headline comes from 511. */
function incidentTip(i: RouteIncident): HTMLElement {
  const el = document.createElement('div')
  const title = document.createElement('div')
  title.style.fontWeight = '600'
  title.textContent = `${incidentKind(i.type).label}${isMajor(i) ? ` · ${i.severity}` : ''}`
  const body = document.createElement('div')
  body.textContent = i.headline
  el.append(title, body)
  return el
}

const miles = (m: number) => `${(m / 1609.344).toFixed(1)} mi`
const minutes = (r: DrivingRoute) => r.durationMin

interface Props {
  /** Query string for /api/traffic/route — the same direction and destination as the card. */
  query: string
  fromLabel: string
  toLabel: string
  onReverse: () => void
  onClose: () => void
}

/** A legend chip that shows or hides one kind of camera, with how many are on the route. */
function CameraToggle({
  noun,
  color,
  count,
  data,
  shown,
  about,
  onToggle,
}: {
  noun: string
  color: string
  /** Undefined until the cameras have loaded, or when they couldn't be. */
  count: number | undefined
  data: CameraData | null
  shown: boolean
  about: string
  onToggle: () => void
}) {
  const ready = count !== undefined
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={!ready}
      aria-pressed={shown}
      title={data?.error ?? data?.note ?? about}
      className={`flex items-center gap-1 rounded-full px-2 py-0.5 ring-1 transition-colors disabled:cursor-default ${
        shown && ready ? 'text-slate-200' : 'text-slate-500 ring-slate-700'
      }`}
      style={shown && ready ? { boxShadow: `inset 0 0 0 1px ${color}99` } : undefined}
    >
      <span
        aria-hidden
        className="inline-block h-2 w-2 rounded-full"
        style={{ backgroundColor: shown ? color : '#64748b' }}
      />
      {!ready
        ? data
          ? 'Cameras unavailable'
          : 'Finding cameras…'
        : `${count} ${noun}${count === 1 ? '' : 's'}${shown ? '' : ' (hidden)'}`}
    </button>
  )
}

/**
 * The Traffic card's map, enlarged: a full-window overlay with the chosen route colored by traffic
 * (green moving, orange slow, red jammed) and Google's alternatives in gray, plus markers for the
 * 511 incidents along it. Tapping an alternative (on the map or in the list) highlights it.
 */
export default function TrafficRouteMap({ query, fromLabel, toLabel, onReverse, onClose }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<L.Map | null>(null)
  /** Keyed by the query it answers, so a stale response can't show under a new direction. */
  const [result, setResult] = useState<{ query: string; data: RouteData } | null>(null)
  const [selected, setSelected] = useState(0)
  const data = result?.query === query ? result.data : null
  /** The incident markers on the map, so the list below can open one. */
  const markersRef = useRef(new Map<string, L.Marker>())
  const [cameraResult, setCameraResult] = useState<{ query: string; data: CameraData } | null>(null)
  const cameraData = cameraResult?.query === query ? cameraResult.data : null
  const [showFlock, setShowFlock] = useState(() => loadToggle(FLOCK_KEY))
  const [showSpeed, setShowSpeed] = useState(() => loadToggle(SPEED_KEY))

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const map = createDarkMap(el, { minZoom: 8 })
    map.setView([37.77, -122.33], 11)
    /** Above the route lines (overlay pane, 400) even as they're redrawn; below incident markers. */
    map.createPane('cameras').style.zIndex = '450'
    mapRef.current = map
    return () => {
      map.remove()
      mapRef.current = null
    }
  }, [])

  useEffect(() => {
    let current = true
    fetch(`/api/traffic/route${query ? `?${query}` : ''}`)
      .then(async (r) => {
        const body = (await r.json()) as RouteData
        return r.ok ? body : { routes: [], error: body.error }
      })
      .catch(() => ({
        routes: [],
        error: 'Could not reach the dashboard server',
      }))
      .then((body) => {
        if (!current) return
        setSelected(0)
        setResult({ query, data: body })
      })
    return () => {
      current = false
    }
  }, [query])

  /** Cameras come separately: the lookup can take half a minute when it isn't cached. */
  useEffect(() => {
    let current = true
    fetch(`/api/traffic/cameras${query ? `?${query}` : ''}`)
      .then(async (r) => {
        const body = (await r.json()) as CameraData
        return r.ok ? body : { error: body.error ?? 'Cameras unavailable' }
      })
      .catch(() => ({ error: 'Cameras unavailable' }))
      .then((body) => {
        if (current) setCameraResult({ query, data: body })
      })
    return () => {
      current = false
    }
  }, [query])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !cameraData) return
    const layer = L.layerGroup().addTo(map)
    /** A mark with a cone toward each way it looks; just the mark when that isn't mapped. */
    const place = (cam: RoadCamera, icon: L.DivIcon, heading: string) => {
      if (!cam.routes.includes(selected)) return
      const marker = L.marker([cam.lat, cam.lng], { pane: 'cameras', icon })
        .bindTooltip(cameraTip(heading, cam), { direction: 'top', className: 'map-tip route-tip' })
        .on('click', () => marker.openTooltip())
        .addTo(layer)
    }
    if (showFlock) {
      for (const cam of cameraData.cameras ?? []) {
        place(cam, cameraIcon(cam, FLOCK_COLOR, 'dot'), 'Flock license-plate camera')
      }
    }
    if (showSpeed) {
      for (const cam of cameraData.speedCameras ?? []) {
        place(cam, cameraIcon(cam, SPEED_COLOR, 'square'), speedTitle(cam))
      }
    }
    return () => {
      layer.remove()
    }
  }, [cameraData, selected, showFlock, showSpeed])

  /**
   * Fit the view once per answer, not on every selection change. Modest padding: zoom is whole
   * levels, and 40px tipped a phone-width map a full level further out than it needed.
   */
  useEffect(() => {
    const map = mapRef.current
    const points = data?.routes.flatMap((r) => r.path) ?? []
    if (!map || points.length === 0) return
    map.fitBounds(L.latLngBounds(points), { padding: [24, 24] })
  }, [data])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !data || data.routes.length === 0) return
    const layer = L.layerGroup().addTo(map)
    /** Alternatives underneath, the highlighted route on top with a dark casing for contrast. */
    data.routes.forEach((r, i) => {
      if (i === selected) return
      L.polyline(r.path, { color: ALT_COLOR, weight: 5, opacity: 0.55 })
        .bindTooltip(`${minutes(r)} min · ${r.summary}`, { sticky: true, className: 'map-tip' })
        .on('click', () => setSelected(i))
        .addTo(layer)
    })
    const route = data.routes[selected] ?? data.routes[0]
    L.polyline(route.path, { color: '#0f172a', weight: 9, opacity: 0.9, interactive: false }).addTo(
      layer
    )
    L.polyline(route.path, { color: ROUTE_COLOR, weight: 5, interactive: false }).addTo(layer)
    const start = route.path[0]
    const end = route.path[route.path.length - 1]
    const pin = (at: [number, number], color: string, label: string) =>
      L.circleMarker(at, {
        radius: 8,
        color: '#0f172a',
        weight: 3,
        fillColor: color,
        fillOpacity: 1,
      })
        .bindTooltip(label, { direction: 'top', className: 'map-tip' })
        .addTo(layer)
    pin(start, START_COLOR, fromLabel)
    pin(end, END_COLOR, toLabel)
    const markers = markersRef.current
    markers.clear()
    for (const inc of data.incidents ?? []) {
      if (!inc.routes.includes(selected)) continue
      const marker = L.marker([inc.lat, inc.lng], { icon: incidentIcon(inc), zIndexOffset: 500 })
        .bindTooltip(incidentTip(inc), {
          direction: 'top',
          offset: [0, -12],
          className: 'map-tip route-tip',
        })
        /** Touch has no hover: a tap opens the description. */
        .on('click', () => marker.openTooltip())
        .addTo(layer)
      markers.set(inc.id, marker)
    }
    return () => {
      markers.clear()
      layer.remove()
    }
  }, [data, selected, fromLabel, toLabel])

  /** Escape closes; the page behind mustn't scroll while the overlay is up. */
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose()
    }
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  const fastest = data?.routes[0]
  const incidents = (data?.incidents ?? []).filter((i) => i.routes.includes(selected))
  const onRoute = (list?: RoadCamera[]) => list?.filter((c) => c.routes.includes(selected)).length
  const flockCount = onRoute(cameraData?.cameras)
  const speedCount = onRoute(cameraData?.speedCameras)
  const anyCameras = (showFlock && !!flockCount) || (showSpeed && !!speedCount)

  /** From the list: center that marker and show its description. */
  const showIncident = (id: string) => {
    const marker = markersRef.current.get(id)
    const map = mapRef.current
    if (!marker || !map) return
    map.setView(marker.getLatLng(), Math.max(map.getZoom(), 13))
    marker.openTooltip()
  }
  const button =
    'rounded bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 ring-1 ring-slate-600 hover:bg-slate-700'

  return (
    <div
      className="safe-area-pad [--safe-pad:0.75rem] sm:[--safe-pad:1.25rem] fixed inset-0 z-50 flex flex-col bg-slate-950"
      role="dialog"
      aria-modal="true"
      aria-label={`Route from ${fromLabel} to ${toLabel}`}
    >
      <div className="mb-2 flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-200">
          🚗 {fromLabel} → {toLabel}
        </p>
        <button type="button" onClick={onReverse} className={button}>
          ⇄ Reverse
        </button>
        <button type="button" onClick={onClose} className={button} aria-label="Close route map">
          ✕ Close
        </button>
      </div>

      {/** z-0 keeps Leaflet's own z-indexes inside this box. */}
      <div className="relative z-0 min-h-0 flex-1 overflow-hidden rounded-lg border border-slate-700/60 bg-slate-900">
        <div ref={containerRef} className="h-full w-full" />
        {!data && (
          <p className="absolute inset-x-0 top-3 z-[1000] text-center text-sm text-slate-400">
            Finding routes…
          </p>
        )}
        {data?.error && (
          <p className="absolute inset-x-0 top-3 z-[1000] text-center text-sm text-amber-400">
            {data.error}
          </p>
        )}
      </div>

      {data && data.routes.length > 0 && (
        <div className="mt-2 space-y-1.5">
          <ul className="flex flex-wrap gap-1.5">
            {data.routes.map((r, i) => (
              <li key={i}>
                <button
                  type="button"
                  onClick={() => setSelected(i)}
                  aria-pressed={i === selected}
                  className={`rounded-lg px-3 py-1.5 text-left text-xs ring-1 transition-colors ${
                    i === selected
                      ? 'bg-sky-500/20 text-sky-200 ring-sky-500/60'
                      : 'bg-slate-800/70 text-slate-300 ring-slate-700 hover:bg-slate-800'
                  }`}
                >
                  <span className="font-semibold">{minutes(r)} min</span>
                  {fastest && i > 0 && minutes(r) > minutes(fastest) && (
                    <span className="text-slate-400"> (+{minutes(r) - minutes(fastest)})</span>
                  )}
                  <span className="text-slate-400">
                    {' '}
                    · {r.summary} · {miles(r.distanceMeters)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {incidents.length > 0 && (
            <ul className="max-h-24 space-y-0.5 overflow-y-auto">
              {incidents.map((i) => (
                <li key={i.id}>
                  <button
                    type="button"
                    onClick={() => showIncident(i.id)}
                    className="flex w-full items-baseline gap-1.5 rounded px-1 py-0.5 text-left text-xs text-slate-300 hover:bg-slate-800"
                  >
                    <span aria-hidden>{incidentKind(i.type).icon}</span>
                    <span className="min-w-0 flex-1 truncate">{i.headline}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
            <CameraToggle
              noun="Flock camera"
              color={FLOCK_COLOR}
              count={flockCount}
              data={cameraData}
              shown={showFlock}
              about="Flock license-plate cameras mapped in OpenStreetMap; crowdsourced, so some may be missing"
              onToggle={() => {
                saveToggle(FLOCK_KEY, !showFlock)
                setShowFlock(!showFlock)
              }}
            />
            <CameraToggle
              noun="speed camera"
              color={SPEED_COLOR}
              count={speedCount}
              data={cameraData}
              shown={showSpeed}
              about="Speed and red-light cameras mapped in OpenStreetMap; crowdsourced, so some may be missing"
              onToggle={() => {
                saveToggle(SPEED_KEY, !showSpeed)
                setShowSpeed(!showSpeed)
              }}
            />
            <span>
              Typical times, without live traffic (OSRM).
              {data.incidents && ' Incidents from 511.'}
              {anyCameras ? ' Cameras © OpenStreetMap contributors.' : ''}
            </span>
          </p>
        </div>
      )}
    </div>
  )
}
