import { useEffect, useRef, useState } from 'react'
import type { TrafficData, TrafficDestination } from '../App'
import LiveCam from './LiveCam'
import Card from './Card'
import AlertBox from './AlertBox'
import TrafficMapView from './TrafficMapView'
import TrafficRouteMap from './TrafficRouteMap'
import IconButton from './IconButton'
import NeedsKey from './NeedsKey'
import RoadPicker from './RoadPicker'
import { namePlace } from '../lib/places'

/**
 * The commute destination, click-to-edit. A typed address is geocoded before it's accepted, so a
 * typo gets an inline error rather than pointing the card somewhere wrong; blank goes back to the
 * household's own destination, if it has one.
 */
function DestinationEditor({
  label,
  isDefault,
  defaultLabel,
  onChange,
}: {
  /** Empty when no destination has been chosen. */
  label: string
  isDefault: boolean
  defaultLabel?: string
  onChange: (next: TrafficDestination | null) => void
}) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const [looking, setLooking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!editing) return
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [editing])

  const close = () => {
    setEditing(false)
    setError(null)
  }

  const submit = async () => {
    const q = value.trim()
    if (!q) {
      if (!isDefault) onChange(null)
      close()
      return
    }
    if (q === label) {
      close()
      return
    }
    setLooking(true)
    setError(null)
    try {
      const r = await fetch(`/api/traffic/geocode?q=${encodeURIComponent(q)}`)
      const body = (await r.json()) as Partial<TrafficDestination> & { error?: string }
      if (!r.ok || typeof body.lat !== 'number' || typeof body.lng !== 'number') {
        setError(body.error ?? 'Couldn’t find that address')
        return
      }
      onChange({ ...namePlace(q, body.label ?? q), lat: body.lat, lng: body.lng })
      close()
    } catch {
      setError('Could not reach the dashboard server')
    } finally {
      setLooking(false)
    }
  }

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => {
          setValue(label)
          setEditing(true)
        }}
        className="underline decoration-slate-500 decoration-dotted underline-offset-2 hover:text-sky-400 focus:outline-none focus:text-sky-400"
        title="Click to change destination"
      >
        {label || 'choose a destination'}
      </button>
    )
  }

  return (
    <form
      className="mt-1 space-y-1"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <div className="flex gap-2">
        <input
          ref={inputRef}
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              close()
            }
          }}
          disabled={looking}
          placeholder="Address or place"
          aria-label="Destination address"
          maxLength={200}
          className="min-w-0 flex-1 rounded border border-sky-500 bg-slate-700 px-2 py-1 text-sm text-slate-100 focus:outline-none disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={looking}
          className="rounded bg-sky-600 px-2 py-1 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-60"
        >
          {looking ? 'Finding…' : 'Set'}
        </button>
        <button
          type="button"
          onClick={close}
          className="rounded px-2 py-1 text-xs text-slate-400 hover:text-slate-200"
        >
          Cancel
        </button>
      </div>
      {error ? (
        <p className="text-xs text-amber-400">{error}</p>
      ) : (
        <p className="text-xs text-slate-500">
          {isDefault
            ? 'Enter an address or place'
            : defaultLabel
              ? `Leave blank to go back to ${defaultLabel}`
              : 'Leave blank to clear it'}
        </p>
      )}
    </form>
  )
}

interface Props {
  data: TrafficData | null
  destination: TrafficDestination | null
  onDestinationChange: (next: TrafficDestination | null) => void
  /** The watched bridges were changed: the card needs new data. */
  onRoadsChosen: () => void
}

/**
 * The commute, then the live cam underneath. The cam doesn't depend on the traffic data, so it
 * shows while that loads or if it fails.
 */
export default function TrafficCard(props: Props) {
  return (
    <Card title="Traffic" icon="🚗">
      <div className="space-y-4">
        <CommuteDetails {...props} />
        <LiveCam tubes={props.data?.tubes} />
      </div>
    </Card>
  )
}

