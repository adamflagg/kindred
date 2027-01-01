// Kit capture 02b (cards): the camper record's panel surfaces (identity, raw data, parsed requests,
// siblings, bunking status, camp journey), folds drawn closed and open. Fixtures generated on the
// unmigrated code (commit A). Mocks follow components/camper/IdentityPanel.test.tsx and
// BunkingStatusPanel.test.tsx; data is fictional.
import { fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import { BunkingStatusPanel } from '../../components/camper/BunkingStatusPanel'
import { CampJourneyTimeline } from '../../components/camper/CampJourneyTimeline'
import { IdentityPanel } from '../../components/camper/IdentityPanel'
import { ParsedRequestsPanel } from '../../components/camper/ParsedRequestsPanel'
import { RawDataPanel } from '../../components/camper/RawDataPanel'
import { SiblingsPanel } from '../../components/camper/SiblingsPanel'
import { CurrentYearContext, type CurrentYearContextType } from '../../hooks/useCurrentYear'
import type { HistoricalRecord, SiblingWithEnrollment } from '../../hooks/camper/types'
import { createWrapper } from '../../test/testUtils'
import type { Camper } from '../../types/app-types'
import { emptyCamperSatisfaction } from '../../types/satisfaction'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

vi.mock('../../hooks/useCamperCohorts', () => ({
  useCamperCohorts: () => ({ cohorts: null, isLoading: false }),
}))
vi.mock('../../hooks/useCohortRequestRelations', () => ({
  useCohortRequestRelations: () => ({ relations: new Map(), isLoading: false }),
}))
vi.mock('../../hooks/useCohortBunkAssignments', () => ({
  useCohortBunkAssignments: () => ({ bunkByPerson: new Map(), isLoading: false }),
}))

const YEAR_CONTEXT: CurrentYearContextType = {
  currentYear: 2026,
  setCurrentYear: vi.fn(),
  availableYears: [2026],
  isTransitioning: false,
  isYearReady: true,
}

const Base = createWrapper()
function wrapper({ children }: { children: ReactNode }) {
  return (
    <Base>
      <CurrentYearContext.Provider value={YEAR_CONTEXT}>{children}</CurrentYearContext.Provider>
    </Base>
  )
}

const camper = {
  id: 'c1',
  cm_id: 1000001,
  first_name: 'Emma',
  last_name: 'Johnson',
  birthdate: '2014-03-05',
  gender: 'F',
  grade: 6,
  school: 'Riverside Elementary',
} as unknown as Camper

const RAW = {
  share_bunk_with: 'fixture share',
  do_not_share_bunk_with: 'fixture do-not',
  internal_bunk_notes: 'fixture internal',
  bunking_notes_notes: 'fixture bunking',
  ret_parent_socialize_with_best: 'fixture social',
  first_name: 'Emma',
  last_name: 'Johnson',
  person_cm_id: 1000001,
}

const sibling = {
  id: 'p2',
  cm_id: 3000002,
  first_name: 'David',
  last_name: 'Johnson',
  gender: 'M',
  grade: 5,
  grade_name: '5th',
  age: 10.04,
  attendeeStatus: 'enrolled',
  session: { id: 's', cm_id: 1, name: 'Session 2', session_type: 'main' },
  additionalSessions: [],
} as unknown as SiblingWithEnrollment

const JOURNEY: HistoricalRecord[] = [
  { year: 2025, sessionName: 'Session 1', sessionType: 'main', bunkName: 'G-8B' },
  { year: 2024, sessionName: 'Session 3', sessionType: 'main', bunkName: 'G-4A' },
]

function outerOf(container: HTMLElement): Element {
  const el = container.firstElementChild
  if (!el) throw new Error('nothing rendered')
  return el
}

// The ages in the stored captures are those of December 2026, so today is fixed there.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-15T12:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('card surfaces: camper panels', () => {
  it('card-identity-panel-closed', () => {
    const { container } = render(
      <IdentityPanel camper={camper} location="Rivertown" congregation={null} pronouns="she/her" />,
      { wrapper }
    )
    expectFixture('card', 'identity-panel-105-closed', normalisedOuterHtml(outerOf(container)))
  })

  it('card-identity-panel-open', () => {
    const { container } = render(
      <IdentityPanel
        camper={camper}
        location="Rivertown"
        congregation={null}
        pronouns="she/her"
        defaultExpanded
      />,
      { wrapper }
    )
    expectFixture('card', 'identity-panel-105-open', normalisedOuterHtml(outerOf(container)))
  })

  it('card-raw-data-panel-closed', () => {
    const { container } = render(<RawDataPanel data={RAW} year={2026} />)
    expectFixture('card', 'raw-data-panel-145-closed', normalisedOuterHtml(outerOf(container)))
  })

  it('card-raw-data-panel-open', () => {
    const { container } = render(<RawDataPanel data={RAW} year={2026} defaultExpanded />)
    expectFixture('card', 'raw-data-panel-145-open', normalisedOuterHtml(outerOf(container)))
  })

  it('card-parsed-requests-panel-closed', () => {
    const { container } = render(<ParsedRequestsPanel requests={[]} />)
    expectFixture(
      'card',
      'parsed-requests-panel-32-closed',
      normalisedOuterHtml(outerOf(container))
    )
  })

  it('card-parsed-requests-panel-open', () => {
    const { container } = render(<ParsedRequestsPanel requests={[]} />)
    fireEvent.click(screen.getByText('Parsed Bunk Requests'))
    expectFixture('card', 'parsed-requests-panel-32-open', normalisedOuterHtml(outerOf(container)))
  })

  it('card-siblings-panel', () => {
    const { container } = render(
      <SiblingsPanel siblings={[sibling]} isLoading={false} error={null} viewingYear={2026} />,
      { wrapper }
    )
    expectFixture('card', 'siblings-panel-39', normalisedOuterHtml(outerOf(container)))
  })

  it('card-camp-journey-timeline', () => {
    const { container } = render(
      <CampJourneyTimeline
        history={JOURNEY}
        counts={{ summers: 2, familyWeekends: 0, adultWeekends: 0 }}
        currentYear={2025}
      />
    )
    expectFixture('card', 'camp-journey-timeline-45', normalisedOuterHtml(outerOf(container)))
  })

  it('card-bunking-status-panel', () => {
    const { container } = render(
      <MemoryRouter>
        <BunkingStatusPanel
          camper={{
            id: '12345:1000001',
            name: 'Emma Johnson',
            age: 12,
            grade: 7,
            gender: 'F',
            session_cm_id: 1000001,
            person_cm_id: 12345,
            created: '2025-01-01T00:00:00Z',
            updated: '2025-01-01T00:00:00Z',
          }}
          sessionShortName="S1"
          allBunkRequests={[]}
          agePreferenceRequests={[]}
          getRequestSatisfaction={() => ({ satisfied: null, detail: null })}
          camperSatisfaction={emptyCamperSatisfaction(12345)}
        />
      </MemoryRouter>
    )
    expectFixture('card', 'bunking-status-panel-202', normalisedOuterHtml(outerOf(container)))
  })
})
