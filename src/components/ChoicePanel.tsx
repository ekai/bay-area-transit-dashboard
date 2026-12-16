import { useState, type ReactNode } from 'react'

interface Props {
  children: ReactNode
  /** Saves the choice; a thrown error's message is shown. */
  onSave: () => Promise<void>
  /** Goes back to what's picked from the home location. */
  onReset: () => Promise<void>
  onClose: () => void
  canSave?: boolean
}

/**
 * The frame around a card's own settings (BART stations, bus stops, bridges). These are the
 * household's, not the device's: the phone widgets and alerts follow them too.
 */
export default function ChoicePanel({ children, onSave, onReset, onClose, canSave = true }: Props) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await action()
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
      setBusy(false)
    }
  }

  return (
    <div className="mb-3 rounded-lg bg-slate-900/60 p-3">
      {children}
      {error && <p className="mt-2 text-xs text-amber-400">{error}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy || !canSave}
          onClick={() => void run(onSave)}
          className="rounded bg-sky-600 px-3 py-1 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-60"
        >
          {busy ? 'Saving…' : 'Save'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onClose}
          className="rounded px-2 py-1 text-xs text-slate-400 hover:text-slate-200"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void run(onReset)}
          className="ml-auto rounded px-2 py-1 text-xs text-slate-400 hover:text-slate-200"
        >
          Use nearest to home
        </button>
      </div>
      <p className="mt-2 text-xs text-slate-500">
        For every device, and the phone widgets and alerts
      </p>
    </div>
  )
}
