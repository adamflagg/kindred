import { HelpCircle, X } from 'lucide-react'
import type { ReactElement, ReactNode } from 'react'

/**
 * The pull-tab reference panel (capture C1, provisional): an amber vertical tab on the right edge and a
 * glass panel that slides in under the top bar, with a mobile scrim. The scale cards and the footer's
 * inline mark are the caller's content.
 */
export interface PullTabDrawerProps {
  isOpen: boolean
  onToggle: () => void
  onClose: () => void
  toggleAriaLabel: string
  tabLabel: string
  title: ReactNode
  subtitle: ReactNode
  /** The footer sentence's inline nodes. */
  footer: ReactNode
  /** The scrolling body. */
  children: ReactNode
}

export function PullTabDrawer({
  isOpen,
  onToggle,
  onClose,
  toggleAriaLabel,
  tabLabel,
  title,
  subtitle,
  footer,
  children,
}: PullTabDrawerProps): ReactElement {
  return (
    <>
      {/* Floating toggle button - vertical text on right edge */}
      <button
        onClick={onToggle}
        className={`fixed top-1/2 right-0 z-40 flex items-center justify-center transition-all duration-300 ease-out ${isOpen ? 'translate-x-[340px]' : 'translate-x-0'}`}
        style={{ marginTop: '32px' }}
        aria-label={toggleAriaLabel}
      >
        <div
          className={`flex items-center gap-1.5 rounded-l-xl border border-r-0 border-amber-300 bg-gradient-to-b from-amber-100 to-amber-200 px-2 py-4 shadow-lg transition-colors [text-orientation:mixed] [writing-mode:vertical-rl] hover:from-amber-200 hover:to-amber-300 dark:border-amber-700 dark:from-amber-900/80 dark:to-amber-800/80 dark:hover:from-amber-800/80 dark:hover:to-amber-700/80`}
        >
          <HelpCircle className="h-4 w-4 rotate-180 text-amber-700 dark:text-amber-300" />
          <span className="text-xs font-bold tracking-wider text-amber-800 uppercase dark:text-amber-200">
            {tabLabel}
          </span>
        </div>
      </button>

      {/* Sidebar panel */}
      <div
        className={`fixed right-0 z-30 w-[340px] transform transition-transform duration-300 ease-out ${isOpen ? 'translate-x-0' : 'translate-x-full'}`}
        style={{ top: '64px', height: 'calc(100vh - 64px)' }}
      >
        {/* Glassmorphic background */}
        <div className="absolute inset-0 border-l border-stone-200 bg-stone-50/95 shadow-2xl backdrop-blur-xl dark:border-stone-700 dark:bg-stone-900/95" />

        {/* Content */}
        <div className="relative h-full overflow-y-auto">
          {/* Header */}
          <div className="sticky top-0 border-b border-stone-200 bg-gradient-to-b from-stone-100 to-stone-50/95 px-5 py-5 backdrop-blur-sm dark:border-stone-700 dark:from-stone-800 dark:to-stone-900/95">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-foreground text-base font-bold">{title}</h3>
                <p className="mt-0.5 text-sm font-medium text-amber-600 dark:text-amber-400">
                  {subtitle}
                </p>
              </div>
              <button
                onClick={onClose}
                className="rounded-lg p-2 transition-colors hover:bg-stone-200 dark:hover:bg-stone-700"
              >
                <X className="text-muted-foreground h-5 w-5" />
              </button>
            </div>
          </div>

          {/* Scale cards */}
          <div className="space-y-4 p-4">{children}</div>

          {/* Footer hint */}
          <div className="sticky bottom-0 bg-gradient-to-t from-stone-100 to-transparent px-4 py-4 dark:from-stone-900">
            <p className="text-muted-foreground text-center text-sm leading-relaxed">{footer}</p>
          </div>
        </div>
      </div>

      {/* Backdrop for mobile — decorative click-to-dismiss surface, aria-hidden
          because the header's X button (above) is already a real, keyboard-
          reachable way to close the sidebar; this div adds nothing for
          keyboard/AT users beyond that (matches ui/Modal.tsx's own backdrop). */}
      {isOpen && (
        <div
          className="fixed inset-0 z-20 bg-black/20 lg:hidden"
          style={{ top: '64px' }}
          onClick={onClose}
          aria-hidden="true"
        />
      )}
    </>
  )
}
