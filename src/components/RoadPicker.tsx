import { useEffect, useState } from 'react'
import { saveSettings } from '../lib/settings'
import ChoicePanel from './ChoicePanel'

/** Which bridges the Traffic card lists incidents for, and whether it covers the tubes. */
export default function RoadPicker({
  bridges: bridgesBefore,
  tubes: tubesBefore,
  onSaved,
  onClose,
}: {
  bridges: string[]
  tubes: boolean
  onSaved: () => void
  onClose: () => void
}) {
  const [all, setAll] = useState<{ id: string; name: string }[]>([])
  const [failed, setFailed] = useState(false)
  const [bridges, setBridges] = useState(bridgesBefore)
  const [tubes, setTubes] = useState(tubesBefore)

  useEffect(() => {
    let current = true
    fetch('/api/traffic/bridges')
      .then((r) => r.json())
      .then((body: { bridges: { id: string; name: string }[] }) => current && setAll(body.bridges))
      .catch(() => current && setFailed(true))
    return () => {
      current = false
    }
  }, [])

  const row = (key: string, name: string, checked: boolean, onChange: () => void) => (
    <label key={key} className="flex items-center gap-2 py-0.5 text-sm text-slate-200">
      <input type="checkbox" checked={checked} onChange={onChange} className="accent-sky-500" />
      {name}
    </label>
  )

  return (
    <ChoicePanel
      canSave={all.length > 0}
      onSave={async () => {
        await saveSettings({ roads: { bridges, tubes } })
        onSaved()
      }}
      onReset={async () => {
        await saveSettings({ roads: null })
        onSaved()
      }}
      onClose={onClose}
    >
      {failed && <p className="text-xs text-amber-400">Could not reach the dashboard server</p>}
      {all.map((b) =>
        row(b.id, b.name, bridges.includes(b.id), () =>
          setBridges(
            bridges.includes(b.id) ? bridges.filter((x) => x !== b.id) : [...bridges, b.id]
          )
        )
      )}
      {all.length > 0 &&
        row('tubes', 'Webster & Posey tubes (Alameda–Oakland)', tubes, () => setTubes(!tubes))}
    </ChoicePanel>
  )
}
