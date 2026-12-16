import { useEffect, useRef, useState } from 'react'
import type { ActransitData, TripSchedule } from '../App'
import ScheduleModal from './ScheduleModal'

/** Wide enough that "10:17 PM" never wraps onto two lines. */
const TIME_COL = 'w-[4.75rem] whitespace-nowrap text-right'

export type TripRef = NonNullable<ActransitData['departures'][number]['trip']>

interface Props {
  trip: TripRef
  /** The stop the card is for, highlighted and scrolled into view. */
  boardingStopId: number
  onClose: () => void
}

/** One bus run's full stop list: scheduled time at every stop, live estimates for stops ahead. */
export default function TripScheduleModal({ trip, boardingStopId, onClose }: Props) {
  const [schedule, setSchedule] = useState<TripSchedule | null>(null)
  const [error, setError] = useState<string | null>(null)
  const boardingRef = useRef<HTMLLIElement>(null)

  useEffect(() => {
    /** Ignore a response that lands after the modal closed or switched to another run. */
    let current = true
    const params = new URLSearchParams({ route: trip.route })
    if (trip.tripId !== undefined) params.set('tripId', String(trip.tripId))
    else if (trip.tripNumber) params.set('tripNumber', trip.tripNumber)
    fetch(`/api/actransit/trip?${params}`)
      .then(async (r) => {
        const body = (await r.json()) as TripSchedule
        if (!current) return
        if (!r.ok || body.error) setError(body.error ?? 'Couldn’t load the schedule')
        else setSchedule(body)
      })
      .catch(() => {
        if (current) setError('Could not reach the dashboard server')
      })
    return () => {
      current = false
    }
  }, [trip.route, trip.tripId, trip.tripNumber])

  useEffect(() => {
    boardingRef.current?.scrollIntoView({ block: 'center' })
  }, [schedule])

  return (
    <ScheduleModal
      title={`Route ${trip.route}${schedule?.headsign ? ` → ${schedule.headsign}` : ''}`}
      subtitle={
        schedule
          ? [schedule.direction, `${schedule.stops.length} stops`].filter(Boolean).join(' · ')
          : undefined
      }
      ariaLabel="Bus schedule"
      onClose={onClose}
    >
      {error ? (
        <p className="text-amber-400 text-sm">{error}</p>
      ) : !schedule ? (
        <div className="space-y-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="animate-pulse h-8 bg-slate-700/50 rounded" />
          ))}
        </div>
      ) : (
        <>
          {schedule.canceled && (
            <p className="mb-3 p-2 rounded bg-amber-500/15 border border-amber-500/45 text-amber-300 text-sm">
              AC Transit has canceled this run.
            </p>
          )}
          {!schedule.hasLive && !schedule.canceled && (
            <p className="mb-3 text-xs text-slate-500">
              No live tracking for this run yet — scheduled times shown.
            </p>
          )}
          {/** Pinned so the columns stay labelled while scrolling a 40+ stop list. */}
          <div className="sticky -top-4 z-10 -mx-4 -mt-4 mb-1 flex justify-end gap-3 bg-slate-800 px-6 pt-4 pb-1 text-[11px] uppercase tracking-wide text-slate-500">
            <span className={TIME_COL}>Sched</span>
            {schedule.hasLive && <span className={TIME_COL}>Live</span>}
          </div>
          <ol className="space-y-0.5">
            {schedule.stops.map((stop, i) => {
              const isBoarding = stop.stopId === boardingStopId
              return (
                <li
                  key={`${stop.stopId}-${i}`}
                  ref={isBoarding ? boardingRef : undefined}
                  className={`flex items-start justify-between gap-3 px-2 py-1.5 rounded text-sm ${
                    isBoarding ? 'bg-sky-500/15 ring-1 ring-sky-500/50' : ''
                  } ${stop.passed ? 'text-slate-500' : 'text-slate-200'}`}
                >
                  {/** Wraps rather than truncates: many stops differ only after the "&". */}
                  <span className="min-w-0 break-words">
                    {stop.name}
                    {isBoarding && <span className="block text-xs text-sky-300">your stop</span>}
                  </span>
                  <span className="flex shrink-0 gap-3 tabular-nums">
                    <span className={`${TIME_COL} ${stop.passed ? '' : 'text-slate-400'}`}>
                      {stop.scheduled}
                    </span>
                    {schedule.hasLive && (
                      <span className={`${TIME_COL} text-sky-300`}>
                        {stop.passed ? (
                          <span className="text-slate-600 text-xs">passed</span>
                        ) : (
                          (stop.live ?? '—')
                        )}
                      </span>
                    )}
                  </span>
                </li>
              )
            })}
          </ol>
        </>
      )}
    </ScheduleModal>
  )
}