function CommuteDetails({ data, destination, onDestinationChange, onRoadsChosen }: Props) {
  const [pickingRoads, setPickingRoads] = useState(false)
  const [showReverse, setShowReverse] = useState(false)
  const [tunnelAdvisoriesOpen, setTunnelAdvisoriesOpen] = useState(false)
  const [routeOpen, setRouteOpen] = useState(false)
  if (!data) {
    return <div className="animate-pulse h-24 bg-slate-700/50 rounded" />
  }

  if (data.error) {
    return <p className="text-amber-400">{data.error}</p>
  }

  const drivingTime = data.drivingTime
  const reverseDrivingTime = data.reverseDrivingTime
  const bridges = data.bridges ?? []
  const tubes = data.tubes ?? false
  const watched = [...bridges.map((b) => b.name), ...(tubes ? ['Webster/Posey tubes'] : [])]
  const quiet = bridges.every((b) => b.delays.length === 0)
  const websterPoseyClosures = data.websterPoseyClosures ?? []
  const caltransTunnelAdvisories = data.caltransTunnelAdvisories ?? []
  const mapMode = data.mapMode ?? 'none'
  const has511Token = data.has511Token ?? false
  /** Interactive needs a browser-restricted key; static is proxied server-side with no key exposed. */
  const interactiveKey = mapMode === 'interactive' ? data.googleMapsKey : undefined
  const { home, commute } = data
  /** This device's own destination, else the household's; a new copy may have neither. */
  const dest = destination ?? commute ?? null
  const showMap = !!home && !!dest && (!!interactiveKey || mapMode === 'static')
  const town = home?.town ?? 'Home'
  const homeLabel = home?.label ?? town
  const destLabel = dest?.label ?? ''
  const destAddress = dest?.address
  /** The name and the address together, for the large map, where there's room. */
  const destFull = destAddress ? `${destLabel} · ${destAddress}` : destLabel
  /** The address without its city, for the compact badge on the map. */
  const destShort = destLabel.split(',')[0]
  const mapParams = new URLSearchParams()
  if (showReverse) mapParams.set('direction', 'reverse')
  if (destination) mapParams.set('dest', `${destination.lat},${destination.lng}`)
  const mapQuery = mapParams.toString()
  /** The server knows the household's own points; `v` keeps the browser's copy from outliving them. */
  const mapImage = new URLSearchParams(mapParams)
  if (home) mapImage.set('v', [home, commute].map((p) => (p ? `${p.lat},${p.lng}` : '')).join())
  const closeRoute = () => setRouteOpen(false)

  return (
    <div className="space-y-4">
      {routeOpen && dest && (
        <TrafficRouteMap
          query={mapQuery}
          fromLabel={showReverse ? destFull : homeLabel}
          toLabel={showReverse ? homeLabel : destFull}
          onReverse={() => setShowReverse((v) => !v)}
          onClose={closeRoute}
        />
      )}
      {showMap && (
        <div className="space-y-2">
          <div className="relative rounded-lg overflow-hidden bg-slate-800 ring-1 ring-slate-700">
            {interactiveKey ? (
              <TrafficMapView
                apiKey={interactiveKey}
                home={home}
                destination={dest}
                reverse={showReverse}
              />
            ) : (
              <button
                type="button"
                onClick={() => setRouteOpen(true)}
                className="block w-full cursor-zoom-in"
                aria-label="Show the route on a large map"
              >
                <img
                  src={`/api/traffic/map?${mapImage}`}
                  alt={
                    showReverse
                      ? `Map showing the route from ${destFull} to ${town}`
                      : `Map showing the route from ${town} to ${destFull}`
                  }
                  className="w-full h-40 object-cover"
                  loading="lazy"
                />
              </button>
            )}
            <button
              type="button"
              onClick={() => setRouteOpen(true)}
              className="absolute top-2 right-2 z-10 text-xs text-slate-300 bg-slate-900/80 hover:bg-slate-900/95 px-2 py-1 rounded transition-colors"
            >
              ⤢ Enlarge
            </button>
            <div className="absolute bottom-2 right-2 z-10">
              <span className="px-3 py-1.5 rounded text-lg font-bold bg-slate-900/90 text-sky-400 shadow-lg">
                {showReverse
                  ? (reverseDrivingTime != null ? `~${reverseDrivingTime} min` : '—') +
                    ` to ${town}`
                  : (drivingTime != null ? `~${drivingTime} min` : '—') + ` to ${destShort}`}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowReverse((v) => !v)}
              aria-pressed={showReverse}
              className="absolute top-2 left-2 z-10 text-xs text-slate-400 bg-slate-900/70 hover:bg-slate-900/90 px-2 py-1 rounded transition-colors"
            >
              {showReverse ? 'Reverse commute · click for forward' : 'Click for reverse commute'}
            </button>
          </div>
        </div>
      )}

      <div className="space-y-2">
        <div>
          <div className="text-slate-400 text-sm mb-1">
            {town} →{' '}
            <DestinationEditor
              label={destLabel}
              isDefault={!destination}
              defaultLabel={commute?.label}
              onChange={onDestinationChange}
            />
            {destAddress && <span className="block text-xs text-slate-500">{destAddress}</span>}
          </div>
          {dest && (
            <p className="text-xl font-bold text-sky-400">
              {drivingTime != null ? `~${drivingTime} min` : '—'}
            </p>
          )}
        </div>
        {dest && (
          <div>
            <p className="text-slate-400 text-sm mb-1">
              {destLabel} → {town} (reverse commute)
            </p>
            <p className="text-xl font-bold text-sky-400">
              {reverseDrivingTime != null ? `~${reverseDrivingTime} min` : '—'}
            </p>
          </div>
        )}
        {/** The card's small map needs a Google key, but the route map it opens doesn't. */}
        {home && dest && !showMap && (
          <button
            type="button"
            onClick={() => setRouteOpen(true)}
            className="text-sm text-sky-400 hover:text-sky-300"
          >
            🗺️ Show the route on a map
          </button>
        )}
      </div>

      <div>
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 text-slate-400 text-sm">
            {watched.length > 0 ? `Watching ${watched.join(', ')}` : 'Not watching any bridges'}
          </p>
          {!pickingRoads && (
            <IconButton icon="✏️" label="Change bridges" onClick={() => setPickingRoads(true)} />
          )}
        </div>
        {pickingRoads && (
          <div className="mt-2">
            <RoadPicker
              bridges={bridges.map((b) => b.id)}
              tubes={tubes}
              onSaved={onRoadsChosen}
              onClose={() => setPickingRoads(false)}
            />
          </div>
        )}
      </div>

      {bridges
        .filter((b) => b.delays.length > 0)
        .map((b) => (
          <AlertBox
            key={b.id}
            id={b.id === 'bay' ? 'bay-bridge' : `bridge-${b.id}`}
            title={b.name}
            count={b.delays.length}
            content={b.delays.join('|')}
          >
            {b.delays.map((d, i) => (
              <p key={i} className="text-sm text-amber-200 mt-1">
                {d}
              </p>
            ))}
            <a
              href="https://511.org/realtime/traffic"
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 inline-block text-xs text-amber-400/80 hover:underline"
            >
              View on 511.org →
            </a>
          </AlertBox>
        ))}

      {caltransTunnelAdvisories.length > 0 && (
        <div className="rounded-lg bg-sky-500/15 border border-sky-500/45 overflow-hidden">
          <button
            type="button"
            id="caltrans-tunnel-advisories-trigger"
            aria-expanded={tunnelAdvisoriesOpen}
            aria-controls="caltrans-tunnel-advisories-panel"
            onClick={() => setTunnelAdvisoriesOpen((o) => !o)}
            className={`w-full text-left p-3 flex items-start justify-between gap-3 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/50 focus-visible:ring-inset ${
              tunnelAdvisoriesOpen
                ? 'bg-sky-500/10'
                : 'bg-[repeating-linear-gradient(180deg,rgba(56,189,248,0.14)_0px,rgba(56,189,248,0.14)_4px,transparent_4px,transparent_9px)] hover:bg-sky-500/10'
            }`}
          >
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-sky-300 text-sm">Caltrans · SR 260 / Webster Tube</p>
              <p className="text-slate-400 text-xs mt-1">
                {caltransTunnelAdvisories.length} advisory
                {caltransTunnelAdvisories.length !== 1 ? 'ies' : ''}
                {tunnelAdvisoriesOpen ? ' — click to roll up' : ' — click to unfurl full text'}
              </p>
            </div>
            <span
              className={`shrink-0 text-sky-400/90 text-sm font-medium tabular-nums mt-0.5 transition-transform duration-300 ease-out ${
                tunnelAdvisoriesOpen ? 'rotate-180' : ''
              }`}
              aria-hidden
            >
              ▼
            </span>
          </button>
          <div
            className="grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none"
            style={{ gridTemplateRows: tunnelAdvisoriesOpen ? '1fr' : '0fr' }}
          >
            <div className="min-h-0 overflow-hidden">
              <div
                id="caltrans-tunnel-advisories-panel"
                role="region"
                aria-labelledby="caltrans-tunnel-advisories-trigger"
                aria-hidden={!tunnelAdvisoriesOpen}
                className="px-3 pb-3 pt-0 border-t border-sky-500/25"
              >
                <p className="text-slate-500 text-xs mt-2 mb-2">
                  Official dot.ca.gov District 4 news (cached ~1h). Often lists planned closures
                  before 511. Advisories whose stated end date has passed are not shown; open-ended
                  or TBD schedules stay listed.
                </p>
                <ul className="space-y-3">
                  {caltransTunnelAdvisories.map((a, i) => (
                    <li key={i}>
                      <a
                        href={a.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-sm font-medium text-sky-100/95 hover:underline leading-snug block"
                      >
                        {a.title}
                      </a>
                      {a.published && (
                        <p className="text-slate-500 text-xs mt-0.5">
                          Posted{' '}
                          {new Date(a.published).toLocaleString('en-US', {
                            dateStyle: 'medium',
                            timeStyle: 'short',
                            timeZone: 'America/Los_Angeles',
                          })}
                        </p>
                      )}
                      {a.summary && (
                        <p className="text-slate-300/95 text-sm mt-2 leading-relaxed whitespace-pre-line border-l-2 border-sky-500/50 pl-3">
                          {a.summary}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </div>
      )}

      {websterPoseyClosures.length > 0 && (
        <div className="p-3 rounded-lg bg-red-500/20 border border-red-500/50">
          <p className="font-semibold text-red-400 text-sm">
            Webster / Posey tubes (Alameda–Oakland, SR 260)
          </p>
          <p className="text-slate-500 text-xs mt-1 mb-2">
            From 511.org traffic feed (real-time style events).
          </p>
          {websterPoseyClosures.map((c, i) => (
            <p key={i} className="text-sm text-red-200 mt-1">
              {c}
            </p>
          ))}
          <a
            href="https://511.org/realtime/traffic"
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2 inline-block text-xs text-red-400/80 hover:underline"
          >
            View on 511.org →
          </a>
        </div>
      )}

      {watched.length > 0 && !has511Token && (
        <NeedsKey name="API_511_TOKEN" what="Incidents on them need" />
      )}

      {has511Token && watched.length > 0 && quiet && websterPoseyClosures.length === 0 && (
        <p className="text-slate-500 text-sm">
          511.org: no incidents there right now.
          {tubes && ' San Francisco’s Webster St is excluded.'}
          {caltransTunnelAdvisories.length > 0 ? (
            <span className="block mt-2">
              For scheduled closures, use the Caltrans links above—they often appear before 511.
            </span>
          ) : null}
        </p>
      )}
    </div>
  )
}
