/**
 * The weekend board's slide-in side panel: the SHELL `FamilyDetailsPanel` was
 * built in, extracted so a second panel -- a Jotform-linked write-in's
 * (kindred#2759 follow-up) -- is the same component rather than a copy.
 *
 * What it owns is the interaction contract, unchanged from when it lived
 * inline: `{ onClose, requestClose }` with `requestClose` driving an animated
 * close, the `pointer-events-none fixed inset-0 z-[59]` click-outside layer,
 * `data-panel="family-details"` (which `shouldKeepPanelsOpen` reads, so a
 * click on either panel never dismisses it), and a full `ui/modalStack` token
 * for Escape and the backdrop. The closing half of it is `useSlideInClose`,
 * which the adult guest panel shares. The panel supplies the header's title
 * and subtitle and the body.
 */
import type { ReactNode } from 'react'
import { X } from 'lucide-react'

import { useSlideInClose } from './useSlideInClose'

export interface SlideInPanelProps {
  /**
   * What the panel is showing. A change resets a close in progress: the
   * panels update in place rather than remounting, so closing one and opening
   * another inside the slide-out must not hand the new one the old exit.
   */
  identity: string
  title: ReactNode
  subtitle: ReactNode
  /** Optional element before the title block (the user drawer's avatar). */
  leading?: ReactNode
  /**
   * Sets the title in the bold sans the subtitle uses, not the global serif
   * h2 (`styles/fonts.css`, unlayered, hence the `!`). The Users page drawers
   * opt in; the weekend panels keep the serif title.
   */
  sansTitle?: boolean
  /** A small line above the title: what kind of thing this is. */
  kicker?: ReactNode
  /** 460px instead of 26rem, for a body with a row of buttons or a timeline. */
  wide?: boolean
  ariaLabel: string
  /** Parent-driven animated close, as the summer board does. */
  requestClose?: boolean
  onClose: () => void
  /** See `FamilyDetailsPanelProps.backdropInteractive`. */
  backdropInteractive?: boolean
  /**
   * A visible scrim behind the panel whose click closes it (the lineage explorer's history panel).
   * Default off: the layer stays invisible, exactly as before.
   */
  scrim?: boolean
  /** The panel's own test handle; the backdrop's is derived from it. */
  testId?: string
  backdropTestId?: string
  children: ReactNode
}

export function SlideInPanel({
  identity,
  title,
  subtitle,
  leading,
  sansTitle = false,
  kicker,
  wide = false,
  ariaLabel,
  requestClose = false,
  onClose,
  backdropInteractive = false,
  scrim = false,
  testId = 'family-details-panel',
  backdropTestId = 'family-panel-backdrop',
  children,
}: SlideInPanelProps) {
  // The scrim is a visible tint the click closes through; otherwise the layer is invisible.
  const backdropClass = scrim
    ? 'pointer-events-auto bg-[hsl(var(--shadow-color)/0.12)]'
    : backdropInteractive
      ? 'pointer-events-auto'
      : 'pointer-events-none'

  const { exiting, handleClose, handleAnimationEnd, handleBackdropClick } = useSlideInClose({
    identity,
    requestClose,
    onClose,
  })

  return (
    <>
      {/* Click-outside layer, as the summer board lays over the page. */}
      <div
        data-testid={backdropTestId}
        className={`${backdropClass} fixed inset-0 z-[59]`}
        onClick={handleBackdropClick}
        aria-hidden="true"
      />
      <div
        data-panel="family-details"
        data-testid={testId}
        role="dialog"
        aria-label={ariaLabel}
        className={`bg-card shadow-lodge-xl border-border fixed top-0 right-0 bottom-0 z-[60] flex ${wide ? 'w-[460px]' : 'w-[26rem]'} max-w-full flex-col border-l ${
          exiting ? 'animate-slide-out-right' : 'animate-slide-in-right'
        }`}
        onAnimationEnd={handleAnimationEnd}
      >
        <div className="from-forest-700 via-forest-800 to-forest-900 flex flex-shrink-0 items-start gap-3 bg-gradient-to-br p-4 text-white">
          {leading}
          <div className="min-w-0 flex-1">
            {kicker !== undefined && (
              <p data-testid="slide-in-kicker" className="text-forest-200 truncate text-xs">
                {kicker}
              </p>
            )}
            <h2
              className={
                sansTitle
                  ? 'truncate !font-sans text-lg font-bold !tracking-normal'
                  : 'truncate text-lg font-bold'
              }
            >
              {title}
            </h2>
            <p className="text-forest-100 mt-0.5 text-xs">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close panel"
            className="-mr-1 rounded-lg p-1.5 transition-colors hover:bg-white/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto">{children}</div>
      </div>
    </>
  )
}
