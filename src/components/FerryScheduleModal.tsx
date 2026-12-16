import { useEffect, useRef, useState } from 'react'
import type { FerryDayTimetable } from '../App'
import { ferryMinutes, formatFerryTime, pacificToday } from '../lib/ferry'
import { useNow } from '../lib/time'
import ScheduleModal from './ScheduleModal'

/** Wide enough that "10:17 PM" never wraps onto two lines. */
const TIME_COL = 'w-[4.75rem] whitespace-nowrap text-right'

/** The row the card's tap came from: its day, direction and sailing. */
export interface SailingRef {
  /** "YYYY-MM-DD". */
  date: string
  /** "HH:MM", as the timetable writes it; highlighted in the list. */
  time: string
  way: 'out' | 'back'
  /** "Mon", for the subtitle. */
  day: string
}

interface Props {
  sailing: SailingRef
  onClose: () => void
}

/** The day's every sailing in one direction, the tapped one highlighted and scrolled into view. */
export default function FerryScheduleModal({ sailing, onClose }: Props) {
  const [data, setData] = useState<FerryDayTimetable | null>(null)
  const [error, setError] = useState<string | null>(null)
  const tappedRef = useRef<HTMLLIElement>(null)
  const now = useNow()

  useEffect(() => {
    /** Ignore a response that lands after the modal closed or switched to another day. */
    let current = true
    const params = new URLSearchParams({
      date: sailing.date,
      way: sailing.way,
    })
    fetch(`/api/ferry/day?${params}`)
      .then(async (r) => {
        const body = (await r.json()) as FerryDayTimetable
        if (!current) return
        if (!r.ok || body.error) setError(body.error ?? 'Couldn’t load the schedule')
        else setData(body)
      })
      .catch(() => {
        if (current) setError('Could not reach the dashboard server')
      })
    return () => {
      current = false
    }
  }, [sailing.date, sailing.way])

  useEffect(() => {
    tappedRef.current?.scrollIntoView({ block: 'center' })
  }, [data])

  const today = pacificToday(now)
  const gone = (t: string) => sailing.date === today.date && ferryMinutes(t) < today.minutes
  const hasArrivals = data?.sailings.some((x) => x.arrive) ?? false

  return (
    <ScheduleModal
      title={data ? `${data.from} → ${data.to}` : 'Ferry'}
      subtitle={[sailing.day, data ? `${data.sailings.length} sailings` : null]
        .filter(Boolean)
        .join(' · ')}
      ariaLabel="Ferry schedule"
      onClose={onClose}
    >
      {error ? (
        <p className="text-amber-400 text-sm">{error}</p>
      ) : !data ? (
        <div className="space-y-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="animate-pulse h-8 bg-slate-700/50 rounded" />
          ))}
        </div>
      ) : data.sailings.length === 0 ? (
        <p className="text-slate-500 text-sm">No sailings scheduled</p>
      ) : (
        <>
          {/** Pinned so the columns stay labelled while scrolling the day. */}
          <div className="sticky -top-4 z-10 -mx-4 -mt-4 mb-1 flex justify-between gap-3 bg-slate-800 px-6 pt-4 pb-1 text-[11px] uppercase tracking-wide text-slate-500">
            <span>Departs</span>
            {hasArrivals && <span className={TIME_COL}>Arrives</span>}
          </div>
          <ol className="space-y-0.5">
            {data.sailings.map((x) => {
              const isTapped = x.time === sailing.time
              const past = gone(x.time)
              return (
                <li
                  key={x.time}
                  ref={isTapped ? tappedRef : undefined}
                  className={`flex items-start justify-between gap-3 px-2 py-1.5 rounded text-sm tabular-nums ${
                    isTapped ? 'bg-sky-500/15 ring-1 ring-sky-500/50' : ''
                  } ${past ? 'text-slate-500' : 'text-slate-200'}`}
                >
                  <span className="min-w-0">
                    {formatFerryTime(x.time)}
                    {x.via.length > 0 && (
                      <span className="ml-2 text-xs text-slate-500">via {x.via.join(', ')}</span>
                    )}
                  </span>
                  {hasArrivals && (
                    <span className={`${TIME_COL} ${past ? '' : 'text-slate-400'}`}>
                      {x.arrive ? formatFerryTime(x.arrive) : '—'}
                    </span>
                  )}
                </li>
              )
            })}
          </ol>
        </>
      )}
    </ScheduleModal>
  )
}
