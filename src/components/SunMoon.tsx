import type { MoonData, SunData } from '../App'

const PANEL = 'rounded-lg bg-slate-900/40 px-3 py-2.5'

/** Today's sun and tonight's moon, side by side. Either can fail without taking the other along. */
export function SunMoonPanels({ sun, moon }: { sun: SunData | null; moon: MoonData | null }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <div className={PANEL}>
        {!sun ? (
          <div className="h-16 animate-pulse rounded bg-slate-700/50" />
        ) : sun.error ? (
          <p className="text-sm text-amber-400">{sun.error}</p>
        ) : (
          <>
            <dl className="space-y-1">
              <div className="flex items-baseline justify-between gap-2">
                <dt className="text-xs text-slate-400">Sunrise</dt>
                <dd className="whitespace-nowrap text-sm font-medium text-sky-300">
                  {sun.sunrise}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <dt className="text-xs text-slate-400">Sunset</dt>
                <dd className="whitespace-nowrap text-sm font-medium text-amber-400">
                  {sun.sunset}
                </dd>
              </div>
            </dl>
            <p className="mt-1.5 text-xs text-slate-500">{sun.dayLength} of daylight</p>
          </>
        )}
      </div>
      <div className={`${PANEL} flex items-center gap-2.5`}>
        {!moon ? (
          <div className="h-16 w-full animate-pulse rounded bg-slate-700/50" />
        ) : moon.error ? (
          <p className="text-sm text-amber-400">{moon.error}</p>
        ) : (
          <>
            <span className="text-3xl">{moon.emoji}</span>
            <div className="min-w-0">
              <p className="text-sm font-medium leading-tight text-slate-200">
                {moon.phase ?? '—'}
              </p>
              {moon.illumination != null && (
                <p className="mt-0.5 text-xs text-slate-500">{moon.illumination}% lit</p>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function whenLabel(daysAway: number): string {
  if (daysAway === 0) return 'today'
  if (daysAway === 1) return 'tomorrow'
  return `in ${daysAway} days`
}

/** Shown only within 30 days of a clock change (the server omits it otherwise). */
export function DstNote({ change }: { change: NonNullable<SunData['nextDst']> }) {
  const amount = change.minutes === 60 ? '1 hour' : `${change.minutes} min`
  /** Noon UTC on the date keeps the weekday right in any viewer timezone. */
  const day = new Date(`${change.date}T12:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })
  return (
    <div>
      <p className="text-sm text-violet-300">
        🕑 Clocks {change.direction === 'back' ? 'fall back' : 'spring forward'} {amount}
      </p>
      <p className="text-xs text-slate-500 mt-0.5">
        {day}, {change.time} · {whenLabel(change.daysAway)} · sunsets {amount}{' '}
        {change.direction === 'back' ? 'earlier' : 'later'}
      </p>
    </div>
  )
}
