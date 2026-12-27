import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation, useNavigate, useParams } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { AidView } from '../view/asOf'
import type { ApiAidToday } from '../../../types/api-types'
import { gridRow, GRID_ROWS } from '../requests/gridFixtures'
import { line, REGISTRAR_TODAY } from '../today/todayFixtures'
import { QueueWalkStrip } from './QueueWalkStrip'
import { useQueueWalk } from './useQueueWalk'

let rows: typeof GRID_ROWS
const prefetched: Array<number | null> = []
vi.mock('../../../hooks/camperships/useAidGrid', () => ({
  useAidGrid: () => ({ data: { year: 2027, rules_version: 1, rows } }),
}))
// Today's read, whose lines carry the order Start Queue Walk steps through.
let todayData: ApiAidToday | undefined
const todayAsked: Array<boolean | undefined> = []
vi.mock('../../../hooks/camperships/useAidToday', () => ({
  useAidToday: ({ enabled }: { enabled?: boolean } = {}) => {
    todayAsked.push(enabled)
    return { data: enabled === false ? undefined : todayData }
  },
}))
vi.mock('../../../hooks/camperships/useAidHouseholdPage', () => ({
  usePrefetchHousehold: (id: number | null) => {
    prefetched.push(id)
  },
}))

const VIEW: AidView = { year: 2027, asOf: { kind: 'live' } }

function Where() {
  const { pathname, search } = useLocation()
  return <div data-testid="where">{pathname + search}</div>
}

function Page({ beforeLeave }: { beforeLeave?: ((go: () => void) => void) | undefined }) {
  // The id follows the route, as the household page's does.
  const { householdCmId } = useParams()
  const id = Number(householdCmId)
  const navigate = useNavigate()
  const walk = useQueueWalk(id, VIEW, beforeLeave)
  return (
    <>
      <button type="button" onClick={() => void navigate('/aid/households/9999999?from=all')}>
        jump to a family outside the view
      </button>
      {walk && <QueueWalkStrip walk={walk} beforeLeave={beforeLeave} />}
      <Where />
    </>
  )
}

