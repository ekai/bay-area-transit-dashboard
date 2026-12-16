import type { HouseholdSettings } from '../App'
import { rememberFarCards } from './farCards'

/** What can be changed; null for the last four goes back to following home. */
type SettingsChange = Partial<Pick<HouseholdSettings, 'home' | 'commute'>> & {
  bart?: HouseholdSettings['bart'] | null
  buses?: HouseholdSettings['buses'] | null
  roads?: HouseholdSettings['roads'] | null
  /** The server needs both ends. */
  ferry?: { from: string; to: string | null } | null
}

/** Saves to the server, for every device. Throws with a message that can be shown. */
export async function saveSettings(change: SettingsChange): Promise<void> {
  const r = await fetch('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(change),
  }).catch(() => {
    throw new Error('Could not reach the dashboard server')
  })
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as { error?: string }
    throw new Error(body.error ?? 'Couldn’t save the settings')
  }
  /** A new home can put different cards out of reach; the page may be about to reload. */
  const saved = (await r.json().catch(() => null)) as HouseholdSettings | null
  if (saved) rememberFarCards(saved.farCards)
}
