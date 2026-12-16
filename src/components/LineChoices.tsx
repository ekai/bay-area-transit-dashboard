import { useEffect, useState } from 'react'
import { AGENCY_NAMES, agencyOf, badgeColor, badgeText, lineId, type Line } from '../lib/transit'

/** The lines at a stop to choose from; none chosen means all of them. */
export default function LineChoices({
  stopName,
  ids,
  chosen,
  onChange,
}: {
  stopName: string
  ids: string[]
  chosen: string[]
  onChange: (next: string[]) => void
}) {
  const [lines, setLines] = useState<Line[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const stops = ids.join()

  useEffect(() => {
    let current = true
    fetch(`/api/transit/lines?stops=${stops}`)
      .then(async (r) => {
        const body = (await r.json()) as { lines?: Line[]; error?: string }
        if (!current) return
        if (r.ok && body.lines) setLines(body.lines)
        else setError(body.error ?? 'Couldn’t load the lines')
      })
      .catch(() => {
        if (current) setError('Could not reach the dashboard server')
      })
    return () => {
      current = false
    }
  }, [stops])

  if (error) return <p className="mt-1 text-xs text-amber-400">{error}</p>
  if (!lines) return <p className="mt-1 text-xs text-slate-500">Finding its lines…</p>

  const shared = new Set(ids.map(agencyOf)).size > 1
  const toggle = (id: string) => {
    /** In the order listed, leaving out any that have stopped calling here. */
    const next = lines
      .map(lineId)
      .filter((x) => (x === id ? !chosen.includes(x) : chosen.includes(x)))
    onChange(next.length === lines.length ? [] : next)
  }
  const rowClass =
    'flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm text-slate-300 hover:bg-slate-700/60'

  return (
    <div
      role="group"
      aria-label={`Lines at ${stopName}`}
      className="mt-1 max-h-64 overflow-y-auto rounded border border-slate-700 p-1"
    >
      <label className={rowClass}>
        <input
          type="checkbox"
          checked={chosen.length === 0}
          onChange={() => onChange([])}
          className="shrink-0 accent-sky-500"
        />
        All lines
      </label>
      {lines.map((l) => (
        <label key={lineId(l)} className={rowClass}>
          <input
            type="checkbox"
            checked={chosen.includes(lineId(l))}
            onChange={() => toggle(lineId(l))}
            className="shrink-0 accent-sky-500"
          />
          <span
            className="min-w-[2rem] shrink-0 rounded px-1.5 py-0.5 text-center text-xs font-bold text-white"
            style={{ backgroundColor: badgeColor(l.agency, l.line) }}
          >
            {badgeText(l.line)}
          </span>
          <span className="min-w-0 flex-1">
            {l.destinations.join(', ')}
            {shared && (
              <span className="block text-[11px] text-slate-500">{AGENCY_NAMES[l.agency]}</span>
            )}
          </span>
        </label>
      ))}
    </div>
  )
}
