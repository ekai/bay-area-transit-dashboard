interface Props {
  icon: string
  /** The tooltip and the accessible name. */
  label: string
  onClick: () => void
  /** A small count over the icon, e.g. hidden cards. */
  badge?: number
  expanded?: boolean
  disabled?: boolean
  /** Which edge the tooltip lines up with: the side away from the nearest edge of the page. */
  align?: 'left' | 'right'
}

/**
 * An emoji button whose label shows as a tooltip on hover or keyboard focus. Styled instantly rather
 * than with the browser's slow `title` tooltip; touch screens don't hover, so taps skip it.
 */
export default function IconButton({
  icon,
  label,
  onClick,
  badge,
  expanded,
  disabled,
  align = 'right',
}: Props) {
  return (
    <span className="group relative inline-flex">
      <button
        type="button"
        onClick={onClick}
        aria-label={label}
        aria-expanded={expanded}
        disabled={disabled}
        className="peer relative rounded px-0.5 text-lg leading-none opacity-80 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline focus-visible:outline-1 focus-visible:outline-sky-500 disabled:opacity-40"
      >
        <span aria-hidden="true">{icon}</span>
        {badge !== undefined && badge > 0 && (
          <span
            aria-hidden="true"
            className="absolute -right-1.5 -top-1.5 min-w-[1rem] rounded-full bg-sky-600 px-1 text-center text-[10px] font-bold leading-4 text-white"
          >
            {badge}
          </span>
        )}
      </button>
      {/** Anchored to one edge, so a long label can't run off the side of the page. */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute ${align === 'left' ? 'left-0' : 'right-0'} top-full z-20 mt-1.5 w-max max-w-[16rem] rounded bg-slate-700 px-2 py-1 text-xs text-slate-100 opacity-0 shadow-lg transition-opacity peer-focus-visible:opacity-100 [@media(hover:hover)]:group-hover:opacity-100`}
      >
        {label}
      </span>
    </span>
  )
}
