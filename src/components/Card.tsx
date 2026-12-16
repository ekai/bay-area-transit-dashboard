import { useContext } from 'react'
import { DragHandleContext, type DragHandle } from '../lib/dragHandle'

/**
 * The six-dot handle that drags this card (see SortableCardGrid). Its own component, taking the
 * handle's parts as props: React's lint treats an object one of whose properties is passed to
 * `ref=` as a ref itself, and flagged every read of the context value during Card's render.
 */
function DragGrip({ title, attributes, listeners, setActivator }: DragHandle & { title: string }) {
  return (
    <button
      type="button"
      ref={setActivator}
      {...attributes}
      {...listeners}
      aria-label={`Move the ${title} card`}
      title="Drag to reorder"
      className="-mr-1.5 mt-0.5 shrink-0 cursor-grab touch-none rounded p-1 text-slate-600 transition-colors hover:bg-slate-700/60 hover:text-slate-300 focus-visible:text-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/60 active:cursor-grabbing"
    >
      <svg viewBox="0 0 10 16" width="10" height="16" fill="currentColor" aria-hidden>
        {[2, 8, 14].map((y) =>
          [2, 8].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r={1.5} />)
        )}
      </svg>
    </button>
  )
}

interface Props {
  title: string
  icon: string
  /** Shown on hovering over the title. */
  about?: string
  children: React.ReactNode
  onTitleClick?: () => void
}

export default function Card({ title, icon, about, children, onTitleClick }: Props) {
  const handle = useContext(DragHandleContext)
  const titleContent = (
    <>
      <span>{icon}</span>
      {title}
    </>
  )
  return (
    /** h-full: the grid stretches each card's wrapper to the row height; the card fills it. */
    <div className="h-full bg-slate-800 rounded-xl p-5 shadow-lg border border-slate-700/50">
      <div className="flex items-start gap-2 mb-4">
        <h2
          className={`min-w-0 flex-1 text-lg font-semibold text-slate-200 flex items-center gap-2 ${
            onTitleClick ? 'cursor-pointer hover:text-sky-400 transition-colors select-none' : ''
          }`}
          title={about}
          onClick={onTitleClick}
          role={onTitleClick ? 'button' : undefined}
          tabIndex={onTitleClick ? 0 : undefined}
          onKeyDown={
            onTitleClick
              ? (e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    onTitleClick()
                  }
                }
              : undefined
          }
        >
          {titleContent}
        </h2>
        {/**
         * Beside the title, not inside it: a drag must not also fire a clickable title (the Ferry
         * card's direction toggle). touch-none lets a finger drag it instead of scrolling the page.
         */}
        {handle && (
          <DragGrip
            title={title}
            attributes={handle.attributes}
            listeners={handle.listeners}
            setActivator={handle.setActivator}
          />
        )}
      </div>
      {children}
    </div>
  )
}
