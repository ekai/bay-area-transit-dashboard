import { useId, useState, type ReactNode } from 'react'

const STORAGE_KEY = 'collapsedAlerts'

/** Short, stable fingerprint of the alerts' text (djb2) — what "collapsed" is remembered against. */
function fingerprint(s: string): string {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
  return (h >>> 0).toString(36)
}

function readCollapsed(): Record<string, string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    return raw && typeof raw === 'object' ? (raw as Record<string, string>) : {}
  } catch {
    return {}
  }
}

function writeCollapsed(id: string, value: string | null) {
  try {
    const all = readCollapsed()
    if (value === null) delete all[id]
    else all[id] = value
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all))
  } catch {
    /** Storage disabled — collapsing still works for this session. */
  }
}

interface Props {
  /** Stable per box, e.g. "ferry" — the key its collapsed state is saved under. */
  id: string
  title: string
  count: number
  /**
   * The alerts' text. Collapsing remembers this, so the box stays collapsed only while the alerts
   * are the same: a new or changed alert opens it again rather than hiding behind an old collapse.
   */
  content: string
  /** Spacing around the box (e.g. "mt-4"). */
  className?: string
  children: ReactNode
}

/** The yellow alert box used across the cards, collapsible from its header. */
export default function AlertBox({ id, title, count, content, className = '', children }: Props) {
  const signature = fingerprint(content)
  const [collapsedAs, setCollapsedAs] = useState<string | null>(() => readCollapsed()[id] ?? null)
  const collapsed = collapsedAs === signature
  const bodyId = useId()

  const toggle = () => {
    const next = collapsed ? null : signature
    setCollapsedAs(next)
    writeCollapsed(id, next)
  }

  return (
    <div className={`rounded-lg bg-amber-500/15 border border-amber-500/45 ${className}`}>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={!collapsed}
        aria-controls={bodyId}
        className="flex w-full items-center gap-2 p-3 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-400/60 rounded-lg"
      >
        <span className="min-w-0 flex-1 font-semibold text-amber-400 text-sm">{title}</span>
        {collapsed && (
          <span className="shrink-0 rounded-full bg-amber-500/25 px-1.5 text-xs font-medium text-amber-200">
            {count}
          </span>
        )}
        <span
          aria-hidden
          className={`shrink-0 text-xs text-amber-400/80 transition-transform ${collapsed ? '-rotate-90' : ''}`}
        >
          ▼
        </span>
      </button>
      {!collapsed && (
        <div id={bodyId} className="px-3 pb-3 -mt-1">
          {children}
        </div>
      )}
    </div>
  )
}
