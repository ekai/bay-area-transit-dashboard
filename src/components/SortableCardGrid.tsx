import type { ReactNode } from 'react'
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  arrayMove,
  rectSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { cardElementId } from '../lib/cardLink'
import { DragHandleContext } from '../lib/dragHandle'

/**
 * The card under the pointer is the drop target. closestCenter alone compares the dragged card's
 * center, which for a tall card held by its top-corner grip is far from the pointer — dropping
 * Weather onto BART put it last. Keyboard moves have no pointer, so they fall back to it.
 */
const underPointer: CollisionDetection = (args) => {
  const hits = pointerWithin(args)
  return hits.length > 0 ? hits : closestCenter(args)
}

/** While a card is dragged, iframes (the Bay Bridge cam) would swallow the pointer. */
const DRAGGING_CLASS = 'dragging-cards'

function SortableCard({ id, children }: { id: string; children: ReactNode }) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id })
  return (
    <div
      ref={setNodeRef}
      id={cardElementId(id)}
      /** Translate, not Transform: cards differ in height, and scaling would squash them. */
      style={{ transform: CSS.Translate.toString(transform), transition }}
      /** Scroll margin: a card linked to (cardLink.ts) lands clear of the iPhone status bar. */
      className={`scroll-mt-[calc(env(safe-area-inset-top)+1rem)] ${
        isDragging
          ? 'relative z-20 opacity-90 [&>*]:shadow-2xl [&>*]:ring-2 [&>*]:ring-sky-500/60'
          : ''
      }`}
    >
      <DragHandleContext.Provider
        value={{ attributes, listeners, setActivator: setActivatorNodeRef }}
      >
        {children}
      </DragHandleContext.Provider>
    </div>
  )
}

interface Props {
  /** Card ids in display order. */
  order: string[]
  onReorder: (next: string[]) => void
  cards: Record<string, ReactNode>
  className: string
}

/**
 * The dashboard grid, reorderable by dragging each card's grip (mouse, touch, or keyboard: focus
 * the grip, Space to lift, arrows to move, Space to drop).
 */
export default function SortableCardGrid({ order, onReorder, cards, className }: Props) {
  const sensors = useSensors(
    /** A few pixels of travel first, so a plain click on the grip doesn't count as a drag. */
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  const stopDragging = () => document.body.classList.remove(DRAGGING_CLASS)
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    stopDragging()
    if (!over || active.id === over.id) return
    const from = order.indexOf(String(active.id))
    const to = order.indexOf(String(over.id))
    if (from >= 0 && to >= 0) onReorder(arrayMove(order, from, to))
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={underPointer}
      onDragStart={() => document.body.classList.add(DRAGGING_CLASS)}
      onDragEnd={onDragEnd}
      onDragCancel={stopDragging}
    >
      <SortableContext items={order} strategy={rectSortingStrategy}>
        <div className={className}>
          {order.map((id) => (
            <SortableCard key={id} id={id}>
              {cards[id]}
            </SortableCard>
          ))}
        </div>
      </SortableContext>
    </DndContext>
  )
}
