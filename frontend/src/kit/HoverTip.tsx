import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'

// Mouse-only hover tips drawn above (or below) their trigger. They are always mounted and fade by
// opacity/visibility, so a tip never moves focus or touches the overlay stack.

interface TipPlacement {
  triggerRef: React.RefObject<HTMLDivElement | null>
  isVisible: boolean
  setIsVisible: (visible: boolean) => void
  position: { top: number; left: number }
}

/** The shared clamp: centred over the trigger, flipped below when it would clip the top, kept 8px inside the window. */
function useTipPlacement(
  tooltipWidth: number,
  tooltipHeight: number,
  deps: readonly unknown[]
): TipPlacement {
  const triggerRef = useRef<HTMLDivElement>(null)
  const [isVisible, setIsVisible] = useState(false)
  const [position, setPosition] = useState({ top: 0, left: 0 })

  const updatePosition = useCallback(() => {
    if (triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect()
      const padding = 8

      let top = rect.top - tooltipHeight - padding
      let left = rect.left + rect.width / 2 - tooltipWidth / 2

      if (top < padding) {
        top = rect.bottom + padding
      }

      if (left < padding) left = padding
      if (left + tooltipWidth > window.innerWidth - padding) {
        left = window.innerWidth - tooltipWidth - padding
      }

      setPosition({ top, left })
    }
  }, [tooltipWidth, tooltipHeight])

  // useLayoutEffect for synchronous DOM measurements before paint
  useLayoutEffect(() => {
    if (isVisible) {
      updatePosition()
    }
    // `deps` lets a caller re-position an open bubble when its own content changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isVisible, updatePosition, ...deps])

  // Regular useEffect for event listeners
  useEffect(() => {
    if (isVisible) {
      window.addEventListener('scroll', updatePosition, true)
      window.addEventListener('resize', updatePosition)
      return () => {
        window.removeEventListener('scroll', updatePosition, true)
        window.removeEventListener('resize', updatePosition)
      }
    }
  }, [isVisible, updatePosition])

  return { triggerRef, isVisible, setIsVisible, position }
}

export interface HoverTipProps {
  /** The trigger. */
  children: ReactNode
  content: ReactNode
  /** Bubble width class, default 'w-64'; 'w-72' also sets the 288px estimate, as PortalTooltip did. */
  className?: string
}

export function HoverTip({ children, content, className = 'w-64' }: HoverTipProps): ReactElement {
  const { triggerRef, isVisible, setIsVisible, position } = useTipPlacement(
    className.includes('w-72') ? 288 : 256,
    100,
    []
  )

  const tooltipContent = (
    <div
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
  /** Values the content is built from: a change while the bubble is open re-positions it. */
  deps?: readonly unknown[]
}

/** The stone "?" circle with a w-80 bubble. */
export function HelpMarkTip({ content, deps = [] }: HelpMarkTipProps): ReactElement {
  const { triggerRef, isVisible, setIsVisible, position } = useTipPlacement(288, 120, deps)

  const tooltipContent = (
    <div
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
