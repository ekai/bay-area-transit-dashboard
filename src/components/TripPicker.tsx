import { useEffect, useState } from 'react'
import ChoicePanel from './ChoicePanel'

interface Place {
  id: string
  name: string
  /** Those one train or boat reaches from here. */
  direct: string[]
}

const selectClass =
  'mt-1 w-full rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-base text-slate-100 focus:border-sky-500 focus:outline-none'

interface Props {
  /** An endpoint answering `{ places }`. */
  placesUrl: string
  from: string
  to: string | null
  /** The choice for no particular destination; without it one has to be picked. */
  anywhere?: string
  /** null goes back to following home. */
  onSave: (trip: { from: string; to: string | null } | null) => Promise<void>
  onClose: () => void
}

/** Where to board, and where to, among the places a single train or boat connects. */
export default function TripPicker({
  placesUrl,
  from: fromBefore,
  to: toBefore,
  anywhere,
  onSave,
  onClose,
}: Props) {
  const [places, setPlaces] = useState<Place[]>([])
  const [error, setError] = useState<string | null>(null)
  const [from, setFrom] = useState(fromBefore)
  const [to, setTo] = useState(toBefore ?? '')

  useEffect(() => {
    let current = true
    fetch(placesUrl)
      .then((r) => r.json())
      .then((body: { places?: Place[]; error?: string }) => {
        if (!current) return
        if (body.places) setPlaces(body.places)
        else setError(body.error ?? 'Couldn’t load the list')
      })
      .catch(() => {
        if (current) setError('Could not reach the dashboard server')
      })
    return () => {
      current = false
    }
  }, [placesUrl])

  const loading = places.length === 0
  const direct = places.find((p) => p.id === from)?.direct ?? []

  const chooseFrom = (id: string) => {
    setFrom(id)
    const next = places.find((p) => p.id === id)?.direct ?? []
    if (next.includes(to)) return
    /** With one way to go there's nothing to choose. */
    setTo(anywhere === undefined && next.length === 1 ? next[0] : '')
  }

  return (
    <ChoicePanel
      canSave={direct.includes(to) || (to === '' && anywhere !== undefined && !loading)}
      onSave={() => onSave({ from, to: to || null })}
      onReset={() => onSave(null)}
      onClose={onClose}
    >
      {error && <p className="text-xs text-amber-400">{error}</p>}
      {loading && !error && <p className="text-xs text-slate-500">Loading…</p>}
      <label className="block text-xs text-slate-400">
        From
        <select
          value={places.some((p) => p.id === from) ? from : ''}
          onChange={(e) => chooseFrom(e.target.value)}
          className={selectClass}
          disabled={loading}
        >
          {!places.some((p) => p.id === from) && <option value="" disabled />}
          {places.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <label className="mt-2 block text-xs text-slate-400">
        To
        <select
          value={direct.includes(to) ? to : ''}
          onChange={(e) => setTo(e.target.value)}
          className={selectClass}
          disabled={loading}
        >
          {anywhere !== undefined ? (
            <option value="">{anywhere}</option>
          ) : (
            !direct.includes(to) && (
              <option value="" disabled>
                {loading ? '' : 'Choose…'}
              </option>
            )
          )}
          {places
            .filter((p) => direct.includes(p.id))
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
        </select>
      </label>
    </ChoicePanel>
  )
}
