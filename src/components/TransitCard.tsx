import { useEffect, useState } from 'react'
import type { HouseholdSettings } from '../App'
import { acTransitStopsAdded, acTransitStopsToAdd } from '../lib/moveAcTransit'
import { useNow } from '../lib/time'
import {
  AGENCY_NAMES,
  agencyList,
  agencyOf,
  badgeColor,
  badgeText,
  departureClock,
  departureWait,
  isOnLine,
  lineNames,
  type Agency,
} from '../lib/transit'
import { reloadOnReturn } from '../lib/visibility'
import BusPicker from './BusPicker'
import Card from './Card'
import IconButton from './IconButton'
import LineChoices from './LineChoices'
import NeedsKey, { type KeyName } from './NeedsKey'
import NextDeparturesModal, { type DepartureRef } from './NextDeparturesModal'
import TransitAlerts from './TransitAlerts'

/**
 * A departures card for the stops of one or more 511 operators: Buses & Light Rail, and Caltrain.
 * Stops are picked per device; the card loads its own data, so a hidden (unmounted) card makes no
 * requests.
 */

export interface StopChoice {
  /**
   * One name can cover several stops: both platforms of "Metro Embarcadero Station", or a corner
   * where two operators' buses call. Each says whose it is, "SF:16992".
   */
  name: string
  ids: string[]
  /** The lines to show there, "SF:N:0"; all of them when absent. */
  lines?: string[]
}

interface Departure {
  line: string
  name?: string
  destination: string
  /** Which way along the line, where 511's timetable says. */
  direction?: string
  at: number
  live: boolean
  /** GTFS trip id, to find this run among the line's later ones. */
  trip?: string
}

interface StopDepartures {
  id: string
  departures: Departure[]
  error?: string
}

interface DeparturesResponse {
  stops?: StopDepartures[]
  quotaLow?: boolean
  error?: string
  needsKey?: KeyName
}

/** 511 allows 60 requests an hour, shared; the server caches longer still when that runs low. */
const REFRESH_MS = 2 * 60 * 1000
const PER_STOP = 5
/** A bus station has several bays' worth of routes leaving together. */
const PER_STATION = 8

/** Stops picked on this device; null when none have been. */
function loadStops(key: string): StopChoice[] | null {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (Array.isArray(raw)) {
      const valid = raw.filter(
        (s): s is StopChoice =>
          s && typeof s.name === 'string' && Array.isArray(s.ids) && s.ids.length > 0
      )
      if (valid.length) {
        return valid.map(({ name, ids, lines }) =>
          Array.isArray(lines) && lines.length > 0 && lines.every((l) => typeof l === 'string')
            ? { name, ids, lines }
            : { name, ids }
        )
      }
    }
  } catch {
    /** Unreadable or storage disabled: the default stops. */
  }
  return null
}

/** Not from a timetable: each of their stops is a 511 request of its own, so a card takes fewer. */
const LIVE_ONLY: Agency[] = ['CT']
const isLiveOnly = (agencies: string) => LIVE_ONLY.some((a) => agencies.split(',').includes(a))
/** Matching the server. */
const MAX_STOPS = 24
const MAX_LIVE_STOPS = 4

/** Why these can't all go on one card, if they can't. */
function tooMany(ids: string[]): string | null {
  for (const agency of LIVE_ONLY) {
    if (ids.filter((id) => agencyOf(id) === agency).length > MAX_LIVE_STOPS) {
      return `Up to ${MAX_LIVE_STOPS} ${AGENCY_NAMES[agency]} stops, counting each direction`
    }
  }
  return ids.length > MAX_STOPS ? `Up to ${MAX_STOPS} stops, counting each direction` : null
}

/** "Golden Gate Transit · Marin Transit" */
const operators = (ids: string[]) =>
  [...new Set(ids.map((id) => AGENCY_NAMES[agencyOf(id)]))].join(' · ')

/** The household's AC Transit stops, which its phone widgets and notifications follow. */
interface Household {
  /** Absent while they follow home. */
  buses: HouseholdSettings['buses']
  onChosen: () => void
}

