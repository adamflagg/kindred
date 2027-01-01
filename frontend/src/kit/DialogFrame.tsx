import { Activity, type ReactElement, type ReactNode, type Ref } from 'react'

/**
 * Dialog frames (capture C1, provisional): the scrim, the positioning shell and the card of every dialog
 * that draws its own today. Look only: no portal, no Escape, no focus, no overlay token. Each caller keeps
 * its own behaviour (modalStack, createPortal) and passes its content as children. The card carries
 * `data-kit-dialog`, which the kit's buttons read to grow to 32px (design-language section 4).
 */
export type DialogFrameVariant =
  // One layer: the scrim is the outer div's own background.
  | 'drilldown'
  | 'upload'
  | 'clear'
  | 'conflict'
  | 'reprocess'
  | 'trace'
  // Layered: outer, scrim div, card.
  | 'swap'
  | 'bulk'
  | 'progress'
  | 'social-graph'
  // A card on the page that grows into a window and back.
  | 'grown'

const ONE_LAYER: Readonly<Record<string, { outer: string; card: string }>> = {
  drilldown: {
    outer: 'fixed inset-0 z-[1100] flex items-center justify-center bg-black/50',
    card: 'bg-card border-border flex max-h-[85vh] w-full max-w-7xl flex-col rounded-lg border shadow-xl',
  },
  upload: {
    outer:
      'animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm',
    card: 'card-lodge animate-scale-in max-h-[90vh] w-full max-w-md overflow-y-auto p-6',
  },
  clear: {
    outer:
      'animate-fade-in fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm',
    card: 'card-lodge shadow-lodge-lg animate-scale-in mx-4 w-full max-w-md p-6',
  },
  conflict: {
    outer: 'fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4',
    card: 'bg-background w-full max-w-md rounded-xl p-6 shadow-lg',
  },
  reprocess: {
    outer: 'fixed inset-0 z-50 flex items-center justify-center bg-black/40',
    card: 'bg-card shadow-lodge-lg mx-4 max-w-sm rounded-xl p-5',
  },
  trace: {
    outer: 'fixed inset-0 z-50 flex items-center justify-center bg-black/50',
    card: 'card-lodge mx-4 flex max-h-[80vh] w-full max-w-2xl flex-col',
  },
}

const LAYERED: Readonly<Record<string, { outer: string; scrim: string; card: string }>> = {
  swap: {
    outer: 'fixed inset-0 z-[70] flex items-center justify-center',
    scrim: 'absolute inset-0 bg-black/40',
    card: 'bg-card border-border shadow-lodge-xl relative w-full max-w-md rounded-2xl border p-5',
  },
  bulk: {
    outer: 'fixed inset-0 z-50 flex items-center justify-center',
    scrim: 'absolute inset-0 bg-black/50',
    card: 'bg-card border-border relative mx-4 w-full max-w-sm rounded-xl border p-6 shadow-xl',
  },
  progress: {
    outer: 'fixed inset-0 z-[9999] flex items-center justify-center',
    scrim: 'animate-in fade-in absolute inset-0 bg-black/40 backdrop-blur-sm duration-200',
    card: 'bg-card border-border animate-in fade-in slide-in-from-bottom-4 relative mx-4 w-full max-w-md overflow-hidden rounded-2xl border-2 shadow-2xl duration-300',
  },
}

const SOCIAL_OUTER = 'fixed inset-0 z-50 flex items-center justify-start p-0 sm:p-4'
const SOCIAL_SCRIM = 'absolute inset-0 transition-all duration-300'
const SOCIAL_SCRIM_OPEN = 'pointer-events-auto bg-black/50'
const SOCIAL_SCRIM_CLOSED = 'pointer-events-none bg-transparent opacity-0'
const SOCIAL_CARD =
  'bg-card shadow-lodge-xl relative overflow-hidden rounded-none transition-all duration-300 sm:ml-4 sm:rounded-2xl'
const SOCIAL_CARD_NARROW =
  'h-full w-full sm:max-h-[95vh] sm:w-[calc(95vw-20rem)] md:w-[calc(95vw-26rem)]'
const SOCIAL_CARD_WIDE = 'h-full w-full sm:max-h-[95vh] sm:w-[95vw]'

const GROWN_CARD = 'flex flex-col overflow-hidden'
// On the page, a toolbar's z-30 stays inside the card, or it covers the page's tabs as the page scrolls.
const GROWN_ON_PAGE = 'card-lodge isolate'
const GROWN_WINDOW = 'bg-card border-border shadow-lodge-xl relative flex-1 rounded-2xl border'

export interface DialogFrameProps {
  variant: DialogFrameVariant
  children: ReactNode
  /** Layered variants: the scrim's click (undefined renders no handler, as `progress` does while running). */
  onScrimClick?: (() => void) | undefined
  /** The card's dialog semantics, set by the callers that have them today (`swap`, `bulk`). */
  role?: 'dialog'
  'aria-modal'?: boolean
  'aria-labelledby'?: string
  cardRef?: Ref<HTMLDivElement>
  /** `social-graph`: scrim shown and Activity visible. `grown`: a window; else a card on the page. */
  open?: boolean
  /** `social-graph` only: a camper panel is open, so the card takes the narrower width. */
  narrow?: boolean
  /** `social-graph` only: rendered after the card inside the same `<Activity>` (the camper panel). */
  after?: ReactNode
}

export function DialogFrame({
  variant,
  children,
  onScrimClick,
  role,
  'aria-modal': ariaModal,
  'aria-labelledby': ariaLabelledby,
  cardRef,
  open,
  narrow,
  after,
}: DialogFrameProps): ReactElement {
  const one = ONE_LAYER[variant]
  if (one) {
    return (
      <div className={one.outer}>
        <div data-kit-dialog="" className={one.card}>
          {children}
        </div>
      </div>
    )
  }

  if (variant === 'social-graph') {
    return (
      <div className={SOCIAL_OUTER}>
        <div
          aria-hidden="true"
          className={`${SOCIAL_SCRIM} ${open ? SOCIAL_SCRIM_OPEN : SOCIAL_SCRIM_CLOSED}`}
          onClick={onScrimClick}
        />
        <Activity mode={open ? 'visible' : 'hidden'}>
          <div
            data-kit-dialog=""
            className={`${SOCIAL_CARD} ${narrow ? SOCIAL_CARD_NARROW : SOCIAL_CARD_WIDE}`}
          >
            {children}
          </div>
          {after}
        </Activity>
      </div>
    )
  }

  // One tree for both, so what it holds is never drawn again. No `data-kit-dialog`: its buttons are a toolbar's.
  if (variant === 'grown') {
    return (
      <div className={open ? 'fixed inset-0 z-50 flex p-4' : 'contents'}>
        {open && (
          <div aria-hidden="true" className="absolute inset-0 bg-black/50" onClick={onScrimClick} />
        )}
        <div className={`${GROWN_CARD} ${open ? GROWN_WINDOW : GROWN_ON_PAGE}`}>{children}</div>
      </div>
    )
  }

  const layer = LAYERED[variant]
  if (!layer) throw new Error(`DialogFrame: unknown variant ${variant}`)
  return (
    <div className={layer.outer}>
      <div aria-hidden="true" className={layer.scrim} onClick={onScrimClick} />
      <div
        ref={cardRef}
        data-kit-dialog=""
        role={role}
        aria-modal={ariaModal}
        aria-labelledby={ariaLabelledby}
        className={layer.card}
      >
        {children}
      </div>
    </div>
  )
}
