import type { AnimationEventHandler, ReactElement, ReactNode } from 'react'

/**
 * The camper slide-over's frame (capture C1, provisional): the click-outside layer and the 28rem panel.
 * Look only: the panel's close handling, animation phase and action-bar offset stay with the caller
 * (`useSlideInClose` is the weekend panels' close handling).
 * `center` is the loading state, `padded` the not-found message, `content` the full panel.
 */
export interface SlideOverFrameProps {
  layout: 'center' | 'padded' | 'content'
  /** animate-slide-in-right vs animate-slide-out-right. */
  entering: boolean
  /** CamperDetailsPanel's `actionBarBottom`. */
  bottomClassName: string
  /** Backdrop click. */
  onClose: () => void
  onAnimationEnd: AnimationEventHandler<HTMLDivElement>
  /**
   * Default off: a click passes through the backdrop to the card underneath. On, for a panel opened over
   * a dialog, where a click let through would land on the dialog's own backdrop.
   */
  backdropInteractive?: boolean
  /** The panel's test handle. */
  testId?: string
  children: ReactNode
}

const LAYOUT: Readonly<Record<SlideOverFrameProps['layout'], string>> = {
  center: 'flex items-center justify-center',
  padded: 'p-6',
  content: '',
}

export function SlideOverFrame({
  layout,
  entering,
  bottomClassName,
  onClose,
  onAnimationEnd,
  backdropInteractive = false,
  testId,
  children,
}: SlideOverFrameProps): ReactElement {
  const extra = LAYOUT[layout]
  return (
    <>
      {/* Backdrop - click to close panel */}
      <div
        data-testid="panel-backdrop"
        className={`${backdropInteractive ? 'pointer-events-auto' : 'pointer-events-none'} fixed inset-0 z-[59]`}
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        data-panel="camper-details"
        data-testid={testId}
        className={`bg-card shadow-lodge-xl border-border fixed top-0 right-0 z-[60] w-[28rem] border-l ${
          extra === '' ? '' : `${extra} `
        }transition-[bottom] duration-200 ease-out ${
          entering ? 'animate-slide-in-right' : 'animate-slide-out-right'
        } ${bottomClassName}`}
        onAnimationEnd={onAnimationEnd}
      >
        {children}
      </div>
    </>
  )
}
