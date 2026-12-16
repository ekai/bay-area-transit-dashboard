import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import { createDarkMap } from '../lib/basemap'

/**
 * The National Weather Service's NEXRAD mosaic, as tiles from the Iowa Environmental Mesonet: free,
 * keyless, updated every 5 minutes, and sharp at Bay Area zoom levels (RainViewer's free tiles stop
 * at a regional zoom). It covers the lower 48 states only.
 */
const IEM = 'https://mesonet.agron.iastate.edu'
/** Minutes before the latest scan, oldest first: an hour's loop in six frames. */
const OFFSETS = [50, 40, 30, 20, 10, 0]
const FRAME_MS = 600
/** Lingers on the newest frame so "now" is easy to read before the loop restarts. */
const HOLD_LATEST_MS = 2000
/** IEM publishes a new mosaic every 5 minutes. */
const REFRESH_MS = 5 * 60 * 1000
const RADAR_OPACITY = 0.75
const CONUS = { s: 24, n: 50, w: -125, e: -66 }
/** IEM's reflectivity colors, light to heavy, for the legend. */
const LEGEND =
  'linear-gradient(to right, #04e9e7, #019ff4, #0300f4, #02fd02, #01c501, #008e00, #fdf802, #e5bc00, #fd9500, #fd0000, #bc0000, #f800fd)'

export const radarCovers = (lat: number, lon: number) =>
  lat >= CONUS.s && lat <= CONUS.n && lon >= CONUS.w && lon <= CONUS.e

const layerName = (offset: number) =>
  offset === 0 ? 'nexrad-n0q-900913' : `nexrad-n0q-900913-m${String(offset).padStart(2, '0')}m`

/** When the newest mosaic was scanned, as epoch ms; null when IEM can't be reached. */
async function latestScan(): Promise<number | null> {
  try {
    const r = await fetch(`${IEM}/data/gis/images/4326/USCOMP/n0q_0.json`, { cache: 'no-store' })
    const body = (await r.json()) as { meta?: { valid?: string } }
    const at = Date.parse(body.meta?.valid ?? '')
    return Number.isFinite(at) ? at : null
  } catch {
    return null
  }
}

const clock = (ms: number) =>
  new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

interface Props {
  lat: number
  lon: number
  /** The place's name, for the dot's tooltip. */
  label: string
}

