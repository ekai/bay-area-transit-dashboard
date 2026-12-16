import { useState } from 'react'
import type { ActransitCombinedData, HouseholdSettings } from '../App'
import Card from './Card'
import { ActransitRouteSection } from './ActransitDeparturesCard'
import BusPicker from './BusPicker'
import IconButton from './IconButton'
import NeedsKey from './NeedsKey'

interface Props {
  data: ActransitCombinedData | null
  /** The household's chosen stops; undefined when they follow home. */
  chosen: HouseholdSettings['buses']
  onChosen: () => void
}

export default function ActransitCard({ data, chosen, onChosen }: Props) {
  const [picking, setPicking] = useState(false)

  if (!data) {
    return (
      <Card title="AC Transit" icon="🚌">
        <div className="space-y-4">
          <div className="animate-pulse h-16 bg-slate-700/50 rounded" />
          <div className="animate-pulse h-16 bg-slate-700/50 rounded" />
        </div>
      </Card>
    )
  }

  const panels = data.panels ?? []

  return (
    <Card title="AC Transit" icon="🚌">
      <div className="mb-4 flex items-center gap-2">
        <p className="min-w-0 flex-1 text-slate-500 text-xs">Real-time departures</p>
        {!picking && !data.needsKey && (
          <IconButton icon="✏️" label="Change stops" onClick={() => setPicking(true)} />
        )}
      </div>
      {picking && (
        <BusPicker
          panels={
            chosen ??
            panels.map((p) => ({
              stop: p.stopCode,
              stopName: p.stopName,
              ...(p.line ? { line: p.line } : {}),
            }))
          }
          onSaved={onChosen}
          onClose={() => setPicking(false)}
        />
      )}
      {data.error && <p className="text-amber-400 text-sm">{data.error}</p>}
      {data.needsKey && <NeedsKey name={data.needsKey} what="AC Transit buses need" />}
      {panels.length === 0 && !data.error && !data.needsKey && !picking && (
        <p className="text-sm text-slate-500">
          No AC Transit stop chosen, and none within a mile of home.
        </p>
      )}
      {panels.map((panel, i) => (
        <div key={`${panel.stopCode}-${panel.line ?? ''}`}>
          {i > 0 && <div className="my-6 border-t border-slate-700" />}
          <ActransitRouteSection data={panel} accent={i % 2 === 0 ? 'violet' : 'emerald'} />
        </div>
      ))}
    </Card>
  )
}
