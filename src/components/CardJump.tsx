import { useEffect, useState } from 'react'
import { cardElementId, goToCard, goToTop } from '../lib/cardLink'

interface Props {
  /** The visible cards, in display order. */
  cards: { id: string; label: string; icon: string }[]
}

/**
 * Phones only, upright or sideways: there the cards stack into a column many screens long. Wider
 * screens lay them out in a grid, where this would only cover things.
 */
const PHONE_ONLY =
  'hidden [@media(max-width:767px)]:block [@media(max-height:500px)_and_(pointer:coarse)]:block'

/**
 * The card being read: the last one whose top has passed the upper part of the screen, or at the
 * end of the page the last of all, which may be too short to get that far up.
 */
function currentCard(ids: string[]): string | null {
  const { scrollHeight } = document.documentElement
  if (window.scrollY + window.innerHeight >= scrollHeight - 2) return ids[ids.length - 1]
  const line = window.innerHeight * 0.4
  const passed = ids.filter((id) => {
    const el = document.getElementById(cardElementId(id))
    return el && el.getBoundingClientRect().top <= line
  })
  return passed[passed.length - 1] ?? null
}

/** A floating button within thumb's reach, opening a menu that jumps to any card. */
export default function CardJump({ cards }: Props) {
  const [open, setOpen] = useState(false)
  const [current, setCurrent] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (cards.length < 2) return null

  const toggle = () => {
    if (!open) setCurrent(currentCard(cards.map((c) => c.id)))
    setOpen(!open)
  }

  return (
    <div className={PHONE_ONLY}>
      {/** Room to scroll the last card clear of the button. */}
      <div aria-hidden className="h-14" />
      {open && (
        <div
          aria-hidden
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-40 bg-black/50"
        />
      )}
      {/** Under the popups and full-screen maps (z-50), which should cover it. */}
      <nav
        aria-label="Jump to a card"
        className="fixed bottom-[calc(env(safe-area-inset-bottom)+1rem)] right-[calc(env(safe-area-inset-right)+1rem)] z-40 flex flex-col items-end gap-3"
      >
        {open && (
          <div className="max-h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom)-7rem)] w-[min(21rem,calc(100vw-2rem))] overflow-y-auto overscroll-contain rounded-xl border border-slate-600 bg-slate-800 p-2 shadow-xl">
            <ul className="grid grid-cols-2 gap-1.5">
              {cards.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false)
                      goToCard(c.id)
                    }}
                    aria-current={c.id === current ? 'location' : undefined}
                    className={`flex min-h-[2.75rem] w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm leading-tight active:bg-sky-500/25 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
                      c.id === current
                        ? 'bg-sky-500/15 text-sky-200 ring-1 ring-sky-500/40'
                        : 'bg-slate-700/40 text-slate-200'
                    }`}
                  >
                    <span aria-hidden className="text-lg leading-none">
                      {c.icon}
                    </span>
                    {c.label}
                  </button>
                </li>
              ))}
            </ul>
            <button
              type="button"
              onClick={() => {
                setOpen(false)
                goToTop()
              }}
              className="mt-1.5 min-h-[2.75rem] w-full rounded-lg text-sm text-slate-400 active:bg-slate-700/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
            >
              ↑ Top of page
            </button>
          </div>
        )}
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-label={open ? 'Close the card menu' : 'Jump to a card'}
          className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-700/90 text-slate-100 shadow-lg ring-1 ring-slate-500/60 backdrop-blur active:bg-slate-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
        >
          <svg
            aria-hidden
            viewBox="0 0 24 24"
            className="h-6 w-6"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          >
            {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M5 7h14M5 12h14M5 17h14" />}
          </svg>
        </button>
      </nav>
    </div>
  )
}