function tree(path: string, beforeLeave?: (go: () => void) => void) {
  return (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/aid/households/:householdCmId" element={<Page beforeLeave={beforeLeave} />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  )
}

const without = (id: number) => GRID_ROWS.filter((row) => row.household_cm_id !== id)

beforeEach(() => {
  rows = GRID_ROWS
  prefetched.length = 0
  todayData = undefined
  todayAsked.length = 0
})

describe("a walk started from Today steps in Today's order, oldest first (owner 2026-12-23)", () => {
  // Needs an offer as the grid lists it: Achterberg, Birdsong, Castellanos. Waiting longest first: Castellanos, Achterberg, Birdsong.
  const family = (id: number, name: string) =>
    gridRow({
      request_id: `req${String(id)}`,
      household_cm_id: id,
      family_name: `The ${name} Family`,
    })
  const [ACHTERBERG, BIRDSONG, CASTELLANOS] = [1000011, 1000012, 1000013] as const
  const START = `/aid/households/${String(CASTELLANOS)}?from=needs-offer&walk=oldest`
  const today = (...order: number[]): ApiAidToday => ({
    ...REGISTRAR_TODAY,
    casework: [line('needs_offer', order.length, { walk_order: order })],
  })
  beforeEach(() => {
    rows = [
      family(ACHTERBERG, 'Achterberg'),
      family(BIRDSONG, 'Birdsong'),
      family(CASTELLANOS, 'Castellanos'),
    ]
    todayData = today(CASTELLANOS, ACHTERBERG, BIRDSONG)
  })

  it('reaches every family in the queue from the one that has waited longest', async () => {
    render(tree(START))
    expect(screen.getByText('start of the list')).toBeInTheDocument()
    expect(screen.getByText(/1 of 3 families/)).toBeInTheDocument()
    await userEvent.keyboard(']')
    expect(screen.getByTestId('where')).toHaveTextContent(
      `/aid/households/${String(ACHTERBERG)}?from=needs-offer&walk=oldest&year=2027`
    )
    await userEvent.keyboard(']')
    expect(screen.getByTestId('where')).toHaveTextContent(`/aid/households/${String(BIRDSONG)}?`)
    expect(screen.getByText(/3 of 3 families/)).toBeInTheDocument()
    expect(screen.getByText('end of the list')).toBeInTheDocument()
  })

  it("goes Back to the grid with no trace of Today's order, which the grid does not show", () => {
    render(tree(START))
    expect(screen.getByRole('link', { name: '← Back to Needs an offer' })).toHaveAttribute(
      'href',
      `/aid/requests?view=needs-offer&row=req${String(CASTELLANOS)}&year=2027`
    )
  })

  it('claims no place until Today has loaded, rather than the place in another order', () => {
    todayData = undefined
    render(tree(START))
    expect(screen.queryByText(/families/)).toBeNull()
    expect(screen.queryByText(/not in Needs an offer now/)).toBeNull()
  })

  it('goes on to the next longest waiting after the family is dealt with, whichever read refreshes first', () => {
    const next = () => screen.getByRole('link', { name: /›$/ })
    const { rerender } = render(tree(START))
    todayData = today(ACHTERBERG, BIRDSONG)
    rerender(tree(START))
    expect(next()).toHaveTextContent('The Achterberg Family')
    rows = rows.filter((row) => row.household_cm_id !== CASTELLANOS)
    rerender(tree(START))
    expect(next()).toHaveTextContent('The Achterberg Family')
  })

  it('keeps the place of a family that still waits on a newer request, so the walk skips nobody', async () => {
    const { rerender } = render(tree(START))
    // Castellanos's older request is dealt with: Today refreshes with Castellanos last, by the request still open.
    todayData = today(ACHTERBERG, BIRDSONG, CASTELLANOS)
    rerender(tree(START))
    expect(screen.getByText(/1 of 3 families/)).toBeInTheDocument()
    await userEvent.keyboard(']')
    expect(screen.getByTestId('where')).toHaveTextContent(`/aid/households/${String(ACHTERBERG)}?`)
    // Off Castellanos's page the walk follows Today's order as it is now, so Castellanos's other request is still ahead.
    expect(screen.getByText(/1 of 3 families/)).toBeInTheDocument()
    await userEvent.keyboard(']')
    await userEvent.keyboard(']')
    expect(screen.getByTestId('where')).toHaveTextContent(`/aid/households/${String(CASTELLANOS)}?`)
    expect(screen.getByText('end of the list')).toBeInTheDocument()
  })

  it('takes the new order when the family joins the line after the page opened', () => {
    todayData = today(ACHTERBERG, BIRDSONG)
    const { rerender } = render(tree(START))
    todayData = today(ACHTERBERG, CASTELLANOS, BIRDSONG)
    rerender(tree(START))
    expect(screen.getByText(/2 of 3 families/)).toBeInTheDocument()
  })

  it("walks the grid's order for someone whose Today has no such line", () => {
    todayData = { ...REGISTRAR_TODAY, casework: null }
    render(tree(START))
    expect(screen.getByText(/3 of 3 families/)).toBeInTheDocument()
  })

  it('never reads Today for a walk started from the grid', () => {
    render(tree(`/aid/households/${String(CASTELLANOS)}?from=needs-offer`))
    expect(screen.getByText(/3 of 3 families/)).toBeInTheDocument()
    expect(todayAsked.every((enabled) => enabled === false)).toBe(true)
  })
})

describe('the walk after the family leaves the view (PR 7 I2)', () => {
  it('keeps both remembered neighbours, and ] steps to the remembered next', async () => {
    const { rerender } = render(tree('/aid/households/1000005?from=all'))
    expect(screen.getByText(/3 of 4 families/)).toBeInTheDocument()
    rows = without(1000005)
    rerender(tree('/aid/households/1000005?from=all'))
    expect(screen.getByText('not in All now')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /‹ The Garcia Family/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /The Sam Family.* ›/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '← Back to All' })).toBeInTheDocument()
    expect(prefetched.at(-1)).toBe(1000007)
    await userEvent.keyboard(']')
    expect(screen.getByTestId('where')).toHaveTextContent(
      '/aid/households/1000007?from=all&year=2027'
    )
  })

  it('offers only the previous when the family was last', () => {
    const { rerender } = render(tree('/aid/households/1000007?from=all'))
    rows = without(1000007)
    rerender(tree('/aid/households/1000007?from=all'))
    expect(screen.getByText('not in All now')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /‹ The Chen Family/ })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /›$/ })).toBeNull()
  })

  it('a fresh arrival on a family not in the view has no neighbours', () => {
    rows = without(1000005)
    render(tree('/aid/households/1000005?from=all'))
    expect(screen.getByText('not in All now')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /‹|›$/ })).toBeNull()
  })
})

