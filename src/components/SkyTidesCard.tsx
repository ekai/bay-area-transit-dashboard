import { useState } from 'react'
import type { MoonData, SunData, TideData } from '../App'
import { formatClockTime } from '../lib/tideCurve'
import AlertBox from './AlertBox'
import Card from './Card'
import { DstNote, SunMoonPanels } from './SunMoon'
import TideWaveChart from './TideWaveChart'
import TideWeeklyChart from './TideWeeklyChart'
import TideDailyChart from './TideDailyChart'

/**
 * The upcoming-tides list can span past midnight into the next day, so every entry gets its
 * weekday alongside the time rather than relying on the card's single "Today's/Tomorrow's" header.
 */
const TIDE_SAFE_THRESHOLD_FT = 2.5

function tideHeightClasses(value: number): string {
  return value >= TIDE_SAFE_THRESHOLD_FT
    ? 'bg-emerald-500/20 text-emerald-300'
    : 'bg-red-500/20 text-red-200'
}

function formatTideTime(t: string): string {
  const [datePart, timePart] = t.split(' ')
  if (!timePart) return t
  const timeStr = formatClockTime(timePart)
  if (!datePart) return timeStr
  const [y, mo, d] = datePart.split('-').map(Number)
  if (!y || !mo || !d) return timeStr
  const weekday = new Date(y, mo - 1, d).toLocaleDateString('en-US', { weekday: 'short' })
  return `${weekday} ${timeStr}`
}

interface Props {
  tides: TideData | null
  moon: MoonData | null
  sun: SunData | null
}

