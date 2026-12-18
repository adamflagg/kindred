// Commit A for plan 04 (tables): Camperships Today's to-do tables. TodayTodos is not migrated;
// its fixture guards against collateral change.
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import { line, REGISTRAR_TODAY } from '../../components/camperships/today/todayFixtures'
import { rankLines, REGISTRAR_ORDER } from '../../components/camperships/today/todayModel'
import { TodayTodos } from '../../components/camperships/today/TodayTodos'
import { expectFixture } from './fixture'
import { tablesOf } from './tablesOf'

const VIEW = { year: 2027, asOf: { kind: 'live' } } as const
const { top, rest } = rankLines(REGISTRAR_TODAY.casework ?? [], REGISTRAR_ORDER)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-04-10T18:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('TodayTodos', () => {
  it('aid-today-todos', () => {
    const { container } = render(
      <MemoryRouter>
        <TodayTodos lines={top} rest={rest} view={VIEW} empty="" />
      </MemoryRouter>
    )
    fireEvent.click(screen.getByText('Everything else'))
    expectFixture('table', 'aid-today-todos', tablesOf(container))
  })

  it('aid-today-todos-concerns', () => {
    const { container } = render(
      <MemoryRouter>
        <TodayTodos
          lines={[line('intake', 3)]}
          rest={[]}
          view={VIEW}
          ranked={false}
          nextHead="Why"
          empty=""
        />
      </MemoryRouter>
    )
    expectFixture('table', 'aid-today-todos-concerns', tablesOf(container))
  })
})
