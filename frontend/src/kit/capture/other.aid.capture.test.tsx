// Commit A for plan 13 (Camperships): the JumpBox keycap, pinned on the unmigrated code.
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterAll, beforeAll, describe, it, vi } from 'vitest'

import { JumpBox } from '../../components/camperships/shell/JumpBox'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'

const LOADED = {
  data: {
    year: 2027,
    households: [
      {
        household_cm_id: 1000001,
        family_name: 'Johnson',
        people: [{ person_cm_id: 1000002, name: 'Emma Johnson', role: 'camper' }],
      },
    ],
  },
  isPending: false,
  error: null,
}
vi.mock('../../hooks/camperships/useAidJumpIndex', () => ({ useAidJumpIndex: () => LOADED }))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2027 }))

beforeAll(() => {
  vi.useFakeTimers({ now: new Date('2026-07-01T12:00:00Z'), toFake: ['Date'] })
})
afterAll(() => {
  vi.useRealTimers()
})

describe('plan 13 capture: aid', () => {
  it('kbd: the jump box keycap', () => {
    const view = render(
      <MemoryRouter initialEntries={['/aid/requests']}>
        <JumpBox />
      </MemoryRouter>
    )
    expectFixture('kbd', 'jump-box', normalisedHtml(view.container))
  })
})
