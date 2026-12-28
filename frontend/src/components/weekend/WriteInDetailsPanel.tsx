/**
 * A board write-in linked to an adult-weekend Jotform filing (kindred#2759 follow-up), opened from its
 * bunking-request mark.
 *
 * It wears the frame a guest's and a family's panel have (owner, 2026-12-23), so staff learn one panel,
 * and holds only what a write-in has: a name, a cabin, and the filing's bunking request and housing
 * answers (owner, 2026-12-23), accommodation and CPAP, each person's by name when it stands for several
 * (owner, 2026-12-24; the bunking request too, 2026-12-26). There is no CampMinder record behind it, so
 * no first-timer, registered needs, journey or links. Its note stays on the board.
 *
 * Nothing here checks a permission, as nothing does for a guest's Jotform answers: the server sends the
 * filing to a `bunking.manage` caller only, and without it a write-in has no panel to open.
 */
import { Home } from 'lucide-react'

import { PanelFact, PanelFactStrip, PanelFoot, PanelHeadSubject } from '../../kit/PanelHead'
import { SlideOverPanel } from '../../kit/SlideOverPanel'
import type { BunkingRequest } from '../../types/lodging'
import { getInitial } from '../../utils/avatarUtils'
import { filerName } from './bunkingRequest'
import { JotformNeedRow, type JotformLine } from './HousingNeedDetails'
import { BunkingRequestFold, HousingNeedsFold } from './PartyRequestSections'

export interface WriteInDetailsPanelProps {
  /** The write-in's occupant name, as the board shows it. */
  name: string
  /** The room it is in and the part of camp (`cabinOnBoard`). */
  cabin: string
  request: BunkingRequest
  requestClose?: boolean
  onClose: () => void
}

interface NeedRow {
  person?: string
  label: string
  line: JotformLine
}

/**
 * One person's rows, as a guest's panel shows them: a Yes, or any words at all, since people tick No and
 * still write a real need. A bare No asks for nothing.
 */
function needRows(
  accommodation: BunkingRequest['accommodation'],
  cpap: { answer: string; submittedAt: string },
  person?: string
): NeedRow[] {
  const whose = person === undefined ? {} : { person }
  const answer = accommodation?.answer ?? ''
  const details = (accommodation?.details ?? '').trim()
  const rows: NeedRow[] = []
  if (answer === 'Yes' || details !== '') {
    const submittedAt = accommodation?.submitted_at ?? ''
    rows.push({
      ...whose,
      label: 'Accommodation',
      line: { need: 'accommodation', answer, submittedAt, details },
    })
  }
  if (cpap.answer === 'Yes') {
    rows.push({ ...whose, label: 'Power (CPAP)', line: { need: 'cpap', ...cpap, details: '' } })
  }
  return rows
}

/**
 * The write-in's housing answers. It can stand for several people with a form each: then the server lists
 * them, and every row says whose it is, even when only one of them asked for something.
 */
function WriteInHousingNeeds({ request }: { request: BunkingRequest }) {
  const people = request.people ?? []
  const cpap = request.jotform_says?.find((says) => says.need === 'cpap')
  const rows =
    people.length > 0
      ? people.flatMap(({ name, accommodation, cpap: answer = '', submitted_at = '' }) =>
          needRows(accommodation, { answer, submittedAt: submitted_at }, filerName(name))
        )
      : needRows(request.accommodation, {
          answer: cpap?.jotform ?? '',
          submittedAt: cpap?.submitted_at ?? '',
        })
  if (rows.length === 0) return null
  return (
    <HousingNeedsFold>
      <ul className="flex flex-col gap-2.5">
        {rows.map((row, index) => (
          <JotformNeedRow key={index} {...row} />
        ))}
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
