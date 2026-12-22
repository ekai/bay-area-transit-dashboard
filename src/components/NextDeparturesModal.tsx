import { useEffect, useState } from 'react'
import { useNow } from '../lib/time'
import {
  AGENCY_NAMES,
  agencyOf,
  badgeColor,
  badgeText,
  departureClock,
  departureWait,
} from '../lib/transit'
import ScheduleModal from './ScheduleModal'
import TripScheduleModal from './TripScheduleModal'

/** The row the card's tap came from. */
export interface DepartureRef {
  /** "SF:17217" */
  stopId: string
  stopName: string
  line: string
  /** "Judah", when that says more than the line. */
  name?: string
  destination: string
  /** Epoch ms. */
  at: number
  live: boolean
  trip?: string
}

interface NextDeparture {
  trip: string
  line: string
  at: number
  live: boolean
  destination?: string
}

interface Props {
  departure: DepartureRef
  onClose: () => void
}

const COUNT = 3

/** "San Jose Diridon Caltrain Station Southbound" → "San Jose Diridon". */
const shortStation = (name: string) => name.replace(/\s+Caltrain Station\b.*$/, '')

/**
 * The tapped departure, then the next three from the same platform: the same line, or any
 * train on Caltrain, where each says its own service and destination. Buses and light rail say
 * where they go too, where 511 does, since one line's can stop short.
 */
export default function NextDeparturesModal({ departure, onClose }: Props) {
  const { stopId, line, at, trip } = departure
  const agency = agencyOf(stopId)
  const [next, setNext] = useState<NextDeparture[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const now = useNow()
  const isTrain = agency === 'CT'
  const [showingRun, setShowingRun] = useState(false)

  useEffect(() => {
    /** Ignore a response that lands after the modal closed. */
    let current = true
    const params = new URLSearchParams({ stop: stopId, line, at: String(at) })
    if (trip) params.set('trip', trip)
    fetch(`/api/transit/next?${params}`)
      .then(async (r) => {
        const body = (await r.json()) as { departures?: NextDeparture[]; error?: string }
        if (!current) return
        if (!r.ok || !body.departures) setError(body.error ?? 'Couldn’t load departures')
        else setNext(body.departures)
      })
      .catch(() => {
        if (current) setError('Could not reach the dashboard server')
      })
    return () => {
      current = false
    }
  }, [stopId, line, at, trip])

  const row = (d: Omit<NextDeparture, 'trip'>, selected: boolean) => (
    <span
      className={`flex items-center justify-between gap-3 rounded px-3 py-2 tabular-nums ${
        selected ? 'bg-sky-500/15 ring-1 ring-sky-500/50' : 'bg-slate-700/30'
      }`}
    >
      <span className="min-w-0 text-sm text-slate-200">
        {departureClock(d.at, now)}
        {selected && <span className="ml-2 text-xs text-sky-300">selected</span>}
        {!d.live && <span className="ml-2 text-xs text-slate-500">scheduled</span>}
        <span className="mt-1 flex items-center gap-2">
          {isTrain && (
            <span
              className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-bold leading-none text-white"
              style={{ backgroundColor: badgeColor(agency, d.line) }}
            >
              {badgeText(d.line)}
            </span>
          )}
          {d.destination && (
            <span className="truncate text-xs text-slate-400">{shortStation(d.destination)}</span>
          )}
        </span>
      </span>
      <span
        className={`shrink-0 text-sm ${selected ? 'font-bold text-sky-300' : 'text-slate-300'}`}
      >
        {departureWait(d.at - now)}
      </span>
    </span>
  )

  if (showingRun && trip) {
    return (
      <TripScheduleModal
        trip={{ route: line, tripNumber: trip }}
        boardingStopId={Number(stopId.slice(stopId.indexOf(':') + 1))}
        onClose={onClose}
      />
    )
  }

  return (
    <ScheduleModal
      title={`${badgeText(line)} → ${shortStation(departure.destination)}`}
      subtitle={[departure.name, departure.stopName, !isTrain && AGENCY_NAMES[agency]]
        .filter(Boolean)
        .join(' · ')}
      ariaLabel="Next departures"
      onClose={onClose}
    >
      {row(departure, true)}
      {/** AC Transit's own timetable has it. */}
      {agency === 'AC' && trip && (
        <button
          type="button"
          onClick={() => setShowingRun(true)}
          className="mt-2 rounded text-xs text-sky-400 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
        >
          This bus’s full schedule →
        </button>
      )}
      <p className="mt-4 mb-1.5 text-[11px] uppercase tracking-wide text-slate-500">
        {isTrain ? 'Next trains' : `Next ${line} departures`}
      </p>
      {error ? (
        <p className="text-sm text-amber-400">{error}</p>
      ) : !next ? (
        <div className="space-y-1.5">
          {Array.from({ length: COUNT }, (_, i) => (
            <div key={i} className="h-9 animate-pulse rounded bg-slate-700/50" />
          ))}
        </div>
      ) : (
        <>
          <ol className="space-y-1.5">
            {next.map((d) => (
              <li key={`${d.trip}-${d.at}`}>{row(d, false)}</li>
            ))}
          </ol>
          {next.length < COUNT && (
            <p className="mt-2 text-sm text-slate-500">
              {next.length === 0 ? 'No later departures predicted yet' : 'No more predicted yet'}
            </p>
          )}
        </>
      )}
    </ScheduleModal>
  )
}
