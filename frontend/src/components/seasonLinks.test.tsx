/**
 * Links between pages keep the season the address names. A `?year=` that came in on a link is not
 * saved, so a link that dropped it opened the viewer's own season instead of the one on screen.
 */
import { render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import type { Camper, Session } from '../types/app-types'
import type { SiblingWithEnrollment } from '../hooks/camper/types'
import { emptyCamperSatisfaction } from '../types/satisfaction'
import { BunkingStatusPanel } from './camper/BunkingStatusPanel'
import { HeroHeader } from './camper/HeroHeader'
import { SiblingsPanel } from './camper/SiblingsPanel'
import CamperLink from './CamperLink'
import { CohortDrillDownModal } from './CohortDrillDownModal'
import { SeasonRedirect } from './SeasonRedirect'

vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2025 }))

const at = (url: string, ui: ReactElement) =>
  render(<MemoryRouter initialEntries={[url]}>{ui}</MemoryRouter>)
const hrefs = () => screen.getAllByRole('link').map((a) => a.getAttribute('href'))

const session = { id: 's2', cm_id: 1002, name: 'Session 2', session_type: 'main', year: 2025 }
const enrolled = (id: string): Camper =>
  ({
    id,
    name: 'Emma Johnson',
    first_name: 'Emma',
    last_name: 'Johnson',
    gender: 'F',
    age: 11,
    grade: 5,
    person_cm_id: 1001,
    session_cm_id: 1002,
    expand: { session: session as Session, assigned_bunk: { id: 'b1', name: 'G-1' } },
  }) as unknown as Camper

const hero = (campers: Camper[]) => (
  <HeroHeader
    camper={campers[0] as Camper}
    enrolledCampers={campers}
    currentYear={2025}
    location={null}
    sessionShortName="Session 2"
    pronouns=""
    journeyCounts={{ summers: 1, familyWeekends: 0, adultWeekends: 0 }}
  />
)
const panel = (campers: Camper[]) => (
  <BunkingStatusPanel
    camper={campers[0] as Camper}
    enrolledCampers={campers}
    sessionShortName="Session 2"
    allBunkRequests={[]}
    agePreferenceRequests={[]}
    getRequestSatisfaction={() => ({ satisfied: null, detail: null })}
    camperSatisfaction={emptyCamperSatisfaction(1001)}
  />
)
const BOARD = '/summer/session/2/board?year=2025'

describe('links keep the season in the address', () => {
  it.each([
    ['one enrolment', [enrolled('1')]],
    ['several', [enrolled('1'), enrolled('2')]],
  ])('a camper to the board, %s', (_, campers) => {
    const { unmount } = at('/camper/1001?year=2025', hero(campers))
    expect(hrefs().filter((h) => h === BOARD)).toHaveLength(campers.length)
    expect(hrefs()).toContain('/campers?year=2025')
    unmount()
    at('/camper/1001?year=2025', panel(campers))
    expect(hrefs()).toEqual(campers.map(() => BOARD))
  })

  it('a camper to a sibling', () => {
    const sibling = {
      id: 'p2',
      cm_id: 1003,
      first_name: 'Liam',
      last_name: 'Johnson',
      attendeeStatus: 'enrolled',
    } as unknown as SiblingWithEnrollment
    at(
      '/camper/1001?year=2025',
      <SiblingsPanel siblings={[sibling]} isLoading={false} error={null} />
    )
    expect(hrefs()).toEqual(['/camper/1003?year=2025'])
  })

  it('a cohort list to a camper', () => {
    at(
      '/summer/session/2/bunks?year=2025',
      <CohortDrillDownModal
        selfDisplayName="Emma"
        open
        kind="school"
        label="Riverside Elementary"
        attendees={[
          {
            attendeeId: 'a1',
            personCmId: 1003,
            firstName: 'Liam',
            lastName: 'Garcia',
            preferredName: null,
            grade: 7,
            gender: 'M',
          },
        ]}
        onClose={() => undefined}
      />
    )
    expect(hrefs()).toEqual(['/camper/1003?year=2025'])
  })

  it('the board to a camper', () => {
    at(
      '/summer/session/2/requests?year=2025&tab=x',
      <CamperLink personCmId={1003} displayName="Liam Garcia" isConfirmed />
    )
    expect(hrefs()).toEqual(['/camper/1003?year=2025'])
  })

  it('nothing is added when the address names no season', () => {
    at('/camper/1001', panel([enrolled('1')]))
    expect(hrefs()).toEqual(['/summer/session/2/board'])
  })

  it('a redirect', async () => {
    const Where = () => {
      const { pathname, search } = useLocation()
      return <p>{pathname + search}</p>
    }
    at(
      '/weekend?year=2025',
      <Routes>
        <Route path="/weekend" element={<SeasonRedirect to="/weekend/sessions" />} />
        <Route path="*" element={<Where />} />
      </Routes>
    )
    expect(await screen.findByText('/weekend/sessions?year=2025')).toBeInTheDocument()
  })
})
