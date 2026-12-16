import { useState } from 'react'
import type { HouseholdSettings } from '../App'
import { locateDevice } from '../lib/deviceLocation'
import { findPlace, nameSpot } from '../lib/places'
import { saveSettings } from '../lib/settings'
import ScheduleModal from './ScheduleModal'

type Home = HouseholdSettings['home']
type Change = Partial<Pick<HouseholdSettings, 'home' | 'commute'>>

/** A typed address, ZIP or town → a home, with its town and a place to look weather up by. */
async function findHome(q: string): Promise<Home> {
  const p = await findPlace(q)
  const town = p.town ?? p.label.split(',')[0]
  return {
    /** A ZIP alone reads better as its town. */
    label: /^\d{5}$/.test(q) ? town : p.label,
    town,
    weatherPlace: p.zip ?? `${town}, CA`,
    lat: p.lat,
    lng: p.lng,
  }
}

const inputClass =
  'w-full min-w-0 rounded border border-slate-600 bg-slate-700 px-2 py-1.5 text-base text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none disabled:opacity-60'

/**
 * "Where are you?": asked once on a new copy of the dashboard, and reopened from the customize
 * panel. The answer is saved on the server, so every device starts from it. A field left as it
 * was isn't sent, which keeps hand-edited settings intact.
 */
export default function HomeSetup({
  settings,
  onClose,
}: {
  settings: HouseholdSettings
  onClose: () => void
}) {
  const firstRun = !settings.saved
  const homeBefore = firstRun ? '' : settings.home.label
  const commuteBefore = settings.commute?.label ?? ''
  const [homeText, setHomeText] = useState(homeBefore)
  const [commuteText, setCommuteText] = useState(commuteBefore)
  /** Set by "Use my location", and used for as long as the field isn't typed in. */
  const [spot, setSpot] = useState<Home | null>(null)
  const [busy, setBusy] = useState<'locating' | 'saving' | null>(null)
  const [error, setError] = useState<string | null>(null)

  const useMyLocation = () => {
    setBusy('locating')
    setError(null)
    locateDevice((found) => {
      if (found.kind !== 'found') {
        setBusy(null)
        setError(
          found.kind === 'unavailable' ? `Type an address instead: ${found.reason}.` : 'Try again.'
        )
        return
      }
      void nameSpot(found.lat, found.lng).then((name) => {
        setBusy(null)
        if (!name) {
          setError('Couldn’t tell which town that is. Type an address instead.')
          return
        }
        const town = name.split(',')[0]
        setSpot({ label: town, town, weatherPlace: name, lat: found.lat, lng: found.lng })
        setHomeText(name)
      })
    })
  }

  const save = async (build: () => Promise<Change>) => {
    setBusy('saving')
    setError(null)
    try {
      await saveSettings(await build())
      /** Nearly every card depends on this, so start over rather than refetch piecemeal. */
      window.location.reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
      setBusy(null)
    }
  }

  const submit = () =>
    save(async () => {
      const home = homeText.trim()
      const commute = commuteText.trim()
      const change: Change = {}
      if (spot) change.home = spot
      else if (home !== homeBefore) {
        if (!home) throw new Error('Enter where you are')
        change.home = await findHome(home)
      } else if (firstRun) throw new Error('Enter where you are')
      if (commute !== commuteBefore) {
        if (commute) {
          const { label, address, lat, lng } = await findPlace(commute)
          change.commute = { label, ...(address ? { address } : {}), lat, lng }
        } else change.commute = null
      }
      return change
    })

  return (
    <ScheduleModal
      title={firstRun ? 'Where are you?' : 'Home and commute'}
      subtitle="For every device that uses this dashboard"
      ariaLabel="Set the dashboard’s home location"
      onClose={onClose}
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <div>
          <label htmlFor="setup-home" className="mb-1 block text-sm text-slate-300">
            Home
          </label>
          <input
            id="setup-home"
            type="text"
            value={homeText}
            onChange={(e) => {
              setHomeText(e.target.value)
              setSpot(null)
            }}
            disabled={busy !== null}
            placeholder="Address, ZIP or town"
            maxLength={200}
            autoComplete="off"
            className={inputClass}
          />
          <button
            type="button"
            onClick={useMyLocation}
            disabled={busy !== null}
            className="mt-1.5 text-sm text-sky-400 hover:text-sky-300 disabled:opacity-60"
          >
            {busy === 'locating' ? 'Finding you…' : '📍 Use my location'}
          </button>
          <p className="mt-1 text-xs text-slate-500">
            Anywhere in the Bay Area. Drive times start here, so an address is best for those.
          </p>
        </div>
        <div>
          <label htmlFor="setup-commute" className="mb-1 block text-sm text-slate-300">
            Where you usually drive <span className="text-slate-500">(optional)</span>
          </label>
          <input
            id="setup-commute"
            type="text"
            value={commuteText}
            onChange={(e) => setCommuteText(e.target.value)}
            disabled={busy !== null}
            placeholder="Address or place"
            maxLength={200}
            autoComplete="off"
            className={inputClass}
          />
        </div>
        {error && (
          <p role="alert" className="text-sm text-amber-400">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={busy !== null}
            className="rounded bg-sky-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-sky-500 disabled:opacity-60"
          >
            {busy === 'saving' ? 'Saving…' : 'Save'}
          </button>
          {firstRun && (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void save(async () => ({}))}
              className="text-sm text-slate-400 hover:text-slate-200 disabled:opacity-60"
            >
              Skip, and start at the Embarcadero
            </button>
          )}
        </div>
        <p className="text-xs text-slate-500">
          Saved on your dashboard’s own server. Addresses are looked up with OpenStreetMap.
        </p>
      </form>
    </ScheduleModal>
  )
}
