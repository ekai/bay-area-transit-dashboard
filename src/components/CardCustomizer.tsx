interface CardChoice {
  id: string
  label: string
  icon: string
  /** What it covers, on hover, when its name doesn't say. */
  about?: string
}

interface Props {
  /** Every card, in the current display order. */
  cards: CardChoice[]
  hidden: readonly string[]
  /** Names of those hidden only because nothing they cover is near home. */
  farAway: string[]
  onToggle: (id: string) => void
  onShowAll: () => void
  onDone: () => void
  /** The household's home, e.g. "1 Main St, Oakland"; undefined until settings load. */
  home?: string
  onEditHome: () => void
}

/** The header's "Customize cards" panel: a switch per card for showing or hiding it. */
export default function CardCustomizer({
  cards,
  hidden,
  farAway,
  onToggle,
  onShowAll,
  onDone,
  home,
  onEditHome,
}: Props) {
  return (
    <section
      aria-label="Choose which cards to show"
      className="mb-6 rounded-xl border border-slate-700/50 bg-slate-800 p-4 shadow-lg"
    >
      <div className="mb-3 flex items-center gap-3">
        <h2 className="flex-1 text-sm font-semibold text-slate-200">Show cards</h2>
        {hidden.length > 0 && (
          <button
            type="button"
            onClick={onShowAll}
            className="text-xs text-slate-400 underline decoration-dotted underline-offset-2 hover:text-sky-400"
          >
            Show all
          </button>
        )}
        <button
          type="button"
          onClick={onDone}
          className="rounded bg-sky-600 px-3 py-1 text-xs font-medium text-white hover:bg-sky-500"
        >
          Done
        </button>
      </div>
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((c) => {
          const shown = !hidden.includes(c.id)
          return (
            <li key={c.id}>
              <label
                title={c.about}
                className="flex cursor-pointer items-center gap-2.5 rounded-lg bg-slate-700/30 px-3 py-2 hover:bg-slate-700/50"
              >
                <input
                  type="checkbox"
                  checked={shown}
                  onChange={() => onToggle(c.id)}
                  className="peer sr-only"
                />
                {/** A switch drawn from the visually hidden checkbox, so it stays keyboard and screen-reader native. */}
                <span
                  aria-hidden
                  className="relative h-5 w-9 shrink-0 rounded-full bg-slate-600 transition-colors peer-checked:bg-sky-500 peer-focus-visible:ring-2 peer-focus-visible:ring-sky-400/60 after:absolute after:left-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-4"
                />
                <span className={`text-sm ${shown ? 'text-slate-200' : 'text-slate-500'}`}>
                  <span aria-hidden className="mr-1.5">
                    {c.icon}
                  </span>
                  {c.label}
                </span>
              </label>
            </li>
          )
        })}
      </ul>
      {farAway.length > 0 && (
        <p className="mt-3 text-xs text-slate-400">
          Off because there’s nothing near home: {farAway.join(', ')}. Turn one on to use it anyway.
        </p>
      )}
      <p className="mt-3 text-xs text-slate-500">
        Saved on this device. Hidden cards stop loading data, and keep their place for when you turn
        them back on. Drag a card’s grip to reorder.
      </p>
      {home && (
        <p className="mt-3 border-t border-slate-700 pt-3 text-sm text-slate-400">
          🏠 Home: {home}{' '}
          <button
            type="button"
            onClick={onEditHome}
            className="ml-1 text-sky-400 underline decoration-dotted underline-offset-2 hover:text-sky-300"
          >
            Change
          </button>
        </p>
      )}
    </section>
  )
}
