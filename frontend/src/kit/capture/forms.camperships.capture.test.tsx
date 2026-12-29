// Kit capture 09a (checkbox): Camperships household, intake and money boxes. Harnesses follow
// RoundActions.test, tables.aid-household.capture, LinkResponseEditor.test and PlaceEditor's own hooks.
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { DecisionPanel } from '../../components/camperships/household/DecisionPanel'
import { householdRequest } from '../../components/camperships/household/householdFixtures'
import { roundLines } from '../../components/camperships/household/householdModel'
import { RoundChecklist } from '../../components/camperships/household/RoundActions'
import {
  ADULT_SESSIONS,
  DANA,
  DANA_LINK,
} from '../../components/camperships/intake/adultFormFixtures'
import { sessionIndex } from '../../components/camperships/intake/intakeModel'
import { LinkResponseEditor } from '../../components/camperships/intake/LinkResponseEditor'
import { PlaceEditor } from '../../components/camperships/money/PlaceEditor'
import { JOHNSON_SPLIT } from '../../components/camperships/money/toPlaceFixtures'
import { gridRow, ROW_SAMUEL, roundOut } from '../../components/camperships/requests/gridFixtures'
import { normalisedOuterHtml } from './renderSnapshot'
import { expectFixture } from './fixture'
import { boxSites, DROP } from './formsSites'

const mutation = () => ({ isPending: false, mutate: vi.fn(), mutateAsync: vi.fn() })
vi.mock('../../hooks/camperships/useAidWrites', () => ({
  useAidTickPosted: () => mutation(),
  useAidTickAccepted: () => mutation(),
  useAidUndoPosted: () => mutation(),
  useAidRound3Decision: () => mutation(),
}))
vi.mock('../../hooks/camperships/useAidToPlaceWrites', () => ({
  useAidPlaceLine: () => mutation(),
}))
vi.mock('../../hooks/camperships/useAidPlacePreview', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks/camperships/useAidPlacePreview')>()
  return {
    ...actual,
    useAidPlacePreview: () => ({ data: undefined, isPending: true, error: null }),
  }
})

describe('checkbox capture: camperships household, intake and money', () => {
  it('RoundActions.ticks', () => {
    const samuel = householdRequest(ROW_SAMUEL)
    const line = roundLines(samuel).find((l) => l.round === 1)
    if (line === undefined) throw new Error('no round 1 line')
    const { container } = render(<RoundChecklist request={samuel} line={line} year={2027} />)
    expectFixture('checkbox', 'round-actions-ticks', boxSites(container))
  })

  it('DecisionPanel.ticks', () => {
    const request = householdRequest(
      gridRow({
        total_decided: 800,
        total_posted: 800,
        rounds: [
          roundOut(1, 'posted', {
            decided: 800,
            posted: 800,
            posted_on: '2027-03-09',
          }),
          roundOut(2, 'needs_offer', { decided: 300 }),
        ],
      })
    )
    const { container } = render(<DecisionPanel lines={roundLines(request)} total={1100} />)
    const ticks = Array.from(container.querySelectorAll('[data-testid^="tick-"]'))
    if (ticks.length === 0) throw new Error('no ticks')
    expectFixture(
      'checkbox',
      'decision-panel-ticks',
      ticks.map((t) => normalisedOuterHtml(t, { dropAttributes: DROP })).join('\n')
    )
  })

  it('LinkResponseEditor.choices', () => {
    const { container } = render(
      <MemoryRouter>
        <LinkResponseEditor
          response={DANA}
          link={DANA_LINK}
          year={2027}
          names={sessionIndex(ADULT_SESSIONS, 2027)}
          onLink={vi.fn(() => Promise.resolve())}
          onCancel={vi.fn()}
          search={vi.fn(() => Promise.resolve([]))}
        />
      </MemoryRouter>
    )
    expectFixture('checkbox', 'link-response-editor-choices', boxSites(container))
  })

  it('PlaceEditor.default', () => {
    render(
      <PlaceEditor
        line={JOHNSON_SPLIT}
        year={2027}
        mode="another"
        inFlight={{ has: () => false, begin: () => true, end: vi.fn() }}
        onCancel={vi.fn()}
        onDone={vi.fn()}
        onRefused={vi.fn()}
      />
    )
    expect(screen.getAllByRole('radio').length).toBeGreaterThan(0)
    expectFixture('checkbox', 'place-editor-default', boxSites(document.body))
  })
})
