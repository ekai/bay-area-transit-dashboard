import { useEffect, useState } from 'react'
import type { HouseholdSettings } from '../App'
import { saveSettings } from '../lib/settings'
import ChoicePanel from './ChoicePanel'
import IconButton from './IconButton'

type BusPanel = NonNullable<HouseholdSettings['buses']>[number]

interface FoundStop {
  name: string
  /** One name covers the stops on each side of the street, and sometimes around the corner. */
  ids: string[]
}

interface StopLines {
  id: string
  lines: { line: string; destination: string }[]
}

/** The server takes this many too. */
const MAX_PANELS = 4

const samePanel = (a: BusPanel, b: BusPanel) => a.stop === b.stop && a.line === b.line

/** The AC Transit stops and lines that the phone widget and notifications follow. */
export default function BusPicker({
  panels: before,
  onSaved,
  onClose,
}: {
  panels: BusPanel[]
  onSaved: () => void
  onClose: () => void
}) {
  const [panels, setPanels] = useState(before)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<FoundStop[]>([])
  const [open, setOpen] = useState<FoundStop | null>(null)
  const [lines, setLines] = useState<StopLines[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  /** Debounced search; a reply to an older query can't overwrite a newer one. */
  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) return
    let current = true
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/transit/stops?agencies=AC&q=${encodeURIComponent(q)}`)
        const body = (await r.json()) as { stops?: FoundStop[]; error?: string }
        if (!current) return
        /** They come as "AC:55555"; here they're all AC Transit's. */
        setResults(
          (body.stops ?? []).map((s) => ({ ...s, ids: s.ids.map((id) => id.replace('AC:', '')) }))
        )
        setError(r.ok ? null : (body.error ?? 'Stop search failed'))
      } catch {
        if (current) setError('Could not reach the dashboard server')
      }
    }, 300)
    return () => {
      current = false
      clearTimeout(t)
    }
  }, [query])

  /** Which lines stop there, so each side of the street can be told apart by where it goes. */
  useEffect(() => {
    if (!open) return
    let current = true
    const ids = open.ids.slice(0, 12)
    fetch(`/api/actransit/lines?stops=${ids.join()}`)
      .then((r) => r.json())
      .then((body: { stops?: StopLines[] }) => {
        if (current) setLines(body.stops ?? ids.map((id) => ({ id, lines: [] })))
      })
      .catch(() => {
        if (current) setError('Could not reach the dashboard server')
      })
    return () => {
      current = false
    }
  }, [open])

  const full = panels.length >= MAX_PANELS
  const add = (panel: BusPanel) => setPanels([...panels, panel])

  const addButton = (panel: BusPanel, text: string) => {
    const added = panels.some((p) => samePanel(p, panel))
    return (
      <button
        key={text}
        type="button"
        disabled={added || full}
        onClick={() => add(panel)}
        className="block w-full rounded px-2 py-1 text-left text-sm text-slate-300 hover:bg-slate-700/60 disabled:cursor-not-allowed disabled:opacity-40"
      >
        {text}
        {added && <span className="ml-1.5 text-xs text-slate-500">added</span>}
      </button>
    )
  }

  return (
    <ChoicePanel
      onSave={async () => {
        await saveSettings({ buses: panels })
        onSaved()
      }}
      onReset={async () => {
        await saveSettings({ buses: null })
        onSaved()
      }}
      onClose={onClose}
    >
      <ul className="mb-2 space-y-1">
        {panels.map((p) => (
          <li key={`${p.stop}-${p.line ?? ''}`} className="flex items-center gap-2 text-sm">
            <span className="min-w-0 flex-1 text-slate-200">
              {p.line ? `Line ${p.line}` : 'All lines'}
              <span className="block truncate text-xs text-slate-500">
                {p.stopName} · stop {p.stop}
              </span>
            </span>
            <IconButton
              icon="✖️"
              label={`Remove ${p.line ? `line ${p.line}` : 'all lines'} at ${p.stopName}`}
              onClick={() => setPanels(panels.filter((x) => x !== p))}
            />
          </li>
        ))}
        {panels.length === 0 && <li className="text-sm text-slate-500">No stops yet</li>}
      </ul>

      <input
        type="search"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setOpen(null)
          setLines(null)
        }}
        placeholder="Search stops, e.g. Broadway & 14th"
        aria-label="Search AC Transit stops"
        className="w-full rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-base text-slate-100 focus:border-sky-500 focus:outline-none"
      />
      {full && (
        <p className="mt-1 text-xs text-slate-500">
          That’s the most it can show. Remove one to add another.
        </p>
      )}
      {error && <p className="mt-1 text-xs text-amber-400">{error}</p>}

      {!open && query.trim().length >= 2 && results.length > 0 && (
        <ul className="mt-2 max-h-48 space-y-0.5 overflow-y-auto">
          {results.map((s) => (
            <li key={s.ids.join()}>
              <button
                type="button"
                onClick={() => {
                  setLines(null)
                  setOpen(s)
                }}
                className="w-full rounded px-2 py-1 text-left text-sm text-slate-300 hover:bg-slate-700/60"
              >
                {s.name}
              </button>
            </li>
          ))}
        </ul>
      )}

      {open && (
        <div className="mt-2">
          <p className="text-sm text-slate-200">{open.name}</p>
          {!lines && !error && <p className="text-xs text-slate-500">Finding its lines…</p>}
          <div className="max-h-64 overflow-y-auto">
            {lines?.map((s) => (
              <div key={s.id} className="mt-1.5">
                <p className="text-xs text-slate-500">Stop {s.id}</p>
                {addButton({ stop: s.id, stopName: open.name }, 'All lines')}
                {[...new Set(s.lines.map((l) => l.line))].map((line) =>
                  addButton(
                    { stop: s.id, stopName: open.name, line },
                    `${line} · ${s.lines
                      .filter((l) => l.line === line)
                      .map((l) => l.destination)
                      .filter(Boolean)
                      .join(', ')}`
                  )
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </ChoicePanel>
  )
}