/** A looping hour of radar around the Weather card's place. */
export default function RadarMap({ lat, lon, label }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<L.Map | null>(null)
  const layersRef = useRef<L.TileLayer[]>([])
  const dotRef = useRef<L.CircleMarker | null>(null)
  const [scan, setScan] = useState<number | null>(null)
  const [failed, setFailed] = useState(false)
  const [frame, setFrame] = useState(OFFSETS.length - 1)
  const [playing, setPlaying] = useState(true)
  const [expanded, setExpanded] = useState(false)
  /** For the map's click handler, which is bound once per map. */
  const expandedRef = useRef(false)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const map = createDarkMap(el, {
      minZoom: 5,
      /** The mosaic is ~1 km per pixel; closer than this is just bigger squares. */
      maxZoom: 11,
      /** Inline, a wheel or one-finger drag must still scroll the page. */
      scrollWheelZoom: false,
      dragging: !L.Browser.mobile,
    })
    map.setView([lat, lon], 8, { animate: false })
    /** Above the basemap, below the place-name labels (450) so towns stay readable through rain. */
    map.createPane('radar').style.zIndex = '350'
    dotRef.current = L.circleMarker([lat, lon], {
      radius: 6,
      color: '#0f172a',
      weight: 2,
      fillColor: '#38bdf8',
      fillOpacity: 1,
    }).addTo(map)
    /** Leaflet fires no click after a drag, so panning the inline map doesn't open it. */
    map.on('click', () => {
      if (!expandedRef.current) setExpanded(true)
    })
    mapRef.current = map
    return () => {
      map.remove()
      mapRef.current = null
      dotRef.current = null
      layersRef.current = []
    }
  }, [lat, lon])

  useEffect(() => {
    dotRef.current?.unbindTooltip().bindTooltip(label, { direction: 'top', className: 'map-tip' })
  }, [label, lat, lon])

  useEffect(() => {
    let current = true
    const load = async () => {
      const at = await latestScan()
      if (!current) return
      setFailed(at === null)
      /** Only a newer scan rebuilds the layers; the same one would just reload every tile. */
      if (at !== null) setScan((prev) => (prev === at ? prev : at))
    }
    void load()
    const id = setInterval(load, REFRESH_MS)
    return () => {
      current = false
      clearInterval(id)
    }
  }, [])

  /**
   * One layer per frame, all loading at once so playback never waits on the network; only the
   * shown frame is visible. The scan time in each URL keeps a browser from mixing in tiles it
   * cached from the previous mosaic.
   */
  useEffect(() => {
    const map = mapRef.current
    if (!map || scan === null) return
    const layers = OFFSETS.map((offset) =>
      L.tileLayer(
        `${IEM}/cache/tile.py/1.0.0/${layerName(offset)}/{z}/{x}/{y}.png?_=${scan / 1000}`,
        {
          pane: 'radar',
          opacity: 0,
          maxZoom: 11,
          attribution:
            'Radar: NWS NEXRAD via <a href="https://mesonet.agron.iastate.edu/" target="_blank" rel="noopener noreferrer">IEM</a>',
        }
      ).addTo(map)
    )
    layersRef.current = layers
    return () => {
      for (const layer of layers) layer.remove()
    }
  }, [scan, lat, lon])

  useEffect(() => {
    layersRef.current.forEach((layer, i) => layer.setOpacity(i === frame ? RADAR_OPACITY : 0))
  }, [frame, scan, lat, lon])

  useEffect(() => {
    if (!playing || scan === null) return
    const last = OFFSETS.length - 1
    const id = setTimeout(
      () => setFrame((f) => (f >= last ? 0 : f + 1)),
      frame === last ? HOLD_LATEST_MS : FRAME_MS
    )
    return () => clearTimeout(id)
  }, [playing, frame, scan])

  /** Full screen: resize the map, hand it the wheel and drag, and let Escape close it. */
  useEffect(() => {
    expandedRef.current = expanded
    const map = mapRef.current
    if (!map) return
    /** Keeps the center where it was, so the place stays in the middle at the new size. */
    map.invalidateSize()
    map.getContainer().style.cursor = expanded ? '' : 'zoom-in'
    if (expanded) {
      map.scrollWheelZoom.enable()
      map.dragging.enable()
    } else {
      map.scrollWheelZoom.disable()
      if (L.Browser.mobile) map.dragging.disable()
    }
    if (!expanded) return
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setExpanded(false)
    }
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prevOverflow
      window.removeEventListener('keydown', onKey)
    }
  }, [expanded, lat, lon])

  const shownAt = scan === null ? null : scan - OFFSETS[frame] * 60_000
  const isLatest = frame === OFFSETS.length - 1

  return (
    <div
      className={
        expanded
          ? 'safe-area-pad [--safe-pad:0.75rem] sm:[--safe-pad:1.25rem] fixed inset-0 z-50 flex flex-col gap-2 bg-slate-950'
          : 'space-y-2'
      }
      role={expanded ? 'dialog' : undefined}
      aria-modal={expanded || undefined}
      aria-label={expanded ? 'Radar map' : undefined}
    >
      {expanded && (
        <p className="text-sm font-semibold text-slate-200">🌧️ Radar · {label} · past hour</p>
      )}
      <div className={`relative ${expanded ? 'min-h-0 flex-1' : 'h-56'}`}>
        {/**
         * z-0 makes a stacking context, so Leaflet's own z-indexes stay under the buttons and page
         * modals. Size classes live on wrappers: a React className change on Leaflet's element
         * would wipe the classes Leaflet adds to it.
         */}
        <div className="relative z-0 h-full w-full overflow-hidden rounded-lg bg-slate-900 ring-1 ring-slate-700">
          <div ref={containerRef} className="h-full w-full" />
        </div>
        {failed && scan === null && (
          <p className="pointer-events-none absolute inset-x-0 top-2 z-10 mx-auto w-fit rounded bg-slate-900/90 px-2 py-1 text-xs text-amber-400">
            Radar unavailable right now
          </p>
        )}
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="absolute right-2 top-2 z-10 rounded bg-slate-900/85 px-2 py-1 text-xs font-medium text-slate-200 shadow ring-1 ring-slate-600 hover:bg-slate-800"
          aria-label={expanded ? 'Close full screen radar' : 'Show radar full screen'}
        >
          {expanded ? '✕ Close' : '⤢ Full screen'}
        </button>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setPlaying((p) => !p)}
          disabled={scan === null}
          className="w-8 shrink-0 rounded bg-slate-700/70 py-0.5 text-sm text-slate-200 hover:bg-slate-700 disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/60"
          aria-label={playing ? 'Pause radar loop' : 'Play radar loop'}
        >
          {playing ? '❚❚' : '▶'}
        </button>
        <input
          type="range"
          min={0}
          max={OFFSETS.length - 1}
          step={1}
          value={frame}
          disabled={scan === null}
          onChange={(e) => {
            setPlaying(false)
            setFrame(Number(e.target.value))
          }}
          className="min-w-0 flex-1 accent-sky-500"
          aria-label="Radar time"
          aria-valuetext={shownAt === null ? undefined : clock(shownAt)}
        />
        <span className="w-[7.25rem] shrink-0 whitespace-nowrap text-right text-xs tabular-nums text-slate-300">
          {shownAt === null ? '—' : clock(shownAt)}
          {isLatest && shownAt !== null && <span className="text-slate-500"> · latest</span>}
        </span>
      </div>
      <div className="flex items-center gap-2 text-[10px] text-slate-500">
        <span>Light</span>
        <span aria-hidden className="h-1.5 flex-1 rounded-full" style={{ background: LEGEND }} />
        <span>Heavy</span>
      </div>
    </div>
  )
}
