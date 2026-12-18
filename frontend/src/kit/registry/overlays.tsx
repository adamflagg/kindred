import type { ReactNode } from 'react'

import { DialogFrame, type DialogFrameVariant } from '../DialogFrame'
import type { KitFamily } from './families'
import type { KitEntry } from './types'

// Captured, provisional (C1): overlay frames. Specimens pass no className and use fictional data; fixed
// frames render inside a relative, clipped box (the gallery cell's transform keeps `fixed` inside it).

const COMPONENTS = 'frontend/src/components'

function box(children: ReactNode): ReactNode {
  return <div style={{ position: 'relative', height: 256, overflow: 'hidden' }}>{children}</div>
}

function frame(
  variant: DialogFrameVariant,
  origin: string[],
  nearest: string[],
  note: string,
  extra: Partial<React.ComponentProps<typeof DialogFrame>> = {}
): KitEntry {
  return {
    id: `dialog.frame-${variant}`,
    family: 'dialog',
    export: 'DialogFrame',
    variant,
    status: 'provisional',
    origin,
    nearest,
    note,
    specimen: () =>
      box(
        <DialogFrame variant={variant} onScrimClick={() => {}} {...extra}>
          <p>Emma Johnson</p>
        </DialogFrame>
      ),
  }
}

export const entries: KitEntry[] = [
  frame(
    'drilldown',
    [`${COMPONENTS}/metrics/DrillDownModal.tsx`],
    ['dialog.modal', 'dialog.frame-trace'],
    'widest card (max-w-7xl), z-[1100], no blur'
  ),
  frame(
    'upload',
    [`${COMPONENTS}/BunkRequestsUpload.tsx`],
    ['dialog.frame-clear'],
    'card-lodge, blurred scrim, scrolls at 90vh'
  ),
  frame(
    'clear',
    [`${COMPONENTS}/session/ClearAssignmentsDialog.tsx`],
    ['dialog.frame-upload'],
    'as upload but shadow-lodge-lg, no scroll'
  ),
  frame(
    'conflict',
    [`${COMPONENTS}/RequestReviewPanel.tsx`],
    ['dialog.frame-bulk'],
    'bg-background card, z-[100]'
  ),
  frame(
    'reprocess',
    [`${COMPONENTS}/pipeline-debug/sidebar/RequestContext.tsx`],
    ['dialog.frame-conflict'],
    'small (max-w-sm) card, 40% scrim'
  ),
  frame(
    'trace',
    [`${COMPONENTS}/pipeline-debug/NewTraceModal.tsx`],
    ['dialog.frame-drilldown'],
    'card-lodge column, 80vh'
  ),
  frame(
    'swap',
    [`${COMPONENTS}/BunkSwapModal.tsx`],
    ['dialog.frame-bulk'],
    'layered scrim, rounded-2xl, z-[70]',
    { role: 'dialog', 'aria-modal': true }
  ),
  frame(
    'bulk',
    [`${COMPONENTS}/RequestReviewPanel.tsx`],
    ['dialog.frame-swap'],
    'layered scrim, max-w-sm',
    { role: 'dialog', 'aria-modal': true }
  ),
  frame(
    'progress',
    [`${COMPONENTS}/SolverProgressModal.tsx`],
    ['dialog.frame-swap'],
    'border-2, animate-in, z-[9999]'
  ),
  frame(
    'social-graph',
    [`${COMPONENTS}/BunkSocialGraphModal.tsx`],
    ['dialog.modal'],
    'near-full-screen workspace, Activity-kept',
    { open: true }
  ),
]

export const captured: readonly KitFamily[] = []
