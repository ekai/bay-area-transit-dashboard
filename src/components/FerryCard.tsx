import { useState } from 'react'
import type { FerryData, FerryDay } from '../App'
import { formatFerryTime as formatTime } from '../lib/ferry'
import { saveSettings } from '../lib/settings'
import Card from './Card'
import AlertBox from './AlertBox'
import FerryScheduleModal, { type SailingRef } from './FerryScheduleModal'
import IconButton from './IconButton'
import NeedsKey from './NeedsKey'
import TripPicker from './TripPicker'

/** Dotted underline marks a time that opens its sailing's stops, as on the AC Transit card. */
const TAPPABLE =
  'underline decoration-dotted decoration-slate-500 underline-offset-2 hover:text-sky-300 focus:outline-none focus:text-sky-300'

/** Few sailings left today: show the next day's full schedule beneath them. */
const SHOW_NEXT_AT_OR_BELOW = 3

interface Props {
  data: FerryData | null
  /** The terminals were changed: the card needs new data. */
  onChosen: () => void
}

export default function FerryCard({ data, onChosen }: Props) {
  const [showReverse, setShowReverse] = useState(false)
  const [openSailing, setOpenSailing] = useState<SailingRef | null>(null)
  const [picking, setPicking] = useState(false)

  if (!data) {
    return (
      <Card title="Ferry" icon="⛴️">
        <div className="animate-pulse h-24 bg-slate-700/50 rounded" />
      </Card>
    )
  }

  const { from, to } = data
  const picker = from && to && picking && (
    <TripPicker
      placesUrl="/api/ferry/terminals"
      from={from.id}
      to={to.id}
      onSave={async (ferry) => {
        await saveSettings({ ferry })
        setShowReverse(false)
        onChosen()
      }}
      onClose={() => setPicking(false)}
    />
  )
  const changeButton = from && !picking && (
    <IconButton icon="✏️" label="Change terminals" onClick={() => setPicking(true)} />
  )

  const way = showReverse ? 'back' : 'out'
  const direction = data[way]
  if (!direction) {
    return (
      <Card title={from && to ? `Ferry: ${from.name} → ${to.name}` : 'Ferry'} icon="⛴️">
        <div className="mb-3 flex items-start gap-2">
          {data.needsKey ? (
            <NeedsKey name={data.needsKey} what="Ferry times need" className="min-w-0 flex-1" />
          ) : (
            <>
              <p className="min-w-0 flex-1 text-amber-400">{data.error}</p>
              {changeButton}
            </>
          )}
        </div>
        {picker}
      </Card>
    )
  }

  const { departures, on, today, next } = direction
  /** Shown in both directions: an alert about the route applies whichever way you're going. */
  const alerts = data.alerts ?? []
  /**
   * A whole day's timetable beneath the next few sailings, for the day ahead: the next day's once
   * few of today's remain, or today's overnight, before its first sailing — the boats still to come
   * are then that whole morning. When today is already over, the list above is the next day's first
   * few, and the grid shows that whole day.
   */
  const listsToday = on.date === today.date
  const fullDay =
    next && (!listsToday || departures.length <= SHOW_NEXT_AT_OR_BELOW)
      ? next
      : listsToday && departures.length > 0 && departures[0] === today.times[0]
        ? today
        : null
  const showSailing = (day: FerryDay, time: string) =>
    setOpenSailing({ date: day.date, time, way, day: day.day })

  return (
    <Card
      title={`Ferry: ${on.from} → ${on.to}`}
      icon="⛴️"
      onTitleClick={() => setShowReverse((v) => !v)}
    >
      <div className="mb-3 flex items-center gap-2">
        <p className="min-w-0 flex-1 text-slate-400 text-sm">
          {on.label === 'Today' ? 'Next' : `${on.label}'s`} departures from {on.place}
        </p>
        {changeButton}
      </div>
      {picker}
      <div className="space-y-2">
        {departures.length === 0 ? (
          <p className="text-slate-500">No sailings in the next week</p>
        ) : (
          departures.map((time, i) => (
            <div
              key={time}
              className={`flex justify-between items-center py-2 px-3 rounded ${
                i === 0 ? 'bg-sky-500/20 border border-sky-500/50' : 'bg-slate-700/30'
              }`}
            >
              <button
                type="button"
                onClick={() => showSailing(on, time)}
                className={`${i === 0 ? 'font-bold text-sky-300' : 'text-slate-300'} ${TAPPABLE}`}
                title="Show the day’s full schedule"
              >
                {formatTime(time)}
              </button>
            </div>
          ))
        )}
      </div>
      {fullDay && (
        <div className="mt-4 border-t border-slate-700 pt-3">
          <p className="mb-2 text-xs text-slate-500">
            {fullDay.label} · {fullDay.day} · {fullDay.from} → {fullDay.to} · full schedule
          </p>
          <div className="grid grid-cols-3 gap-1.5">
            {fullDay.times.map((t) => (
              <button
                type="button"
                key={t}
                onClick={() => showSailing(fullDay, t)}
                className="rounded bg-slate-700/30 py-1 text-center text-sm text-slate-300 tabular-nums hover:bg-slate-700/60 hover:text-sky-300 focus:outline-none focus:ring-1 focus:ring-sky-500"
                title="Show the day’s full schedule"
              >
                {formatTime(t)}
              </button>
            ))}
          </div>
        </div>
      )}
      {alerts.length > 0 && (
        <AlertBox
          id="ferry"
          title={`${data.operator} · service alerts`}
          count={alerts.length}
          content={alerts.map((a) => `${a.header} ${a.description ?? ''}`).join('|')}
          className="mt-4"
        >
          <ul className="space-y-2 mt-1">
            {alerts.map((alert, i) => (
              <li key={i} className="text-sm">
                <p className="text-amber-100/95">{alert.header}</p>
                {alert.description && (
                  <p className="text-amber-200/70 text-xs mt-1 line-clamp-4">{alert.description}</p>
                )}
                {alert.url && (
                  <a
                    href={alert.url}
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
          {data.alertsUrl && (
            <a
              href={data.alertsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 inline-block text-xs text-amber-400/80 hover:underline"
            >
              Route notices from {data.operator} →
            </a>
          )}
        </AlertBox>
      )}
      {openSailing && (
        <FerryScheduleModal sailing={openSailing} onClose={() => setOpenSailing(null)} />
      )}
    </Card>
  )
}