/** Kept apart from the card's stops, which are only this device's. */
function HouseholdBuses({ buses, onChosen }: Household) {
  const [picking, setPicking] = useState(false)
  const at = [...new Set(buses?.map((b) => b.stopName))].map((name) => {
    const lines = buses?.filter((b) => b.stopName === name).map((b) => b.line ?? 'all lines')
    return `${lines?.join(', ')} at ${name}`
  })
  return (
    <div className="mt-3 border-t border-slate-700 pt-2">
      <div className="flex items-start gap-2 text-xs text-slate-500">
        <p className="min-w-0 flex-1">
          <span className="text-slate-400">AC Transit on phone widgets and in notifications:</span>{' '}
          {buses ? at.join('; ') || 'none' : 'the stop nearest home'}
        </p>
        {!picking && (
          <button
            type="button"
            onClick={() => setPicking(true)}
            className="shrink-0 rounded px-1.5 text-sky-400 hover:bg-slate-700/60"
          >
            Change
          </button>
        )}
      </div>
      {picking && (
        <BusPicker panels={buses ?? []} onSaved={onChosen} onClose={() => setPicking(false)} />
      )}
    </div>
  )
}

function StopPicker({
  agencies,
  example,
  stops,
  onChange,
  onDone,
  household,
}: {
  agencies: string
  example: string
  stops: StopChoice[]
  onChange: (next: StopChoice[]) => void
  onDone: () => void
  household?: Household | null
}) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<StopChoice[]>([])
  const [error, setError] = useState<string | null>(null)
  /** The stop whose lines are being chosen. */
  const [open, setOpen] = useState<string | null>(null)
  const used = stops.flatMap((s) => s.ids)
  /** Caltrain's "lines" are kinds of train, all worth seeing. */
  const hasLines = !isLiveOnly(agencies)

  /** Debounced search; a reply to an older query can't overwrite a newer one. */
  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) return
    let current = true
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/transit/stops?agencies=${agencies}&q=${encodeURIComponent(q)}`)
        const body = (await r.json()) as { stops?: StopChoice[]; error?: string }
        if (!current) return
        setResults(body.stops ?? [])
        /** Some operators' stops can be missing from an answer that has others'. */
        setError(body.error ?? (r.ok ? null : 'Stop search failed'))
      } catch {
        if (current) setError('Could not reach the dashboard server')
      }
    }, 300)
    return () => {
      current = false
      clearTimeout(t)
    }
  }, [agencies, query])

  const shown = query.trim().length >= 2 ? results : []

  return (
    <div className="mb-3 rounded-lg bg-slate-900/60 p-3">
      <ul className="mb-2 space-y-1">
        {stops.map((s) => {
          const key = s.ids.join()
          return (
            <li key={key} className="text-sm">
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-slate-200">{s.name}</span>
                {hasLines && (
                  <button
                    type="button"
                    aria-expanded={open === key}
                    aria-label={`Choose lines at ${s.name}`}
                    onClick={() => setOpen(open === key ? null : key)}
                    className="max-w-[45%] shrink-0 truncate rounded px-1.5 py-1 text-xs text-sky-400 hover:bg-slate-700/60"
                  >
                    {s.lines ? lineNames(s.lines) : 'All lines'} {open === key ? '▴' : '▾'}
                  </button>
                )}
                <IconButton
                  icon="✖️"
                  label={`Remove ${s.name}`}
                  onClick={() => onChange(stops.filter((x) => x !== s))}
                />
              </div>
              {open === key && (
                <LineChoices
                  stopName={s.name}
                  ids={s.ids}
                  chosen={s.lines ?? []}
                  onChange={(lines) =>
                    onChange(
                      stops.map((x) =>
                        x === s
                          ? { name: s.name, ids: s.ids, ...(lines.length ? { lines } : {}) }
                          : x
                      )
                    )
                  }
                />
              )}
            </li>
          )
        })}
        {stops.length === 0 && <li className="text-sm text-slate-500">No stops yet</li>}
      </ul>
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={`Search stops, e.g. ${example}`}
        aria-label="Search stops"
        className="w-full rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-sm text-slate-100 focus:border-sky-500 focus:outline-none"
      />
      {error && <p className="mt-1 text-xs text-amber-400">{error}</p>}
      {shown.length > 0 && (
        <ul className="mt-2 max-h-48 space-y-0.5 overflow-y-auto">
          {shown.map((s) => {
            const added = stops.some((x) => x.ids.join() === s.ids.join())
            const full = added ? null : tooMany([...used, ...s.ids])
            return (
              <li key={s.ids.join()}>
                <button
                  type="button"
                  disabled={added || full !== null}
                  onClick={() => {
                    onChange([...stops, s])
                    setOpen(s.ids.join())
                    setQuery('')
                  }}
                  className="w-full rounded px-2 py-1 text-left text-sm text-slate-300 hover:bg-slate-700/60 disabled:cursor-not-allowed disabled:opacity-40"
                  title={full ?? ''}
                >
                  {s.name}
                  <span className="ml-1.5 text-xs text-slate-500">
                    {[agencies.includes(',') && operators(s.ids), added && 'added', full]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
      <div className="mt-2 flex items-center justify-between">
        <span className="text-xs text-slate-500">Saved on this device</span>
        <button
          type="button"
          onClick={onDone}
          className="rounded bg-sky-600 px-3 py-1 text-xs font-medium text-white hover:bg-sky-500"
        >
          Done
        </button>
      </div>
      {household && <HouseholdBuses {...household} />}
    </div>
  )
}

interface Props {
  /** 511 operator ids, "SF,SC". */
  agencies: string
  title: string
  icon: string
  storageKey: string
  /** A stop to suggest searching for. */
  example: string
  /** For the card with AC Transit on it, once the settings have loaded. */
  household?: Household | null
}

export default function TransitCard({
  agencies,
  title,
  icon,
  storageKey,
  example,
  household,
}: Props) {
  const now = useNow()
  const [picked, setPicked] = useState(() => loadStops(storageKey))
  const [nearest, setNearest] = useState<StopChoice[] | null>(null)
  /** Empty while the place to start is being looked up. */
  const stops = picked ?? nearest ?? []
  const finding = !picked && !nearest
  const [picking, setPicking] = useState(false)
  const [data, setData] = useState<DeparturesResponse | null>(null)
  const [openDeparture, setOpenDeparture] = useState<DepartureRef | null>(null)
  const ids = stops.flatMap((s) => s.ids).join(',')
  const everyLine = stops.flatMap((s) => (s.lines ? s.ids : [])).join(',')
  const severalOperators = agencies.includes(',')

  /** Only until stops are picked here: the server knows what's near home, or where to start. */
  useEffect(() => {
    if (!finding) return
    let current = true
    const look = async () => {
      try {
        const r = await fetch(`/api/transit/nearest?agencies=${agencies}`)
        const body = (await r.json()) as DeparturesResponse & { stops?: StopChoice[] }
        if (!current) return
        if (r.ok && body.stops) setNearest(body.stops)
        else setData({ error: body.error, needsKey: body.needsKey })
      } catch {
        if (current) setData({ error: 'Could not reach the dashboard server' })
      }
    }
    void look()
    /** It stops once there's an answer. */
    const timer = setInterval(look, REFRESH_MS)
    return () => {
      current = false
      clearInterval(timer)
    }
  }, [agencies, finding])

  useEffect(() => {
    if (!ids) return
    let current = true
    const load = async () => {
      try {
        const r = await fetch(
          `/api/transit/departures?stops=${ids}${everyLine && `&everyLine=${everyLine}`}`
        )
        const body = (await r.json()) as DeparturesResponse
        if (current) setData(body)
      } catch {
        /** Keep what's on screen; the next refresh tries again. */
        if (current) setData((prev) => prev ?? { error: 'Could not reach the dashboard server' })
      }
    }
    void load()
    const timer = setInterval(load, REFRESH_MS)
    const stop = reloadOnReturn(() => void load())
    return () => {
      current = false
      clearInterval(timer)
      stop()
    }
  }, [ids, everyLine])

  const saveStops = (next: StopChoice[]) => {
    setPicked(next)
    /** Choosing lines leaves the stops as they were, and their departures on screen. */
    if (next.flatMap((s) => s.ids).join(',') !== ids) setData(null)
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
    } catch {
      /** Storage disabled — the stops still apply for this session. */
    }
  }

  /** Once, on a device that had the AC Transit card. */
  useEffect(() => {
    if (!agencies.split(',').includes('AC')) return
    let current = true
    void acTransitStopsToAdd().then((add) => {
      if (!current || !add) return
      const mine = loadStops(storageKey) ?? []
      const used = mine.flatMap((s) => s.ids)
      const extra = add.stops.filter((s) => !s.ids.some((id) => used.includes(id)))
      const next = add.first ? [...extra, ...mine] : [...mine, ...extra]
      if (extra.length > 0 && !tooMany(next.flatMap((s) => s.ids))) {
        setPicked(next)
        localStorage.setItem(storageKey, JSON.stringify(next))
      }
      acTransitStopsAdded()
    })
    return () => {
      current = false
    }
  }, [agencies, storageKey])

  const byId = new Map((data?.stops ?? []).map((s) => [s.id, s]))
  const errors = [...new Set((data?.stops ?? []).flatMap((s) => (s.error ? [s.error] : [])))]

  return (
    <Card title={title} icon={icon} about={severalOperators ? agencyList(agencies) : undefined}>
      <div className="mb-3 flex items-center gap-2">
        <p className="min-w-0 flex-1 text-sm text-slate-400">
          {severalOperators ? 'Departures' : 'Real-time'} · tap one for the next 3
        </p>
        {!picking && !data?.needsKey && (
          <IconButton icon="✏️" label="Change stops" onClick={() => setPicking(true)} />
        )}
      </div>

      {picking && (
        <StopPicker
          agencies={agencies}
          example={example}
          stops={stops}
          onChange={saveStops}
          onDone={() => setPicking(false)}
          household={household}
        />
      )}

      {stops.length === 0 && !finding && !picking && (
        <p className="text-sm text-slate-500">Choose a stop to see its departures.</p>
      )}

      {(finding || stops.length > 0) && !data && (
        <div className="h-24 animate-pulse rounded bg-slate-700/50" />
      )}

      {data?.needsKey ? (
        <NeedsKey name={data.needsKey} what={`${title} departures need`} />
      ) : (
        data?.error && <p className="text-sm text-amber-400">{data.error}</p>
      )}

      {data?.stops && (
        <div className="space-y-5">
          {stops.map((stop) => {
            const shared = new Set(stop.ids.map(agencyOf)).size > 1
            const departures = stop.ids
              .flatMap((id) => (byId.get(id)?.departures ?? []).map((d) => ({ ...d, stopId: id })))
              .filter((d) => d.at >= now - 30 * 1000)
              .filter(
                (d) => !stop.lines || isOnLine(stop.lines, { ...d, agency: agencyOf(d.stopId) })
              )
              .sort((a, b) => a.at - b.at)
              .slice(0, stop.ids.length > 2 ? PER_STATION : PER_STOP)
            return (
              <section key={stop.ids.join()}>
                <h3 className="mb-2">
                  {severalOperators && (
                    <span className="block font-semibold text-slate-100">
                      {operators(stop.ids)}
                    </span>
                  )}
                  <span className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm text-slate-300">
                    {stop.name}
                    {stop.lines && (
                      <span className="text-xs text-slate-500">{lineNames(stop.lines)} only</span>
                    )}
                  </span>
                </h3>
                {departures.length === 0 ? (
                  <p className="text-sm text-slate-500">
                    {stop.lines ? 'Nothing coming up on these lines' : 'No departures right now'}
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {departures.map((d, i) => {
                      const agency = agencyOf(d.stopId)
                      const rowClass = `flex w-full items-center gap-2.5 rounded px-3 py-2 text-left ${
                        i === 0 ? 'bg-sky-500/15 ring-1 ring-sky-500/40' : 'bg-slate-700/30'
                      }`
                      const row = (
                        <>
                          <span
                            className="min-w-[2rem] shrink-0 rounded px-1.5 py-0.5 text-center text-xs font-bold text-white"
                            style={{ backgroundColor: badgeColor(agency, d.line) }}
                          >
                            {badgeText(d.line)}
                          </span>
                          {/** Destination first: it says which way the vehicle is going. */}
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm text-slate-300">
                              {d.destination}
                            </span>
                            {(shared || d.name) && (
                              <span className="block truncate text-[11px] text-slate-500">
                                {shared && (
                                  <span className="text-xs font-medium text-slate-300">
                                    {AGENCY_NAMES[agency]}
                                  </span>
                                )}
                                {shared && d.name && ' · '}
                                {d.name}
                              </span>
                            )}
                          </span>
                          <span className="shrink-0 text-right">
                            <span
                              className={`text-sm ${i === 0 ? 'font-bold text-sky-300' : 'text-slate-200'}`}
                            >
                              {departureWait(d.at - now)}
                            </span>
                            <span className="block text-[11px] text-slate-500">
                              {departureClock(d.at, now)}
                              {!d.live && ' · sched'}
                            </span>
                          </span>
                        </>
                      )
                      return (
                        <li key={`${d.stopId}-${d.line}-${d.at}-${i}`}>
                          <button
                            type="button"
                            onClick={() =>
                              setOpenDeparture({
                                stopId: d.stopId,
                                stopName: stop.name,
                                line: d.line,
                                name: d.name,
                                destination: d.destination,
                                at: d.at,
                                live: d.live,
                                trip: d.trip,
                              })
                            }
                            className={`${rowClass} hover:bg-slate-700/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500`}
                            title="Show the next departures after this one"
                          >
                            {row}
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </section>
            )
          })}
        </div>
      )}

      {(data?.quotaLow || errors.length > 0) && (
        <p className="mt-3 text-xs text-slate-500">
          {errors.length > 0
            ? errors.join(' · ')
            : 'Refreshing less often: 511’s hourly request limit is running low.'}
        </p>
      )}

      {data?.stops && !isLiveOnly(agencies) && <TransitAlerts boxId={storageKey} stops={stops} />}

      {openDeparture && (
        <NextDeparturesModal departure={openDeparture} onClose={() => setOpenDeparture(null)} />
      )}
    </Card>
  )
}
