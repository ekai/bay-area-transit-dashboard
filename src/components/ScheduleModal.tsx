import { useEffect, type ReactNode } from 'react'

interface Props {
  title: string
  /** Under the title, e.g. "Inbound · 42 stops". */
  subtitle?: string
  ariaLabel: string
  onClose: () => void
  children: ReactNode
}

/** The dimmed overlay and panel shared by the bus and ferry schedule popups. */
export default function ScheduleModal({ title, subtitle, ariaLabel, onClose, children }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      className="safe-area-pad [--safe-pad:1rem] fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
    >
      <div
        className="bg-slate-800 rounded-xl border border-slate-600 shadow-xl max-w-md w-full max-h-[85vh] overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 p-4 border-b border-slate-700">
          <div className="min-w-0">
            <h3 className="text-lg font-semibold text-slate-100">{title}</h3>
            {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-200 p-1 rounded focus:outline-none focus:ring-2 focus:ring-sky-500"
            aria-label="Close"
          >
            ×
          </button>
        </div>
        <div className="p-4 overflow-y-auto">{children}</div>
      </div>
    </div>
  )
}
