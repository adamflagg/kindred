// Capture proof for family `state` (07b, commit A): camper panels' failed and empty states.
// Pinned on UNMIGRATED code; later commits must leave each fixture byte-equal.
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it } from 'vitest'

import { BunkingStatusPanel } from '../../components/camper/BunkingStatusPanel'
import { CampJourneyTimeline } from '../../components/camper/CampJourneyTimeline'
import { ParsedRequestsPanel } from '../../components/camper/ParsedRequestsPanel'
import { SiblingsPanel } from '../../components/camper/SiblingsPanel'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { CurrentYearContext } from '../../hooks/useCurrentYear'
import type { Camper } from '../../types/app-types'
import { emptyCamperSatisfaction } from '../../types/satisfaction'

const COUNTS = { summers: 0, familyWeekends: 0, adultWeekends: 0 }
const YEAR_CTX = {
  currentYear: 2026,
  setCurrentYear: () => {},
  availableYears: [2026, 2025],
  isTransitioning: false,
  isYearReady: true,
}
const CAMPER: Camper = {
  id: '12345:1000001',
  name: 'Emma Johnson',
  age: 12,
  grade: 7,
  gender: 'F',
  session_cm_id: 1000001,
  person_cm_id: 12345,
  created: '2025-01-01T00:00:00Z',
  updated: '2025-01-01T00:00:00Z',
}

describe('state capture: camper panel lines', () => {
  it('CampJourneyTimeline failed with no rows', () => {
    render(
      <CampJourneyTimeline history={[]} counts={COUNTS} currentYear={2026} error={new Error('x')} />
    )
    expectFixture(
      'state',
      'camp-journey-timeline-failed',
      normalisedOuterHtml(screen.getByText("Couldn't load past years").parentElement as Element)
    )
  })
  it('CampJourneyTimeline failed under rows', () => {
    render(
      <CampJourneyTimeline
        history={[
          {
            year: 2024,
            sessionName: 'Session 2',
            sessionType: 'main',
          },
        ]}
        counts={{ ...COUNTS, summers: 1 }}
        currentYear={2026}
        error={new Error('x')}
      />
    )
    expectFixture(
      'state',
      'camp-journey-timeline-failed-under-rows',
      normalisedOuterHtml(screen.getByText("Couldn't load past years"))
    )
  })
  it('CampJourneyTimeline first year', () => {
    render(<CampJourneyTimeline history={[]} counts={COUNTS} currentYear={2026} />)
    expectFixture(
      'state',
      'camp-journey-timeline-first-year',
      normalisedOuterHtml(screen.getByText('First year at camp!').parentElement as Element)
    )
  })
  it('SiblingsPanel failed', () => {
    render(
      <MemoryRouter>
        <CurrentYearContext.Provider value={YEAR_CTX}>
          <SiblingsPanel siblings={[]} isLoading={false} error={new Error('x')} />
        </CurrentYearContext.Provider>
      </MemoryRouter>
    )
    expectFixture(
      'state',
      'siblings-panel-failed',
      normalisedOuterHtml(screen.getByText('Error loading siblings').parentElement as Element)
    )
  })
  it('SiblingsPanel empty', () => {
    render(
      <MemoryRouter>
        <CurrentYearContext.Provider value={YEAR_CTX}>
          <SiblingsPanel siblings={[]} isLoading={false} error={null} />
        </CurrentYearContext.Provider>
      </MemoryRouter>
    )
    expectFixture(
      'state',
      'siblings-panel-empty',
      normalisedOuterHtml(screen.getByText('No siblings found').parentElement as Element)
    )
  })
  it('ParsedRequestsPanel empty', () => {
    render(<ParsedRequestsPanel requests={[]} />)
    fireEvent.click(screen.getByText('Parsed Bunk Requests'))
    expectFixture(
      'state',
      'parsed-requests-panel-empty',
      normalisedOuterHtml(
        screen.getByText('No parsed bunk requests found').parentElement as Element
      )
    )
  })
  it('BunkingStatusPanel none on file', () => {
    render(
      <MemoryRouter>
        <BunkingStatusPanel
          camper={CAMPER}
          sessionShortName="S1"
          allBunkRequests={[]}
          agePreferenceRequests={[]}
          getRequestSatisfaction={() => ({ satisfied: null, detail: null })}
          camperSatisfaction={emptyCamperSatisfaction(12345)}
        />
      </MemoryRouter>
    )
    expectFixture(
      'state',
      'bunking-status-panel-none',
      normalisedOuterHtml(screen.getByText('No bunk requests on file').parentElement as Element)
    )
  })
})
