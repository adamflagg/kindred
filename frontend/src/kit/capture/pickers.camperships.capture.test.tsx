// Commit A for plan 05, Camperships: popover pickers and the jump list pinned on the unmigrated code.
// Setups follow RequestSetPicker.test, HistoryFilters.test and JumpBox.test.
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { HistoryFilters } from '../../components/camperships/season/HistoryFilters'
import type { HistoryFilters as Filters } from '../../components/camperships/season/historyModel'
import { JumpBox } from '../../components/camperships/shell/JumpBox'
import { RequestSetPicker } from '../../components/camperships/reports/RequestSetPicker'
import type { AidRequestSet } from '../../services/camperships/aidApi'
import { capture, must } from './pickerHelpers'

vi.mock('../../hooks/camperships/useAidJumpIndex', () => ({
  useAidJumpIndex: () => ({
    data: {
      year: 2027,
      households: [
        {
          household_cm_id: 1000001,
          family_name: 'Johnson',
          people: [{ person_cm_id: 1000002, name: 'Emma Johnson', role: 'camper' }],
        },
        {
          household_cm_id: 1000005,
          family_name: 'Johnson-Chen',
          people: [{ person_cm_id: 1000006, name: 'Olivia Chen', role: 'camper' }],
        },
      ],
    },
    isPending: false,
    error: null,
  }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2027 }))

const NOTE = {
  basis: 'date' as const,
  through: '2027-03-10',
  label: 'requests received through Mar 10, 2027',
  left_out: 4,
  unknown: 0,
}

describe('plan 05 capture: RequestSetPicker', () => {
  function picker(value: AidRequestSet) {
    const view = render(<RequestSetPicker value={value} note={NOTE} onChange={vi.fn()} />)
    return view
  }
  const button = () => screen.getByRole('button', { name: /^Requests: / })

  it('captures request-set-picker', async () => {
    const view = picker({ kind: 'all' })
    await capture('request-set-picker', view.container.firstElementChild)
  })

  it('captures request-set-picker-open', async () => {
    const view = picker({ kind: 'all' })
    await userEvent.click(button())
    await capture('request-set-picker-open', view.container.firstElementChild)
  })

  it('captures request-set-picker-date', async () => {
    const view = picker({ kind: 'date', date: '2027-03-10' })
    await userEvent.click(button())
    await capture('request-set-picker-date', view.container.firstElementChild)
  })
})

describe('plan 05 capture: HistoryFilters Dates picker', () => {
  const NONE: Filters = {
    kind: null,
    actor: null,
    since: null,
    until: null,
    q: '',
    intake: false,
    page: 1,
  }
  function filters() {
    render(
      <HistoryFilters
        filters={NONE}
        actors={['finance@example.com', 'system:intake']}
        kindCounts={[
          { kind: 'rules' as const, operations: 15 },
          { kind: 'offers' as const, operations: 73 },
        ]}
        total={88}
        canSeeRules
        counting={false}
        onChange={vi.fn()}
        onClear={vi.fn()}
      />
    )
    return screen.getByRole('button', { name: /^Dates:/ })
  }

  it('captures history-dates-picker', async () => {
    await capture('history-dates-picker', must(filters().parentElement, 'dates box'))
  })

  it('captures history-dates-picker-open', async () => {
    const button = filters()
    await userEvent.click(button)
    await capture('history-dates-picker-open', must(button.parentElement, 'dates box'))
  })
})

describe('plan 05 capture: JumpBox results', () => {
  it('captures jump-box-results', async () => {
    const view = render(
      <MemoryRouter initialEntries={['/aid/requests']}>
        <JumpBox />
      </MemoryRouter>
    )
    await userEvent.type(screen.getByRole('textbox', { name: 'Jump to a family' }), 'John')
    await capture('jump-box-results', view.container.firstElementChild)
  })
})
