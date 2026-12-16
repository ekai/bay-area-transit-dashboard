import { createContext } from 'react'
import type { DraggableAttributes, DraggableSyntheticListeners } from '@dnd-kit/core'

/**
 * Supplied by SortableCardGrid around each card, so the shared Card component can render the
 * drag handle in its header without every card component passing it along.
 */
export interface DragHandle {
  attributes: DraggableAttributes
  listeners: DraggableSyntheticListeners
  /** dnd-kit's setActivatorNodeRef, for the handle's `ref`. */
  setActivator: (el: HTMLElement | null) => void
}

export const DragHandleContext = createContext<DragHandle | null>(null)
