/**
 * A board write-in linked to an adult-weekend Jotform filing (kindred#2759 follow-up), opened from its
 * bunking-request mark.
 *
 * It wears the frame a guest's and a family's panel have (owner, 2026-12-23), so staff learn one panel,
 * and holds only what a write-in has: a name, a cabin and the filing's bunking request. There is no
 * CampMinder record behind it, so no first-timer, needs, journey or links. Its note stays on the board.
 */
import { Home } from 'lucide-react'

import { PanelFact, PanelFactStrip, PanelFoot, PanelHeadSubject } from '../../kit/PanelHead'
import { SlideOverPanel } from '../../kit/SlideOverPanel'
import type { BunkingRequest } from '../../types/lodging'
import { getInitial } from '../../utils/avatarUtils'
import { BunkingRequestFold } from './PartyRequestSections'

export interface WriteInDetailsPanelProps {
  /** The write-in's occupant name, as the board shows it. */
  name: string
  /** The cabin it is in, as the board names it. */
  cabin: string
  request: BunkingRequest
  requestClose?: boolean
  onClose: () => void
}

export function WriteInDetailsPanel({
  name,
  cabin,
  request,
  requestClose = false,
  onClose,
}: WriteInDetailsPanelProps) {
  // The cabin too: one name can be written into two.
  const identity = `${cabin}:${name}`
  return (
    <SlideOverPanel
      identity={identity}
      testId="write-in-details-panel"
      requestClose={requestClose}
      onClose={onClose}
      head={(close) => (
        <PanelHeadSubject
          letter={getInitial(name)}
          name={name}
          facts={['Write-in']}
          onClose={close}
        />
      )}
      strip={
        <PanelFactStrip testId="write-in-strip">
          <PanelFact icon={Home}>{cabin}</PanelFact>
        </PanelFactStrip>
      }
      foot={(close) => <PanelFoot onClose={close} />}
    >
      <BunkingRequestFold subject={identity} request={request} />
    </SlideOverPanel>
  )
}
