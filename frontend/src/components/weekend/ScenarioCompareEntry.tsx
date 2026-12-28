/**
 * The "Compare with CampMinder" entry point (kindred#2478 §5) — the button
 * that opens the scenario-vs-mirror report, and the modal it opens.
 *
 * Rides in the page header's action group beside "Push write-ins", where
 * summer's `SessionHeader` puts its own actions, for the reason that entry
 * documents. The two stay apart where summer joins its three: neither has to
 * come first (owner, 2026-12-28, question 287).
 *
 * Present only where a comparison could ever mean anything, and ABSENT
 * everywhere else — `opacity-40` is the board's vocabulary for a REFUSAL
 * (CLAUDE.md §4), and an affordance with nothing behind it is not a refusal.
 * Three conditions:
 *
 *  * inside a scenario — the mirror cannot be compared against itself;
 *  * held by a `bunking.manage` user — the endpoint is gated exactly as
 *    `/push/preview` is, and for the same reason: it writes nothing, but
 *    reviewing a plan against CampMinder is part of the same staff workflow
 *    placing families is;
 *  * on a real weekend — `sessionCmId > 0`, since a board under test defaults
 *    it to 0 and the endpoint requires a positive id.
 *
 * There used to be a fourth, FAMILY CAMP ONLY (owner ruling §5.1), because
 * adult custom values refreshed only weekly and a compare would have graded a
 * plan against stale data. kindred#2760 put adult guests in the bounded daily
 * person pass, and the owner lifted the gate on 2026-09-23. The compare is
 * grain-aware (a guest is keyed on the person), so adult weekends need no
 * branch here.
 */
import { GitCompare } from 'lucide-react'
import { useState } from 'react'

import { ScenarioCompareModal } from './ScenarioCompareModal'
import { BandButton } from '../../kit/BandActions'

interface ScenarioCompareEntryProps {
  year: number
  /** `0` is "no weekend selected" and hides the entry. */
  sessionCmId: number
  /** `''` is the CampMinder mirror — nothing to compare, so nothing renders. */
  scenario: string
  canManage: boolean
  /** The weekend's `session_type`: an adult weekend marks Jotform-linked write-ins. */
  sessionType?: string | undefined
}

export function ScenarioCompareEntry({
  year,
  sessionCmId,
  scenario,
  canManage,
  sessionType,
}: ScenarioCompareEntryProps) {
  const [open, setOpen] = useState(false)

  if (scenario === '' || !canManage || sessionCmId <= 0) return null

  return (
    <>
      <BandButton
        tone="sky"
        onClick={() => {
          setOpen(true)
        }}
        icon={<GitCompare className="h-[15px] w-[15px]" />}
      >
        Compare with CampMinder
      </BandButton>
      <ScenarioCompareModal
        year={year}
        sessionType={sessionType}
        sessionCmId={sessionCmId}
        scenario={scenario}
        isOpen={open}
        onClose={() => {
          setOpen(false)
        }}
      />
    </>
  )
}
