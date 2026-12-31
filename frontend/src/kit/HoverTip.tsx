import { useRef, useState, type ReactElement, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

import { useAnchoredOverlay } from './useAnchoredOverlay'

// Mouse-only hover tips drawn under their trigger, else above or beside it, so they stay clear of it (`below-clear`).
// They are always mounted and fade by opacity/visibility, so a tip never moves focus or touches the overlay stack,
// and its real size is known before it shows.

function useTipPlacement() {
  const triggerRef = useRef<HTMLDivElement>(null)
  const [isVisible, setIsVisible] = useState(false)
  const { ref: bubbleRef, position } = useAnchoredOverlay<HTMLDivElement>({
    open: isVisible,
    getAnchorRect: () => triggerRef.current?.getBoundingClientRect() ?? null,
    placement: 'below-clear',
  })
  return {
    triggerRef,
    bubbleRef,
    isVisible,
    setIsVisible,
    position: position ?? { top: 0, left: 0 },
  }
}

export interface HoverTipProps {
  /** The trigger. */
  children: ReactNode
  content: ReactNode
  /** Bubble width class, default 'w-64'. */
  className?: string
}

export function HoverTip({ children, content, className = 'w-64' }: HoverTipProps): ReactElement {
  const { triggerRef, bubbleRef, isVisible, setIsVisible, position } = useTipPlacement()

  const tooltipContent = (
    <div
      ref={bubbleRef}
      className={`fixed z-[9999] ${className} pointer-events-none transition-opacity duration-150`}
      style={{
        top: position.top,
        left: position.left,
        opacity: isVisible ? 1 : 0,
        visibility: isVisible ? 'visible' : 'hidden',
      }}
    >
      {content}
    </div>
  )

  return (
    <div className="relative inline-flex">
      <div
        ref={triggerRef}
        onMouseEnter={() => setIsVisible(true)}
        onMouseLeave={() => setIsVisible(false)}
      >
        {children}
      </div>
      {createPortal(tooltipContent, document.body)}
    </div>
  )
}

export interface HelpMarkTipProps {
  content: ReactNode
}

/** The stone "?" circle with a w-80 bubble. */
export function HelpMarkTip({ content }: HelpMarkTipProps): ReactElement {
  const { triggerRef, bubbleRef, isVisible, setIsVisible, position } = useTipPlacement()

  const tooltipContent = (
    <div
      ref={bubbleRef}
      className="pointer-events-none fixed z-[9999] w-80 transition-opacity duration-150"
      style={{
        top: position.top,
        left: position.left,
        opacity: isVisible ? 1 : 0,
        visibility: isVisible ? 'visible' : 'hidden',
      }}
    >
      {content}
    </div>
  )

  return (
    <div className="relative ml-1.5 inline-flex">
      <div
        ref={triggerRef}
        onMouseEnter={() => setIsVisible(true)}
        onMouseLeave={() => setIsVisible(false)}
        className="hover:border-forest-400 flex h-5 w-5 cursor-help items-center justify-center rounded-full border border-stone-200 bg-stone-100 transition-colors dark:border-stone-700 dark:bg-stone-800"
      >
        <span className="text-xs font-bold text-stone-500 dark:text-stone-400">?</span>
      </div>
      {createPortal(tooltipContent, document.body)}
    </div>
  )
}

/** The light card a HoverTip shows. */
export function TipCard({ children }: { children: ReactNode }): ReactElement {
  return (
    <div className="bg-popover text-popover-foreground border-border rounded-lg border p-3 text-sm leading-relaxed shadow-lg">
      {children}
    </div>
  )
}

export interface DarkTipCardProps {
  title: ReactNode
  body: ReactNode
  footer: ReactNode
}

/** The inverted stone card a HelpMarkTip shows: title, explanation, then a ruled impact line. */
export function DarkTipCard({ title, body, footer }: DarkTipCardProps): ReactElement {
  return (
    <div className="rounded-lg border border-stone-700 bg-stone-900 p-4 text-sm text-white shadow-xl dark:border-stone-300 dark:bg-stone-100 dark:text-stone-900">
      <div className="mb-2 text-base font-semibold text-amber-300 dark:text-amber-600">{title}</div>
      <p className="mb-3 text-sm leading-relaxed text-stone-300 dark:text-stone-600">{body}</p>
      <div className="border-t border-stone-700 pt-3 dark:border-stone-300">
        <p className="text-sm leading-relaxed text-white dark:text-stone-900">{footer}</p>
      </div>
    </div>
  )
}