export default function SkyTidesCard({ tides, moon, sun }: Props) {
  const [view, setView] = useState<'current' | 'daily' | 'weekly'>('current')
  const [dayIndex, setDayIndex] = useState(0)
  const loading = !tides && !moon && !sun
  const alerts = tides?.alerts ?? []

  if (loading) {
    return (
      <Card title="Sun, Moon & Tides" icon="🌙">
        <div className="animate-pulse h-24 bg-slate-700/50 rounded" />
      </Card>
    )
  }

  return (
    <Card title="Sun, Moon & Tides" icon="🌙">
      <div className="space-y-4">
        <SunMoonPanels sun={sun} moon={moon} />
        {sun?.nextDst && <DstNote change={sun.nextDst} />}

        {tides && (
          <div>
            <div className="flex items-center justify-between mb-2">
              <div>
                <p className="text-sm font-medium text-slate-400">
                  {view === 'weekly'
                    ? "This week's tides"
                    : view === 'daily'
                      ? `Tides for ${tides.weekly?.[dayIndex]?.label ?? '—'}`
                      : tides.isTomorrow
                        ? "Tomorrow's tides"
                        : "Today's tides"}
                </p>
                {tides.station && <p className="text-xs text-slate-500">At {tides.station}</p>}
              </div>
              {!tides.error && (
                <div className="flex items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setView('current')}
                    className={
                      view === 'current'
                        ? 'font-semibold text-sky-400'
                        : 'text-slate-500 hover:text-slate-300'
                    }
                  >
                    Current
                  </button>
                  <span className="text-slate-600">·</span>
                  <button
                    type="button"
                    onClick={() => setView('daily')}
                    className={
                      view === 'daily'
                        ? 'font-semibold text-sky-400'
                        : 'text-slate-500 hover:text-slate-300'
                    }
                  >
                    Daily
                  </button>
                  <span className="text-slate-600">·</span>
                  <button
                    type="button"
                    onClick={() => setView('weekly')}
                    className={
                      view === 'weekly'
                        ? 'font-semibold text-sky-400'
                        : 'text-slate-500 hover:text-slate-300'
                    }
                  >
                    Weekly
                  </button>
                </div>
              )}
            </div>
            {tides.error ? (
              <p className="text-amber-400 text-sm">{tides.error}</p>
            ) : view === 'weekly' ? (
              <div className="space-y-3">
                {tides.weekly && tides.weekly.length > 0 && <TideWeeklyChart tides={tides} />}
                {tides.weekly && tides.weekly.length > 0 ? (
                  tides.weekly.map((day) => (
                    <div key={day.date}>
                      <p className="text-xs font-medium text-slate-500 mb-1">{day.label}</p>
                      <div className="flex flex-wrap gap-2">
                        {day.predictions.map((p, i) => (
                          <span
                            key={i}
                            className={`px-2 py-1 rounded text-sm ${tideHeightClasses(p.value)}`}
                          >
                            {p.type === 'H' ? '↑' : '↓'}{' '}
                            {formatClockTime(p.time.split(' ')[1] ?? '')} ({p.value.toFixed(1)} ft)
                          </span>
                        ))}
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="text-slate-500 text-sm">Weekly forecast unavailable</p>
                )}
              </div>
            ) : view === 'daily' ? (
              <div>
                {tides.weekly && tides.weekly.length > 0 ? (
                  (() => {
                    const lastIndex = tides.weekly.length - 1
                    const safeIndex = Math.min(dayIndex, lastIndex)
                    const day = tides.weekly[safeIndex]
                    return (
                      <>
                        <div className="flex items-center justify-center gap-3 mb-2">
                          <button
                            type="button"
                            onClick={() => setDayIndex((i) => Math.max(0, i - 1))}
                            disabled={safeIndex === 0}
                            aria-label="Previous day"
                            className="px-2 py-1 rounded text-slate-400 hover:text-sky-400 hover:bg-slate-700/40 disabled:opacity-30 disabled:hover:text-slate-400 disabled:hover:bg-transparent"
                          >
                            ‹
                          </button>
                          <span className="text-sm font-medium text-slate-300 min-w-16 text-center">
                            {day.label}
                          </span>
                          <button
                            type="button"
                            onClick={() => setDayIndex((i) => Math.min(lastIndex, i + 1))}
                            disabled={safeIndex === lastIndex}
                            aria-label="Next day"
                            className="px-2 py-1 rounded text-slate-400 hover:text-sky-400 hover:bg-slate-700/40 disabled:opacity-30 disabled:hover:text-slate-400 disabled:hover:bg-transparent"
                          >
                            ›
                          </button>
                        </div>
                        <TideDailyChart day={day} />
                        <div className="flex flex-wrap justify-center gap-2 mt-3">
                          {day.predictions.map((p, i) => (
                            <span
                              key={i}
                              className={`px-2 py-1 rounded text-sm ${tideHeightClasses(p.value)}`}
                            >
                              {p.type === 'H' ? '↑' : '↓'}{' '}
                              {formatClockTime(p.time.split(' ')[1] ?? '')} ({p.value.toFixed(1)}{' '}
                              ft)
                            </span>
                          ))}
                        </div>
                      </>
                    )
                  })()
                ) : (
                  <p className="text-slate-500 text-sm">Daily forecast unavailable</p>
                )}
              </div>
            ) : (
              <>
                <TideWaveChart tides={tides} />
                <div className="flex flex-wrap gap-2 mt-3">
                  {tides.predictions?.slice(0, 6).map((p, i) => (
                    <span
                      key={i}
                      className={`px-2 py-1 rounded text-sm ${tideHeightClasses(p.value)}`}
                    >
                      {p.type === 'H' ? '↑' : '↓'} {formatTideTime(p.time)} ({p.value.toFixed(1)}{' '}
                      ft)
                    </span>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {alerts.length > 0 && (
          <AlertBox
            id="tides"
            title={alerts.length === 1 ? alerts[0].title : 'Tide & weather alerts'}
            count={alerts.length}
            content={alerts.map((a) => `${a.title} ${a.detail ?? ''}`).join('|')}
          >
            <ul className="space-y-2 mt-1">
              {alerts.map((alert, i) => (
                <li key={i} className="text-sm">
                  {alerts.length > 1 && <p className="text-amber-100/95">{alert.title}</p>}
                  {alert.detail && <p className="text-amber-200/70 text-xs mt-1">{alert.detail}</p>}
                  {alert.url && (
                    <a
                      href={alert.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1 inline-block text-xs text-amber-400/80 hover:underline"
                    >
                      National Weather Service →
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </AlertBox>
        )}
      </div>
    </Card>
  )
}
