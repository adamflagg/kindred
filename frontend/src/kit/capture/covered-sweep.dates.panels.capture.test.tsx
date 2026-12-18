// Kit capture 12c (date): the profile, identity panel and sheets tab date text in two time zones (commit A).
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import type { ReactNode } from 'react'
import { describe, it, vi } from 'vitest'

import { SheetsTab } from '../../components/admin/SheetsTab'
import { IdentityPanel } from '../../components/camper/IdentityPanel'
import User from '../../components/User'
import { CurrentYearContext } from '../../hooks/useCurrentYear'
import type { SheetsWorkbook } from '../../hooks/useSheetsWorkbooks'
import { createWrapper } from '../../test/testUtils'
import type { Camper } from '../../types/app-types'
import { useZone, ZONES } from './dateZones'
import { expectFixture } from './fixture'
import { normalisedHtml, normalisedOuterHtml } from './renderSnapshot'

vi.mock('../../lib/pocketbase', () => ({
  pb: { files: { getURL: vi.fn().mockReturnValue('') } },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: {
      id: 'user-1',
      name: 'Emma Johnson',
      email: 'emma@example.com',
      avatar: '',
      last_login: '2026-07-03 10:30:00.000Z',
    },
    isLoading: false,
    isAuthenticated: true,
    isBypassMode: false,
    logout: vi.fn(),
    error: null,
  }),
}))
vi.mock('../../hooks/useCamperCohorts', () => ({
  useCamperCohorts: () => ({ cohorts: null, isLoading: false }),
}))
vi.mock('../../hooks/useCohortRequestRelations', () => ({
  useCohortRequestRelations: () => ({ relations: new Map(), isLoading: false }),
}))
vi.mock('../../hooks/useCohortBunkAssignments', () => ({
  useCohortBunkAssignments: () => ({ bunkByPerson: new Map(), isLoading: false }),
}))

const wb = (id: string, last_sync: string): SheetsWorkbook => ({
  id,
  spreadsheet_id: `sheet_${id}`,
  workbook_type: 'year',
  year: 2026,
  title: `Workbook ${id}`,
  url: `https://sheets.example.test/${id}`,
  tab_count: 4,
  total_records: 1200,
  status: 'ok',
  error_message: '',
  created: '2026-01-01 00:00:00.000Z',
  last_sync,
})
vi.mock('../../hooks/useSheetsWorkbooks', () => ({
  useSheetsWorkbooks: () => ({
    data: [
      wb('w1', '2026-07-04 07:00:00.000Z'),
      wb('w2', '2026-07-04T23:30:00Z'),
      wb('w3', '2026-12-31 08:15:00.000Z'),
      wb('w4', ''),
    ],
    isLoading: false,
    error: null,
  }),
  useMultiWorkbookExport: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock('../../hooks/useCurrentYear', async (importActual) => ({
  ...(await importActual<typeof import('../../hooks/useCurrentYear')>()),
  useYear: () => 2026,
}))

const camper = (birthdate: string) =>
  ({
    id: 'c1',
    cm_id: 1000001,
    first_name: 'Emma',
    last_name: 'Johnson',
    birthdate,
    gender: 'F',
    grade: 6,
    school: 'Riverside Elementary',
  }) as unknown as Camper

describe.each(ZONES)('panel dates in %s', (zone, tag) => {
  useZone(zone)

  it('User last login', () => {
    render(
      <MemoryRouter>
        <User />
      </MemoryRouter>
    )
    expectFixture(
      'date',
      `user-133-${tag}`,
      normalisedOuterHtml(screen.getByTestId('profile-last-login'))
    )
  })

  it('SheetsTab last sync', () => {
    const { container } = render(<SheetsTab />)
    expectFixture('date', `sheets-tab-78-${tag}`, normalisedHtml(container))
  })

  it('IdentityPanel birthday', () => {
    const Base = createWrapper()
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Base>
        <CurrentYearContext.Provider
          value={{
            currentYear: 2026,
            setCurrentYear: vi.fn(),
            availableYears: [2026],
            isTransitioning: false,
            isYearReady: true,
          }}
        >
          {children}
        </CurrentYearContext.Provider>
      </Base>
    )
    const out = ['2014-03-05', '2014-01-01', '2014-12-31'].map((birthdate) => {
      const { container, unmount } = render(
        <IdentityPanel
          camper={camper(birthdate)}
          location={null}
          congregation={null}
          pronouns="she/her"
          defaultExpanded
        />,
        { wrapper }
      )
      const text = normalisedHtml(container)
      unmount()
      return text
    })
    expectFixture('date', `identity-panel-118-${tag}`, out.join('\n'))
  })
})
