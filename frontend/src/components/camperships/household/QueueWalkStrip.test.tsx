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
/** A read that failed before it ever landed. */
const failedRead = { data: undefined, isError: true, errorUpdateCount: 1, error: new Error('503') }
let gridFailed = false
const refetched: string[] = []
const prefetched: Array<number | null> = []
vi.mock('../../../hooks/camperships/useAidGrid', () => ({
  useAidGrid: () => ({
    ...(gridFailed ? failedRead : { data: { year: 2027, rules_version: 1, rows } }),
    refetch: () => refetched.push('grid'),
  }),
}))
// The two other id filters a grid link can carry: a Reports count's requests, a History operation's.
let reportIds: readonly string[] | undefined
vi.mock('../../../hooks/camperships/useAidReportRequests', () => ({
  useAidReportRequests: (address: unknown) => ({
    data: address === null || !reportIds ? undefined : { request_ids: reportIds },
  }),
}))
let opRows: readonly string[] | undefined
vi.mock('../../../hooks/camperships/useAidHistory', () => ({
  useAidHistoryOperation: (_id: string, { enabled }: { enabled?: boolean } = {}) => ({
    data:
      enabled === true && opRows ? { rows: opRows.map((id) => ({ request_id: id })) } : undefined,
  }),
}))
// Today's read, whose lines carry the order Start Queue Walk steps through.
let todayData: ApiAidToday | undefined
let todayFailed = false
/** Today being read again after it failed: React Query calls that pending, with no error. */
let todayRetrying = false
const todayAsked: Array<boolean | undefined> = []
vi.mock('../../../hooks/camperships/useAidToday', () => ({
  useAidToday: ({ enabled }: { enabled?: boolean } = {}) => {
    todayAsked.push(enabled)
    if (enabled === false) return { data: undefined }
    return {
      ...(todayFailed ? failedRead : { data: todayData }),
      ...(todayRetrying ? { isError: false, error: null } : {}),
      refetch: () => refetched.push('today'),
    }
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
      <button type="button" onClick={() => void navigate(-1)}>
        the browser&apos;s Back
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
  todayFailed = false
  todayRetrying = false
  gridFailed = false
  refetched.length = 0
  reportIds = undefined
  opRows = undefined
  // The walk remembers its families for the tab: each test is a tab of its own.
  window.sessionStorage.clear()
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
    expect(screen.getByText('this is the last one')).toBeInTheDocument()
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
    expect(screen.getByText('this is the last one')).toBeInTheDocument()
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

  it('prints no start words beside "not in X now" once the view is empty', () => {
    rows = GRID_ROWS.filter((row) => row.household_cm_id === 1000005)
    const { rerender } = render(tree('/aid/households/1000005?from=all'))
    expect(screen.getByText(/1 of 1 families/)).toBeInTheDocument()
    rows = []
    rerender(tree('/aid/households/1000005?from=all'))
    expect(screen.getByText('not in All now')).toBeInTheDocument()
    expect(screen.queryByText('start of the list')).toBeNull()
    expect(screen.queryByText('this is the last one')).toBeNull()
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

describe('the walk stays on the short list it came from (release check, walk-forgets-list)', () => {
  // The grid lists Johnson (1), Garcia (3), Chen (5), Sam (7). The lists below leave Garcia out.
  const requestOf = (id: number) =>
    GRID_ROWS.find((row) => row.household_cm_id === id)?.request_id ?? ''
  const LISTED = [1000001, 1000005, 1000007].map(requestOf)
  const listedToday = (ids: readonly string[]): ApiAidToday => ({
    ...REGISTRAR_TODAY,
    casework: [line('ohc_both', ids.length, { request_ids: [...ids] })],
  })
  beforeEach(() => {
    todayData = listedToday(LISTED)
  })

  it("steps only through a Today line's families, and Back opens that list", async () => {
    render(tree('/aid/households/1000001?from=all&today=ohc_both'))
    expect(screen.getByText(/1 of 3 families/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '← Back to Grant + match' })).toHaveAttribute(
      'href',
      `/aid/requests?today=ohc_both&row=${requestOf(1000001)}&year=2027`
    )
    await userEvent.keyboard(']')
    expect(screen.getByTestId('where')).toHaveTextContent(
      '/aid/households/1000005?from=all&today=ohc_both&year=2027'
    )
    expect(screen.getByText(/2 of 3 families/)).toBeInTheDocument()
  })

  it('steps only through the requests behind a Reports count', async () => {
    reportIds = LISTED
    const report = encodeURIComponent('statistics?part=tier&tier=1')
    render(tree(`/aid/households/1000001?from=all&report=${report}`))
    expect(screen.getByRole('link', { name: '← Back to the Statistics list' })).toBeInTheDocument()
    await userEvent.keyboard(']')
    expect(screen.getByText(/2 of 3 families/)).toBeInTheDocument()
    expect(
      new URLSearchParams(screen.getByTestId('where').textContent?.split('?')[1]).get('report')
    ).toBe('statistics?part=tier&tier=1')
  })

  it("steps only through one History operation's requests", () => {
    opRows = LISTED
    render(tree('/aid/households/1000005?from=all&op=abcdefghij12345'))
    expect(screen.getByRole('link', { name: '← Back to the History list' })).toBeInTheDocument()
    expect(screen.getByText(/2 of 3 families/)).toBeInTheDocument()
  })

  it('keeps the name of the queue when a stage is picked too', () => {
    todayData = listedToday(LISTED)
    render(tree('/aid/households/1000001?from=needs-offer&today=ohc_both'))
    expect(screen.getByRole('link', { name: '← Back to Needs an offer' })).toBeInTheDocument()
  })

  it('does not say a family left the queue when it only left the short list', () => {
    todayData = listedToday([requestOf(1000005)])
    render(tree('/aid/households/1000001?from=needs-offer&today=ohc_both'))
    expect(screen.getByText('not in this list now')).toBeInTheDocument()
    expect(screen.queryByText('not in Needs an offer now')).toBeNull()
  })

  it('claims no place while the list is still being read', () => {
    todayData = undefined
    render(tree('/aid/households/1000001?from=all&today=ohc_both'))
    expect(screen.queryByText(/families/)).toBeNull()
    expect(screen.queryByText(/ now$/)).toBeNull()
  })

  it('says so when the list cannot be read, rather than step off it', async () => {
    todayFailed = true
    render(tree('/aid/households/1000001?from=all&today=ohc_both'))
    expect(screen.getByText(/This list couldn't be read, so there is no Next/)).toBeInTheDocument()
    await userEvent.keyboard(']')
    expect(screen.getByTestId('where')).toHaveTextContent('/aid/households/1000001?')
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(refetched).toEqual(['today'])
  })
})

describe('Next never vanishes without a word (release check, walk-neighbours-vanish)', () => {
  it("follows the list's own order when Today's order cannot be read, and says so", async () => {
    todayFailed = true
    render(tree('/aid/households/1000001?from=all&walk=oldest'))
    expect(screen.getByText(/1 of 4 families/)).toBeInTheDocument()
    expect(
      screen.getByText(/The oldest-first order couldn't be read, so this is the list's own order/)
    ).toBeInTheDocument()
    await userEvent.keyboard(']')
    expect(screen.getByTestId('where')).toHaveTextContent('/aid/households/1000003?')
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(refetched).toEqual(['today'])
  })

  it("keeps Today's order over a reload that cannot read Today, for every family of the walk", async () => {
    const order = (...ids: number[]): ApiAidToday => ({
      ...REGISTRAR_TODAY,
      casework: [line('needs_offer', ids.length, { walk_order: ids })],
    })
    rows = [1000011, 1000012, 1000013].map((id) =>
      gridRow({ request_id: `req${String(id)}`, household_cm_id: id })
    )
    todayData = order(1000013, 1000011, 1000012)
    const start = '/aid/households/1000013?from=needs-offer&walk=oldest'
    const { unmount } = render(tree(start))
    unmount()
    todayFailed = true
    render(tree(start))
    expect(screen.getByText(/1 of 3 families/)).toBeInTheDocument()
    expect(
      screen.getByText(/The last refresh failed, so this may be out of date/)
    ).toBeInTheDocument()
    await userEvent.keyboard(']')
    expect(screen.getByTestId('where')).toHaveTextContent('/aid/households/1000011?')
    expect(screen.getByText(/2 of 3 families/)).toBeInTheDocument()
  })

  it('offers a family that joined the list since Today was last read, after the ones it knows', async () => {
    const start = '/aid/households/1000013?from=needs-offer&walk=oldest'
    const inQueue = (...ids: number[]) =>
      ids.map((id) => gridRow({ request_id: `req${String(id)}`, household_cm_id: id }))
    rows = inQueue(1000011, 1000013)
    todayData = {
      ...REGISTRAR_TODAY,
      casework: [line('needs_offer', 2, { walk_order: [1000013, 1000011] })],
    }
    const { unmount } = render(tree(start))
    unmount()
    rows = inQueue(1000011, 1000012, 1000013)
    todayFailed = true
    render(tree(start))
    expect(screen.getByText(/1 of 3 families/)).toBeInTheDocument()
    await userEvent.keyboard(']')
    expect(screen.queryByText('this is the last one')).toBeNull()
    await userEvent.keyboard(']')
    expect(screen.getByTestId('where')).toHaveTextContent('/aid/households/1000012?')
    expect(screen.getByText('this is the last one')).toBeInTheDocument()
  })

  it('keeps Next while Today is read again after it failed', () => {
    todayFailed = true
    todayRetrying = true
    render(tree('/aid/households/1000001?from=all&walk=oldest'))
    expect(screen.getByText(/1 of 4 families/)).toBeInTheDocument()
  })

  it("does not call a family the last one in an order that is not the walk's", () => {
    todayFailed = true
    render(tree('/aid/households/1000007?from=all&walk=oldest'))
    expect(screen.getByText('end of the list')).toBeInTheDocument()
    expect(screen.queryByText('this is the last one')).toBeNull()
  })

  it('says so when the requests themselves cannot be read', async () => {
    gridFailed = true
    render(tree('/aid/households/1000001?from=all'))
    expect(screen.getByText(/This list couldn't be read, so there is no Next/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(refetched).toEqual(['grid'])
  })

  it('goes on from a family that has left the list, after the page was closed and opened again', () => {
    const { rerender, unmount } = render(tree('/aid/households/1000005?from=all'))
    rows = without(1000005)
    rerender(tree('/aid/households/1000005?from=all'))
    unmount()
    render(tree('/aid/households/1000005?from=all'))
    expect(screen.getByText('not in All now')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /‹ The Garcia Family/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /The Sam Family.* ›/ })).toBeInTheDocument()
  })

  it('goes on from a family dealt with earlier, come back to with the browser', async () => {
    const { rerender } = render(tree('/aid/households/1000003?from=all'))
    await userEvent.keyboard(']')
    rows = GRID_ROWS.filter((row) => ![1000003, 1000005].includes(row.household_cm_id))
    rerender(tree('/aid/households/1000003?from=all'))
    await userEvent.click(screen.getByRole('button', { name: "the browser's Back" }))
    expect(screen.getByTestId('where')).toHaveTextContent('/aid/households/1000003?')
    // Both are done: Garcia's place is still between Johnson and the family now after it.
    expect(screen.getByRole('link', { name: /‹ The Johnson Family/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /The Sam Family.* ›/ })).toBeInTheDocument()
  })

  it("does not take another list's place for this one", () => {
    const { unmount } = render(tree('/aid/households/1000005?from=all'))
    unmount()
    rows = without(1000005)
    render(tree('/aid/households/1000005?from=all&program=summer'))
    expect(screen.queryByRole('link', { name: /‹|›$/ })).toBeNull()
  })
})

describe('the end of the walk says so', () => {
  it('on the last family, and after it is dealt with', () => {
    const { rerender } = render(tree('/aid/households/1000007?from=all'))
    expect(screen.getByText('this is the last one')).toBeInTheDocument()
    rows = without(1000007)
    rerender(tree('/aid/households/1000007?from=all'))
    expect(screen.getByText('that was the last one')).toBeInTheDocument()
  })

  it('when the whole list is done', () => {
    rows = GRID_ROWS.filter((row) => row.household_cm_id === 1000005)
    const { rerender } = render(tree('/aid/households/1000005?from=all'))
    rows = []
    rerender(tree('/aid/households/1000005?from=all'))
    expect(screen.getByText('not in All now')).toBeInTheDocument()
    expect(screen.getByText('that was the last one')).toBeInTheDocument()
    expect(screen.queryByText('start of the list')).toBeNull()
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
