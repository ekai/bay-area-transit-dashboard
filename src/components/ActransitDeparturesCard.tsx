import { useState } from 'react'
import type { ActransitData } from '../App'
import AlertBox from './AlertBox'
import NeedsKey from './NeedsKey'
import TripScheduleModal, { type TripRef } from './TripScheduleModal'

/** AC Transit's own alerts listing (checked: returns the live "Service Alerts" page). */
const ALL_ALERTS_URL = 'https://www.actransit.org/service-alerts'

/** One route block inside the combined AC Transit card. */
export function ActransitRouteSection({
  data,
  accent = 'violet',
}: {
  data: ActransitData
  accent?: 'violet' | 'emerald'
}) {
  const ACCENT = {
    violet: {
      row: 'bg-violet-500/20 border border-violet-500/50',
      time: 'font-bold text-violet-200',
    },
    emerald: {
      row: 'bg-emerald-500/20 border border-emerald-500/50',
      time: 'font-bold text-emerald-200',
    },
  } as const
  const a = ACCENT[accent]
  const [openTrip, setOpenTrip] = useState<TripRef | null>(null)

  const departures = data.departures ?? []
  const alerts = data.alerts ?? []
  const hasRows = departures.length > 0

  if (data.error && !hasRows) {
    return (
      <div>
        <p className="font-medium text-slate-200 text-sm">{data.route}</p>
        <p className="text-slate-400 text-sm mt-2">{data.stopName}</p>
        <p className="text-amber-400 text-sm mt-2">{data.error}</p>
        {data.needsKey && (
          <NeedsKey name={data.needsKey} what="More reliable times need" className="mt-2" />
        )}
      </div>
    )
  }

  return (
    <div>
      <p className="font-medium text-slate-200 text-sm">{data.route}</p>
      <p className="text-slate-400 text-sm mt-2">{data.stopName}</p>
      <p className="text-xs text-slate-500 mt-1 mb-3">
        Stop ID {data.stopCode}
        {data.source ? ` · ${data.source}` : ''}
      </p>
      {data.alertsNeedKey && (
        <NeedsKey name={data.alertsNeedKey} what="Service alerts need" className="mb-3" />
      )}
      <div className="space-y-2">
        {!hasRows ? (
          <p className="text-slate-500 text-sm">No upcoming departures in the next ~90 minutes</p>
        ) : (
          departures.map((d, i) => (
            <div
              key={`${data.stopCode}-${d.departureTime}-${i}`}
              className={`w-full flex justify-between items-center gap-3 py-2 px-3 rounded ${
                i === 0 ? a.row : 'bg-slate-700/30'
              }`}
            >
              <div className="min-w-0">
                {/** One line's section already says which. */}
                {!data.line && d.line && (
                  <span className="mr-2 rounded bg-slate-600 px-1.5 py-0.5 text-xs font-bold text-white">
                    {d.line}
                  </span>
                )}
                {d.trip ? (
                  <button
                    type="button"
                    onClick={() => setOpenTrip(d.trip ?? null)}
                    className={`${i === 0 ? a.time : 'text-slate-200'} underline decoration-dotted decoration-slate-500 underline-offset-2 hover:text-sky-300 focus:outline-none focus:text-sky-300`}
                    title="Show this bus’s full schedule"
                  >
                    {d.departureTime}
                  </button>
                ) : (
                  <span className={i === 0 ? a.time : 'text-slate-200'}>{d.departureTime}</span>
                )}
                {d.minutes > 0 && (
                  <span className="text-slate-500 text-sm ml-2">in {d.minutes} min</span>
                )}
                {d.minutes === 0 && <span className="text-emerald-400/90 text-sm ml-2">Due</span>}
              </div>
              <span
                className="text-slate-400 text-sm truncate text-right"
                title={d.destination || undefined}
              >
                {d.destination?.trim() ? (
                  d.destination
                ) : (
                  <span className="text-slate-600 text-xs">Live ETA</span>
                )}
              </span>
            </div>
          ))
        )}
      </div>
      {alerts.length > 0 && (
        <AlertBox
          id={`actransit-${data.stopCode}-${data.line ?? 'all'}`}
          title={`${data.route} · service alerts`}
          count={alerts.length}
          content={alerts.map((a) => `${a.header} ${a.description ?? ''}`).join('|')}
          className="mt-4"
        >
          <ul className="space-y-2 mt-1">
            {alerts.map((aItem, i) => (
              <li key={i} className="text-sm">
                <p className="text-amber-100/95">{aItem.header}</p>
                {aItem.description && (
                  <p className="text-amber-200/70 text-xs mt-1 line-clamp-4">{aItem.description}</p>
                )}
                {aItem.url && (
                  <a
                    href={aItem.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 inline-block text-xs text-amber-400/80 hover:underline"
                  >
                    Details →
                  </a>
                )}
              </li>
            ))}
          </ul>
          <a
            href={ALL_ALERTS_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-2 inline-block text-xs text-amber-400/80 hover:underline"
          >
            All AC Transit service alerts →
          </a>
        </AlertBox>
      )}
      {openTrip && (
        <TripScheduleModal
          trip={openTrip}
          boardingStopId={Number(data.stopCode)}
          onClose={() => setOpenTrip(null)}
        />
      )}
    </div>
  )
}
