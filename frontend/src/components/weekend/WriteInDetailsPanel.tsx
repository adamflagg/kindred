/**
 * A board write-in linked to an adult-weekend Jotform filing (kindred#2759 follow-up), opened from its
 * bunking-request mark.
 *
 * It wears the frame a guest's and a family's panel have (owner, 2026-12-23), so staff learn one panel,
 * and holds only what a write-in has: a name, a cabin, and the filing's bunking request and housing
 * accommodation answer (owner, 2026-12-23). There is no CampMinder record behind it, so no first-timer,
 * registered needs, journey or links. Its note stays on the board.
 *
 * Nothing here checks a permission, as nothing does for a guest's Jotform answers: the server sends the
 * filing to a `bunking.manage` caller only, and without it a write-in has no panel to open.
 */
import { Home } from 'lucide-react'

import { PanelFact, PanelFactStrip, PanelFoot, PanelHeadSubject } from '../../kit/PanelHead'
import { SlideOverPanel } from '../../kit/SlideOverPanel'
import type { BunkingRequest } from '../../types/lodging'
import { getInitial } from '../../utils/avatarUtils'
import { JotformNeedRow } from './HousingNeedDetails'
import { BunkingRequestFold, HousingNeedsFold } from './PartyRequestSections'

export interface WriteInDetailsPanelProps {
  /** The write-in's occupant name, as the board shows it. */
  name: string
  /** The cabin it is in, as the board names it. */
  cabin: string
  request: BunkingRequest
  requestClose?: boolean
  onClose: () => void
}

/**
 * The filing's housing accommodation answer and what they wrote, as a guest's panel shows them: a Yes, or
 * any words at all, since people tick No and still write a real need. A bare No asks for nothing.
 */
function WriteInHousingNeeds({ request }: { request: BunkingRequest }) {
  const answer = request.accommodation?.answer ?? ''
  const details = (request.accommodation?.details ?? '').trim()
  if (answer !== 'Yes' && details === '') return null
  return (
    <HousingNeedsFold>
      <ul>
        <JotformNeedRow
          label="Accommodation"
          line={{
            need: 'accommodation',
            answer,
            submittedAt: request.accommodation?.submitted_at ?? '',
            details,
          }}
        />
      </ul>
    </HousingNeedsFold>
  )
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
      <WriteInHousingNeeds request={request} />
    </SlideOverPanel>
  )
}
