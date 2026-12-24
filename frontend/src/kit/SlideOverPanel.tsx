/**
 * A side panel about one person or family: `SlideOverFrame` around a head and a foot that stay put and
 * the sections that scroll between them, closing the way `useSlideInClose` says. The weekend panels are
 * this (`GuestDetailsPanel`, `FamilyDetailsPanel` and `WriteInDetailsPanel`, in `components/weekend/`).
 *
 * It updates in place when the subject changes: a close in progress is dropped and the sections start
 * from the top again.
 */
import { useLayoutEffect, useRef, type ReactNode } from 'react'

import { SlideOverFrame } from './SlideOverFrame'
import { useSlideInClose } from './useSlideInClose'

export interface SlideOverPanelProps {
  /** Who the panel is showing. */
  identity: string
  /** The panel's test handle; the scrolling part's is derived from it. */
  testId: string
  /** Parent-driven animated close, as the summer board does. */
  requestClose?: boolean
  onClose: () => void
  /** See `SlideOverFrameProps.backdropInteractive`. */
  backdropInteractive?: boolean
  /** `close` starts the slide out. */
  head: (close: () => void) => ReactNode
  /** Quick facts (`PanelFactStrip`), edge to edge above the sections. */
  strip: ReactNode
  foot: (close: () => void) => ReactNode
  children: ReactNode
}

export function SlideOverPanel({
  identity,
  testId,
  requestClose = false,
  onClose,
  backdropInteractive = false,
  head,
  strip,
  foot,
  children,
}: SlideOverPanelProps) {
  const { exiting, handleClose, handleAnimationEnd, handleBackdropClick } = useSlideInClose({
    identity,
    requestClose,
    onClose,
  })

  const scrollRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (scrollRef.current !== null) scrollRef.current.scrollTop = 0
  }, [identity])

  return (
    <SlideOverFrame
      layout="content"
      entering={!exiting}
      bottomClassName="bottom-0"
      backdropInteractive={backdropInteractive}
      testId={testId}
      onClose={handleBackdropClick}
      onAnimationEnd={handleAnimationEnd}
    >
      <div className="flex h-full flex-col">
        {head(handleClose)}
        <div
          ref={scrollRef}
          data-testid={`${testId}-scroll`}
          className="flex-1 space-y-4 overflow-y-auto"
        >
          {strip}
          <div className="space-y-3 px-4 pb-4">{children}</div>
        </div>
        {foot(handleClose)}
      </div>
    </SlideOverFrame>
  )
}
