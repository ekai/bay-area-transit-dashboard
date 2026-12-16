import { useState } from 'react'
import type { BARTData } from '../App'
import { saveSettings } from '../lib/settings'
import Card from './Card'
import AlertBox from './AlertBox'
import IconButton from './IconButton'
import TripPicker from './TripPicker'

const NOTICE_ICON = { elevator: '🛗', escalator: '↗️', news: '📣' } as const

/** Escalator/elevator outages and access news (parking, closures) for the boarding station. */
function StationNotices({
  station,
  notices,
}: {
  station: NonNullable<BARTData['from']>
  notices: NonNullable<BARTData['stationNotices']>
}) {
  return (
    <AlertBox
      id="bart-station"
      title={`${station.name} station`}
      count={notices.length}
      content={notices.map((n) => `${n.title} ${n.detail ?? ''}`).join('|')}
      className="mt-4"
    >
      <ul className="space-y-2.5 mt-1">
        {notices.map((n, i) => (
          <li key={i} className="flex gap-2 text-sm">
            <span aria-hidden className="shrink-0">
              {NOTICE_ICON[n.kind]}
            </span>
            <div className="min-w-0">
              <p className="text-amber-100/95">
                {n.title}
                {n.date && <span className="ml-1.5 text-xs text-amber-200/60">{n.date}</span>}
              </p>
              {n.detail && (
                <p className="text-amber-200/70 text-xs mt-1 line-clamp-4">{n.detail}</p>
              )}
              {n.url && (
                <a
                  href={n.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-block text-xs text-amber-400/80 hover:underline"
                >
                  Details →
                </a>
              )}
            </div>
          </li>
        ))}
      </ul>
      <a
        href={station.url}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-2 inline-block text-xs text-amber-400/80 hover:underline"
      >
        {station.name} station page →
      </a>
    </AlertBox>
  )
}

interface Props {
  data: BARTData | null
  /** The stations were changed: the card needs new data. */
  onChosen: () => void
}

export default function BARTCard({ data, onChosen }: Props) {
  const [picking, setPicking] = useState(false)
  if (!data) {
    return (
      <Card title="BART" icon="🚇">
        <div className="animate-pulse h-24 bg-slate-700/50 rounded" />
      </Card>
    )
  }

  const trains = data.nextTrains ?? []
  const advisories = data.advisories ?? []
  const stationNotices = data.stationNotices ?? []

  const { from, to } = data
  const title = from ? `BART: ${from.name}${to ? ` → ${to.name}` : ''}` : 'BART'

  if (data.error && trains.length === 0) {
    return (
      <Card title={title} icon="🚇">
        <p className="text-amber-400">{data.error}</p>
      </Card>
    )
  }

  return (
    <Card title={title} icon="🚇">
      {advisories.length > 0 && (
        <AlertBox
          id="bart-advisories"
          title="Delays / Advisories"
          count={advisories.length}
          content={advisories.join('|')}
          className="mb-4"
        >
          {advisories.map((a, i) => (
            <p key={i} className="text-sm text-amber-200 mt-1">
              {a}
            </p>
          ))}
        </AlertBox>
      )}
      <div className="mb-3 flex items-center gap-2">
        <p className="min-w-0 flex-1 text-slate-400 text-sm">
          {to ? `Next trains to ${to.name}` : 'Next trains, all directions'}
        </p>
        {from && !picking && (
          <IconButton icon="✏️" label="Change stations" onClick={() => setPicking(true)} />
        )}
      </div>
      {from && picking && (
        <TripPicker
          placesUrl="/api/bart/stations"
          from={from.id}
          to={to?.id ?? null}
          anywhere="Anywhere (every train)"
          onSave={async (bart) => {
            await saveSettings({ bart })
            onChosen()
          }}
          onClose={() => setPicking(false)}
        />
      )}
      <div className="space-y-2">
        {trains.length === 0 ? (
          <p className="text-slate-500">
            {to ? 'No direct trains right now' : 'No trains currently'}
          </p>
        ) : (
          trains.map((t, i) => (
            <div
              key={i}
              className={`flex justify-between items-center gap-3 py-2 px-3 rounded ${
                i === 0 ? 'bg-emerald-500/20 border border-emerald-500/50' : 'bg-slate-700/30'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className={i === 0 ? 'font-bold text-emerald-300' : 'text-slate-300'}>
                  {t.departureTime ?? t.minutes}
                </span>
                {t.minutes !== 'Leaving' && t.minutes !== (t.departureTime ?? '') && (
                  <span className="text-slate-500 text-sm">({t.minutes} min)</span>
                )}
                {t.delay ? (
                  <span className="text-xs text-amber-400">+{t.delay} min late</span>
                ) : null}
                {t.color && (
                  <span
                    className="shrink-0 w-3 h-3 rounded-full border border-white/30"
                    style={{ backgroundColor: t.hexcolor ?? undefined }}
                    title={t.color}
                  />
                )}
              </div>
              <span className="text-slate-400 text-sm truncate" title={t.destination ?? undefined}>
                {t.color && (
                  <span className="capitalize mr-1.5 text-slate-500">{t.color.toLowerCase()}</span>
                )}
                {t.destination ?? t.direction}
              </span>
            </div>
          ))
        )}
      </div>
      {from && stationNotices.length > 0 && (
        <StationNotices station={from} notices={stationNotices} />
      )}
    </Card>
  )
}
