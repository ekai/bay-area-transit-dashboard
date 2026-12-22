import { useEffect, useState } from 'react'
import { AGENCY_NAMES, agencyOf, type Agency } from '../lib/transit'
import { reloadOnReturn } from '../lib/visibility'
import AlertBox from './AlertBox'

interface TransitAlert {
  agency: Agency
  header: string
  description?: string
  url?: string
  /** Which of the stops asked about, and which lines there; null for all of them. */
  stops: { id: string; lines: string[] | null }[]
}

interface Stop {
  name: string
  ids: string[]
  /** Chosen ones, "SF:N:0". */
  lines?: string[]
}

/** The server keeps them longer; this is how soon a new one shows. */
const REFRESH_MS = 5 * 60 * 1000

/** The lines a stop shows that an alert is about: null for all of them, undefined for none. */
function linesAt(alert: TransitAlert, stop: Stop): string[] | null | undefined {
  const here = alert.stops.filter((s) => stop.ids.includes(s.id))
  const chosen = stop.lines
    ?.map((id) => id.split(':'))
    .filter(([agency]) => agency === alert.agency)
    .map(([, line]) => line)
  /** None of its lines are chosen here, only the other operator's. */
  if (here.length === 0 || chosen?.length === 0) return undefined
  if (here.some((s) => s.lines === null)) return null
  const lines = [...new Set(here.flatMap((s) => s.lines ?? []))]
  const shown = chosen ? lines.filter((l) => chosen.includes(l)) : lines
  return shown.length > 0 ? shown : undefined
}

/** Service alerts for the stops on the card, and only for the lines chosen there. */
export default function TransitAlerts({ boxId, stops }: { boxId: string; stops: Stop[] }) {
  const [alerts, setAlerts] = useState<TransitAlert[]>([])
  const ids = stops.flatMap((s) => s.ids).join(',')

  useEffect(() => {
    if (!ids) return
    let current = true
    const load = async () => {
      try {
        const r = await fetch(`/api/transit/alerts?stops=${ids}`)
        const body = (await r.json()) as { alerts?: TransitAlert[] }
        if (current && r.ok) setAlerts(body.alerts ?? [])
      } catch {
        /** Keep what's on screen; the next refresh tries again. */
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
  }, [ids])

  const shown = alerts.flatMap((alert) => {
    const at = stops.flatMap((stop) => {
      const lines = linesAt(alert, stop)
      return lines === undefined ? [] : [{ name: stop.name, lines }]
    })
    if (at.length === 0) return []
    /** "STOP TEMP. MOVED Board on other side of 30th" doesn't say which stop, or always the line. */
    const lines = [...new Set(at.flatMap((s) => s.lines ?? []))]
    const unsaid = lines.filter((l) => !alert.header.includes(l))
    const ofAgency = stops.filter((s) => s.ids.some((id) => agencyOf(id) === alert.agency))
    const about = [
      AGENCY_NAMES[alert.agency],
      unsaid.length > 0 && unsaid.join(', '),
      at.length < ofAgency.length && at.map((s) => s.name).join(', '),
    ]
    return [{ ...alert, about: about.filter(Boolean).join(' · ') }]
  })
  if (shown.length === 0) return null

  return (
    <AlertBox
      id={boxId}
      title="Service alerts"
      count={shown.length}
      content={shown.map((a) => `${a.header} ${a.description ?? ''}`).join('|')}
      className="mt-4"
    >
      <ul className="mt-1 space-y-2">
        {shown.map((a, i) => (
          <li key={i} className="text-sm">
            <p className="text-amber-100/95">{a.header}</p>
            <p className="text-[11px] text-amber-200/60">{a.about}</p>
            {a.description && (
              <p className="mt-1 line-clamp-6 whitespace-pre-line text-xs text-amber-200/70">
                {a.description}
              </p>
            )}
            {a.url && (
              <a
                href={a.url}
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
    </AlertBox>
  )
}