describe('the remembered neighbours (PR 8 review m4-m6)', () => {
  it('follows the neighbours by household when another family leaves too', () => {
    const { rerender } = render(tree('/aid/households/1000005?from=all'))
    expect(screen.getByText(/3 of 4 families/)).toBeInTheDocument()
    rows = GRID_ROWS.filter(
      (row) => row.household_cm_id !== 1000005 && row.household_cm_id !== 1000001
    )
    rerender(tree('/aid/households/1000005?from=all'))
    expect(screen.getByRole('link', { name: /‹ The Garcia Family/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /The Sam Family.* ›/ })).toBeInTheDocument()
  })

  it('prints no edge words beside "not in X now" once the view is empty', () => {
    rows = GRID_ROWS.filter((row) => row.household_cm_id === 1000005)
    const { rerender } = render(tree('/aid/households/1000005?from=all'))
    expect(screen.getByText(/1 of 1 families/)).toBeInTheDocument()
    rows = []
    rerender(tree('/aid/households/1000005?from=all'))
    expect(screen.getByText('not in All now')).toBeInTheDocument()
    expect(screen.queryByText('start of the list')).toBeNull()
    expect(screen.queryByText('end of the list')).toBeNull()
  })

  it('returns to its place in the list when the family re-enters the view', () => {
    const { rerender } = render(tree('/aid/households/1000005?from=all'))
    rows = without(1000005)
    rerender(tree('/aid/households/1000005?from=all'))
    expect(screen.getByText('not in All now')).toBeInTheDocument()
    rows = GRID_ROWS
    rerender(tree('/aid/households/1000005?from=all'))
    expect(screen.getByText(/3 of 4 families/)).toBeInTheDocument()
    expect(screen.queryByText('not in All now')).toBeNull()
    expect(screen.getByRole('link', { name: /‹ The Garcia Family/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /The Sam Family.* ›/ })).toBeInTheDocument()
  })

  it('forgets the memory when the route moves to another family', async () => {
    render(tree('/aid/households/1000005?from=all'))
    await userEvent.click(screen.getByRole('button', { name: /jump to a family outside/ }))
    expect(screen.getByText('not in All now')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /‹|›$/ })).toBeNull()
  })

  it('has no previous link when the first family leaves, and the next is the old second', () => {
    const { rerender } = render(tree('/aid/households/1000001?from=all'))
    expect(screen.getByText(/1 of 4 families/)).toBeInTheDocument()
    rows = without(1000001)
    rerender(tree('/aid/households/1000001?from=all'))
    expect(screen.getByText('not in All now')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /^‹/ })).toBeNull()
    expect(screen.getByRole('link', { name: /The Garcia Family.* ›/ })).toBeInTheDocument()
  })
})

describe('beforeLeave (owner F2 4)', () => {
  it('defers the ] key until go() runs', async () => {
    let go: (() => void) | null = null
    render(
      tree('/aid/households/1000005?from=all', (next) => {
        go = next
      })
    )
    await userEvent.keyboard(']')
    expect(screen.getByTestId('where')).toHaveTextContent('/aid/households/1000005?from=all')
    expect(go).not.toBeNull()
    act(() => go!())
    expect(screen.getByTestId('where')).toHaveTextContent('/aid/households/1000007')
  })

  it('does not navigate when beforeLeave never calls go, from a click either', async () => {
    const before = vi.fn()
    render(tree('/aid/households/1000005?from=all', before))
    await userEvent.click(screen.getByRole('link', { name: /The Sam Family.* ›/ }))
    await userEvent.click(screen.getByRole('link', { name: '← Back to All' }))
    expect(before).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId('where')).toHaveTextContent('/aid/households/1000005?from=all')
  })

  it('a click goes once go() runs, to the link href', async () => {
    render(tree('/aid/households/1000005?from=all', (go) => go()))
    await userEvent.click(screen.getByRole('link', { name: '← Back to All' }))
    // T4's one URL scheme: All has no `view`.
    expect(screen.getByTestId('where')).toHaveTextContent(/^\/aid\/requests\?row=/)
  })

  it('leaves a modified click to the browser', () => {
    const before = vi.fn()
    render(tree('/aid/households/1000005?from=all', before))
    const back = screen.getByRole('link', { name: '← Back to All' })
    // fireEvent returns false when the default was prevented: true means the browser still gets it.
    expect(fireEvent.click(back, { ctrlKey: true })).toBe(true)
    expect(fireEvent.click(back, { metaKey: true })).toBe(true)
    expect(before).not.toHaveBeenCalled()
  })

  it('without beforeLeave, ] and clicks navigate as before', async () => {
    render(tree('/aid/households/1000005?from=all'))
    await userEvent.click(screen.getByRole('link', { name: /The Sam Family.* ›/ }))
    expect(screen.getByTestId('where')).toHaveTextContent('/aid/households/1000007')
  })
})
