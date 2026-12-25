/**
 * Requests › Form intake (PR 3; spec 71 §2.4; the form-intake mock, walkthrough steps 7–14): its band, the three
 * filters held in the URL with their counts, the cells, the row actions (Add a Request…, Mark Reviewed) for casework,
 * a row kept in view after its action, Find a Camper Not Listed…, the grants line and the notes. The network is
 * stubbed at fetch; `useApiWithAuth` is real.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

import {
  AVA,
  EMMA,
  RILEY,
  ROWS_2027,
  SESSIONS,
  formsRead,
  intakeRow,
  S1,
  became,
  TLI,
  TWR,
} from '../../components/camperships/intake/intakeFixtures'
import {
  ADULT_SESSIONS,
  ANA,
  CASEY,
  DANA,
  DANA_LINK,
  FC4,
  FC4A,
  JORDAN_2,
  JORDAN_REPLACED,
  LAST_READ,
  LIN,
  REFUSED,
  response,
  WW,
} from '../../components/camperships/intake/adultFormFixtures'
import type { FormIntakeRowOut } from '../../components/camperships/intake/intakeTypes'
import { KIT_ROW_BTN_MAIN, KIT_ROW_BTN_QUIET } from '../../kit/tokens'
import { aidPicked, chooseAid } from '../../test/aidPicker'
import AidFormIntakePage from './AidFormIntakePage'

// The season's sessions (useAidSessionRecords).
let campSessions: () => Promise<unknown[]> = () => Promise.resolve([])
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    authStore: { token: 'test-jwt', clear: vi.fn() },
    collection: () => ({ getFullList: () => campSessions() }),
  },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ isLoading: false, user: { id: 'u1' } }),
}))
let granted: string[] = []
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: (p: string) => granted.includes(p) }),
}))
const saved: string[] = []
vi.mock('../../utils/csvExport', async (original) => ({
  ...(await original<typeof import('../../utils/csvExport')>()),
  downloadCsv: (content: string) => {
    saved.push(content)
  },
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2027 }))
vi.mock('../../hooks/camperships/useAidProgramNames', () => ({
  useAidProgramNames: () => ({ summer: 'At Camp', twr: 'Teen Programs', tbm: 'TBM' }),
  useAidProgramPool: () => () => null,
}))

const NOTES = {
  surface: 'requests-form-intake',
  notes: [
    {
      n: 1,
      key: 'intake_form_asked',
      term: 'Form asked',
      text: "Form asked: the aid form's program answers.",
    },
    {
      n: 2,
      key: 'intake_became',
      term: 'Became',
      text: 'Became: each request the dashboard made.',
    },
    {
      n: 3,
      key: 'intake_campminder_aid',
      term: 'CampMinder aid',
      text: 'CampMinder aid: camp aid CampMinder posted.',
    },
    {
      n: 4,
      key: 'intake_needs_a_look',
      term: 'Needs a look',
      text: 'Needs a look: what needs staff.',
    },
  ],
}

let forms = formsRead()
let unlisted: { year: number; rows: FormIntakeRowOut[]; sessions: typeof SESSIONS } = {
  year: 2027,
  rows: [],
  sessions: SESSIONS,
}
let fetchSpy: MockInstance<typeof fetch>
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

beforeEach(() => {
  granted = ['financial_aid.view', 'financial_aid.casework']
  forms = formsRead()
  campSessions = () => Promise.resolve([])
  unlisted = { year: 2027, rows: [], sessions: SESSIONS }
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((url, init) => {
    const path = String(url)
    if (init?.method === 'POST' && path.endsWith('/form-responses/pull'))
      return Promise.resolve(json({ status: 'started' }, 202))
    if (init?.method === 'POST' && path.includes('/form-responses/'))
      return Promise.resolve(json({ id: 'x', response_id: 'x', match_status: 'staff' }))
    if (init?.method === 'POST' && path.includes('/form-changes/'))
      return Promise.resolve(json({ request_id: 'x', reviewed_by: 'me', reviewed_at: '' }))
    if (path.includes('/gaps/review'))
      return Promise.resolve(
        json({ year: 2027, household_cm_id: 0, person_cm_id: 0, session_cm_ids: [], written: 1 })
      )
    if (init?.method === 'POST') return Promise.resolve(json({ addition: {}, request: {} }, 201))
    if (path.includes('/candidates')) return Promise.resolve(json(DANA_LINK))
    if (path.includes('/intake/2027/forms')) return Promise.resolve(json(forms))
    if (path.includes('/intake/2027/unlisted')) return Promise.resolve(json(unlisted))
    if (path.includes('/definitions')) return Promise.resolve(json(NOTES))
    return Promise.resolve(json({ detail: 'not here' }, 404))
  })
})
afterEach(() => fetchSpy.mockRestore())

function Where() {
  const { pathname, search } = useLocation()
  return <div data-testid="where">{pathname + search}</div>
}

function renderAt(path = '/aid/requests/intake?year=2027') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/aid/requests/intake" element={<AidFormIntakePage />} />
        </Routes>
        <Where />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

const rowOf = (name: string) => screen.getByText(name).closest('tr') as HTMLElement
const names = () =>
  [...document.querySelectorAll('tbody tr[data-row-key]')].map((tr) =>
    tr.getAttribute('data-row-key')
  )
const posts = () => fetchSpy.mock.calls.filter(([, init]) => init?.method === 'POST')
const formsReads = () =>
  fetchSpy.mock.calls.filter(([url]) => String(url).includes('/forms')).length

describe('Requests › Form intake', () => {
  it('draws its own band, under Requests, with a way back', async () => {
    renderAt()
    expect(screen.getByRole('heading', { name: /Form intake/ })).toBeInTheDocument()
    expect(screen.getByText(/Requests · Season 2027/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '‹ Requests' })).toHaveAttribute(
      'href',
      '/aid/requests?year=2027'
    )
    await screen.findByText('Emma Johnson')
  })

  it('opens on Needs a look, each filter counting its rows', async () => {
    renderAt()
    await screen.findByText('Emma Johnson')
    expect(names()).toEqual([EMMA.key, ROWS_2027[1]!.key, RILEY.key, AVA.key, ROWS_2027[4]!.key])
    const filters = screen.getByRole('group', { name: 'Show' })
    expect(within(filters).getByRole('button', { name: 'Needs a look 5' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(
      within(filters).getByRole('button', { name: 'Registration ask only 2' })
    ).toBeInTheDocument()
    expect(within(filters).getByRole('button', { name: 'All forms 8' })).toBeInTheDocument()
    expect(screen.getByText('5 rows · 5 families')).toBeInTheDocument()
  })

  it('holds the filter in the URL', async () => {
    renderAt()
    await screen.findByText('Emma Johnson')
    await userEvent.click(screen.getByRole('button', { name: 'Registration ask only 2' }))
    expect(screen.getByTestId('where')).toHaveTextContent('/aid/requests/intake?year=2027&show=reg')
    expect(names()).toEqual([RILEY.key, ROWS_2027[5]!.key])
  })

  it("arrives from Season's line filtered to the families it counts, as a removable chip", async () => {
    renderAt('/aid/requests/intake?year=2027&show=all&cmaid=1')
    await screen.findByText('Riley Sam')
    expect(names()).toEqual([RILEY.key])
    expect(screen.getByRole('button', { name: 'All forms 1' })).toBeInTheDocument()
    await userEvent.click(
      screen.getByRole('button', { name: 'Clear CampMinder aid on no request' })
    )
    expect(screen.getByTestId('where')).not.toHaveTextContent('cmaid')
    expect(names()).toHaveLength(8)
  })

  // B3 (owner 2026-12-08): On the aid form, Sessions (one line per session: its CampMinder mark, then request or no
  // request) and What to do (one plain sentence), in place of Form asked, Enrolled and Became.
  it('draws the cells: a household chip, what the form asks, each session, what to do, amber CampMinder aid', async () => {
    renderAt()
    const emma = await screen.findByText('Emma Johnson')
    expect(
      within(rowOf('Emma Johnson')).getByRole('link', { name: /Mia & Noah Johnson/ })
    ).toHaveAttribute('href', '/aid/households/1000001?year=2027')
    expect(emma.closest('a')).toHaveAttribute('href', '/aid/households/1000001?year=2027')
    expect(within(rowOf('Theodore Sam-Lindqvist')).getByText('no household')).toBeInTheDocument()
    const emmaRow = rowOf('Emma Johnson')
    expect(within(emmaRow).getByText('Teen Leadership Institute · $4,000')).toBeInTheDocument()
    expect(within(emmaRow).queryByText(/At Camp:/)).toBeNull()
    const tli = within(emmaRow).getByText('TLI').closest('[data-session-line]') as HTMLElement
    expect(within(tli).getByText('✓')).toBeInTheDocument()
    expect(within(tli).getByText('request')).toBeInTheDocument()
    // A chip's amount keeps its gap from the word: a leading plain space collapses at the start of a flex item
    // ("request$600" in the preview), so it is a no-break space.
    const amounts = within(rowOf('Ava Chen-Okafor'))
      .getAllByText(/^\s*\$[\d,]+$/)
      .filter((e) => e.closest('[data-session-line]') !== null)
    expect(amounts.length).toBeGreaterThan(0)
    for (const a of amounts) expect(a.textContent.startsWith('\u00A0')).toBe(true)
    const twr = within(emmaRow).getByText('TWR').closest('[data-session-line]') as HTMLElement
    expect(within(twr).getByText('no request')).toBeInTheDocument()
    expect(within(emmaRow).queryByText('Active')).toBeNull()
    expect(
      within(emmaRow).getByText(
        "Emma is in TWR, but the aid form doesn't list it. The family entered $290 at registration. Add a request if the family wants aid for it."
      )
    ).toBeInTheDocument()
    expect(within(rowOf('Olivia Chen')).getAllByText('unclear')).toHaveLength(2)
    expect(
      within(rowOf('Ava Chen-Okafor')).getByText(/New BM2 request|New .* request from the \$1,200/)
    ).toBeInTheDocument()
    expect(within(rowOf('Ava Chen-Okafor')).queryByText('from registration · review')).toBeNull()
    // B3: What to do names the amount too (bold); the CampMinder aid cell's is the amber one.
    const aid = within(rowOf('Riley Sam'))
      .getAllByText('$2,258')
      .find((e) => e.tagName !== 'B')
    expect(aid?.className).toMatch(/amber/)
  })

  it('names a kind of program the camper has no form of their own for in the program words (owner 12-09)', async () => {
    // Per-camper filing: the row says which kind no form of the camper's own covers, in the screen's words, not the
    // rules' key ("At Camp", never "Summer").
    forms = formsRead([
      ...ROWS_2027.filter((r) => r.key !== EMMA.key),
      { ...EMMA, not_on_form_programs: ['summer'] },
    ])
    renderAt()
    await screen.findByText('Emma Johnson')
    expect(within(rowOf('Emma Johnson')).getByText('Not on the form: At Camp')).toBeInTheDocument()
  })

  it('offers Add a Request… on a gap row and Mark Reviewed on a rule-made one, for casework only', async () => {
    renderAt()
    await screen.findByText('Emma Johnson')
    expect(
      within(rowOf('Emma Johnson')).getByRole('button', { name: 'Add a Request…' })
    ).toBeInTheDocument()
    expect(
      within(rowOf('Riley Sam')).getByRole('button', { name: 'Add a Request…' })
    ).toBeInTheDocument()
    expect(
      within(rowOf('Ava Chen-Okafor')).getByRole('button', { name: 'Mark Reviewed' })
    ).toBeInTheDocument()
    // No household: nowhere to put a request.
    expect(within(rowOf('Theodore Sam-Lindqvist')).queryByRole('button')).toBeNull()
    expect(screen.getByRole('button', { name: 'Find a Camper Not Listed…' })).toBeInTheDocument()
  })

  it('hides every action from a view-only person', async () => {
    granted = ['financial_aid.view']
    renderAt()
    await screen.findByText('Emma Johnson')
    expect(screen.queryByRole('button', { name: 'Add a Request…' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Mark Reviewed' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Find a Camper Not Listed…' })).toBeNull()
  })

  it('opens the editor in the row, saves, refreshes, and keeps the row in view, opened, out of the count', async () => {
    renderAt()
    await screen.findByText('Emma Johnson')
    await userEvent.click(
      within(rowOf('Emma Johnson')).getByRole('button', { name: 'Add a Request…' })
    )
    expect(screen.getByText('Add a Request · Emma Johnson')).toBeInTheDocument()
    expect(screen.getByLabelText('Ask')).toHaveValue('290')
    // After the save the read says Emma no longer needs a look: her TWR request is added.
    forms = formsRead(
      ROWS_2027.map((r) =>
        r.key === EMMA.key
          ? {
              ...r,
              needs_look: false,
              look_reasons: [],
              gap_sessions: [],
              why_not: null,
              became: [
                ...(r.became ?? []),
                became({
                  request_id: 'reqemmatwr00001',
                  program_key: 'twr',
                  session_cm_id: TWR,
                  origin: 'added',
                  ask: 290,
                  addition_id: 'addemmatwr0001',
                  added_by: 'Pat Garcia',
                  added_at: '2027-03-03',
                  added_reason: 'Asked at TWR registration',
                }),
              ],
            }
          : r
      )
    )
    const before = formsReads()
    await userEvent.type(screen.getByLabelText('Reason'), 'Asked at TWR registration')
    await userEvent.click(screen.getByRole('button', { name: 'Add Request' }))
    expect(
      await screen.findByText('✓ Added a TWR request for Emma Johnson · ask $290')
    ).toBeInTheDocument()
    expect(posts()[0]![0]).toBe('/api/financial-aid/requests/2027/additions')
    await waitFor(() => expect(formsReads()).toBeGreaterThan(before))
    // Kept in view (design rule 22): still drawn, TWR now has its request (B3), and not counted.
    await waitFor(() =>
      expect(
        within(
          within(rowOf('Emma Johnson'))
            .getByText('TWR')
            .closest('[data-session-line]') as HTMLElement
        ).getByText('request')
      ).toBeInTheDocument()
    )
    expect(rowOf('Emma Johnson')).toHaveAttribute('data-kept', 'true')
    expect(screen.getByText('4 rows · 4 families')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Needs a look 4' })).toBeInTheDocument()
  })

  it('marks a rule-made request reviewed, and keeps the row in view', async () => {
    renderAt()
    await screen.findByText('Ava Chen-Okafor')
    forms = formsRead(
      ROWS_2027.map((r) =>
        r.key === AVA.key
          ? {
              ...r,
              needs_look: false,
              became: (r.became ?? []).map((b) =>
                b.origin === 'registration_ask'
                  ? { ...b, reviewed: true, reviewed_by: 'Pat Garcia' }
                  : b
              ),
            }
          : r
      )
    )
    await userEvent.click(
      within(rowOf('Ava Chen-Okafor')).getByRole('button', { name: 'Mark Reviewed' })
    )
    await waitFor(() =>
      expect(posts()[0]![0]).toBe(
        '/api/financial-aid/requests/2027/additions/addava00000001/review'
      )
    )
    expect(
      await screen.findByText(
        "✓ Marked reviewed: Ava Chen-Okafor's request from the amount entered at registration"
      )
    ).toBeInTheDocument()
    // B3: reviewed, the row has nothing left to do, and its request line keeps the amount it was made from.
    await waitFor(() =>
      expect(within(rowOf('Ava Chen-Okafor')).queryByText(/Check it\./)).toBeNull()
    )
    expect(
      within(rowOf('Ava Chen-Okafor')).getByText('$1,200', { exact: false })
    ).toBeInTheDocument()
    expect(rowOf('Ava Chen-Okafor')).toHaveAttribute('data-kept', 'true')
  })

  it('says so when Needs a look is empty, and keeps the toolbar', async () => {
    forms = formsRead(ROWS_2027.map((r) => ({ ...r, needs_look: false })))
    renderAt()
    expect(await screen.findByText(/Nothing needs a look\./)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'All forms 8' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Download CSV/ })).toBeInTheDocument()
  })

  // Owner 2026-12-23: "we need the scrolling window to be taller". It was 420px on every screen; now it is the Requests
  // grid's own box (design-language §23), as tall as the screen leaves room for.
  describe('the scrolling window', () => {
    const inner = window.innerHeight
    const LIST_TOP = 264
    const setInner = (px: number) =>
      Object.defineProperty(window, 'innerHeight', { value: px, configurable: true })
    const listBox = () => screen.getByRole('table').parentElement as HTMLElement
    beforeEach(() => {
      const real = HTMLElement.prototype.getBoundingClientRect
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: HTMLElement
      ) {
        return this.querySelector(':scope > table') === null
          ? real.call(this)
          : new DOMRect(0, LIST_TOP, 1216, 0)
      })
    })
    afterEach(() => {
      vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockRestore()
      setInner(inner)
    })
    const many = () =>
      Array.from({ length: 30 }, (_, i) =>
        intakeRow({
          key: `${String(1000200 + i)}:${String(1000300 + i)}`,
          household_cm_id: 1000200 + i,
          person_cm_id: 1000300 + i,
          camper_name: `Camper ${String(i)} Garcia`,
          enrolled_session_cm_ids: [S1],
          needs_look: true,
        })
      )

    it.each([
      [1200, '896px'],
      [900, '596px'],
      [800, '496px'],
      // A short screen keeps the 420px it always had, and the page scrolls.
      [700, '420px'],
    ])('on a screen %ipx tall, a long list gets %s', async (screenHeight, height) => {
      setInner(screenHeight)
      forms = formsRead([...ROWS_2027, ...many()])
      renderAt()
      await screen.findByText('Camper 0 Garcia')
      expect(listBox().style.maxHeight).toBe(height)
      expect(listBox()).not.toHaveClass('max-h-[420px]')
    })

    // A short list has no window of its own, as before: an opened row makes the page longer. A window would cut it off,
    // and its scrollbar would appear as the row opens and push the columns over.
    it('a list of 14 rows or fewer keeps no window', async () => {
      setInner(900)
      renderAt()
      await screen.findByText('Emma Johnson')
      expect(names()).toHaveLength(5)
      expect(listBox().style.maxHeight).toBe('')
      expect(listBox()).toHaveClass('overflow-x-auto')
    })
  })

  it('links the outside grants that wait for a camper to Money › To place, and drops the line at zero', async () => {
    const view = renderAt()
    await screen.findByText('Emma Johnson')
    expect(screen.getByText(/2 outside grants wait for a camper/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Money › To place' })).toHaveAttribute(
      'href',
      '/aid/money/to-place?year=2027'
    )
    view.unmount()
    forms = { ...formsRead(), grants_waiting_for_camper: 0 }
    renderAt()
    await screen.findByText('Emma Johnson')
    expect(screen.queryByText(/outside grants? waits? for a camper/)).toBeNull()
  })

  it('draws the four notes, and marks On the aid form, Sessions and CampMinder aid with theirs', async () => {
    renderAt()
    await screen.findByText(/what needs staff\./)
    expect(screen.getByRole('columnheader', { name: /What to do/ })).toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: /Enrolled/ })).toBeNull()
    const header = screen.getByRole('columnheader', { name: /Sessions/ })
    expect(header.querySelector('sup')).toHaveTextContent('2')
  })

  it('finds a camper not listed and adds a request for them; one with no household cannot be added', async () => {
    unlisted = {
      year: 2027,
      sessions: SESSIONS,
      rows: [
        intakeRow({
          key: '1000003:1000032',
          household_cm_id: 1000003,
          household_label: 'Wei & Lin Chen',
          person_cm_id: 1000032,
          camper_name: 'Sofia Chen',
          enrolled_session_cm_ids: [S1],
          why_not: 'enrolled_no_request',
          gap_sessions: [{ session_cm_id: S1, program_key: 'summer', campminder_amount: null }],
          can_add: true,
        }),
        intakeRow({
          key: '0:1000071',
          household_cm_id: 0,
          household_label: '',
          person_cm_id: 1000071,
          camper_name: 'Jonah Sam',
          enrolled_session_cm_ids: [S1],
          why_not: 'no_household',
          can_add: false,
        }),
      ],
    }
    renderAt()
    await screen.findByText('Emma Johnson')
    await userEvent.click(screen.getByRole('button', { name: 'Find a Camper Not Listed…' }))
    const panel = screen.getByTestId('find-unlisted')
    await userEvent.type(within(panel).getByRole('searchbox', { name: "A camper's name" }), 'Chen')
    await within(panel).findByText('Sofia Chen')
    expect(within(panel).getByText('fix the household in CampMinder first')).toBeInTheDocument()
    await userEvent.click(within(panel).getByRole('button', { name: 'Add a Request…' }))
    expect(within(panel).getByText('Add a Request · Sofia Chen')).toBeInTheDocument()
    await userEvent.type(within(panel).getByLabelText('Ask'), '1500')
    await userEvent.type(within(panel).getByLabelText('Reason'), 'On no form; family called')
    await userEvent.click(within(panel).getByRole('button', { name: 'Add Request' }))
    expect(
      await screen.findByText('✓ Added a S1 request for Sofia Chen · ask $1,500')
    ).toBeInTheDocument()
    expect(screen.queryByTestId('find-unlisted')).toBeNull()
  })

  // Ruling 98: the session reads as on Requests, though the cabin it shares "AG 2" with is on no row here.
  describe("a session that shares its tiny name with one only the season's list holds", () => {
    const FIFTHS = {
      session_cm_id: 9300201,
      name: 'All-Gender Cabin-Session 2 (5th & 6th grades)',
      session_type: 'ag',
      program_key: 'summer',
    }
    const SEASON = [
      { cm_id: 9300201, name: FIFTHS.name, session_type: 'ag' },
      {
        cm_id: 9300202,
        name: 'All-Gender Cabin-Session 2 (7th & 8th grades)',
        session_type: 'ag',
      },
    ]
    const olivia = intakeRow({
      key: '1000061:1000611',
      household_cm_id: 1000061,
      household_label: 'Grace Chen',
      person_cm_id: 1000611,
      camper_name: 'Olivia Chen',
      enrolled_session_cm_ids: [FIFTHS.session_cm_id],
      needs_look: true,
      look_reasons: ['enrolled_no_request'],
    })

    it('reads a step longer on its row once the season is read, and as before until then', async () => {
      let read: (rows: unknown[]) => void = () => undefined
      campSessions = () => new Promise((resolve) => (read = resolve))
      forms = { ...formsRead([olivia]), sessions: [FIFTHS] }
      renderAt()
      await screen.findByText('Olivia Chen')
      expect(within(rowOf('Olivia Chen')).getByText('AG 2')).toBeInTheDocument()
      read(SEASON)
      expect(await within(rowOf('Olivia Chen')).findByText('AG 2 (5-6)')).toBeInTheDocument()
    })

    it('reads a step longer in Find a Camper Not Listed…', async () => {
      campSessions = () => Promise.resolve(SEASON)
      unlisted = { year: 2027, rows: [olivia], sessions: [FIFTHS] }
      renderAt()
      await screen.findByText('Emma Johnson')
      await userEvent.click(screen.getByRole('button', { name: 'Find a Camper Not Listed…' }))
      const panel = screen.getByTestId('find-unlisted')
      await userEvent.type(within(panel).getByRole('searchbox', { name: "A camper's name" }), 'Oli')
      await within(panel).findByText('Olivia Chen')
      expect(within(panel).getByText(/AG 2 \(5-6\)/)).toBeInTheDocument()
    })
  })

  describe('the visual audit (2026-10-15)', () => {
    it("finds a camper by their own name, not only by their household's", async () => {
      renderAt('/aid/requests/intake?year=2027&show=all')
      await screen.findByText('Emma Johnson')
      await userEvent.type(screen.getByPlaceholderText('Find a camper…'), 'Olivia')
      await waitFor(() => expect(names()).toEqual([ROWS_2027[1]!.key]))
    })

    it('names the session Add a Request… adds in its title', async () => {
      renderAt()
      await screen.findByText('Emma Johnson')
      expect(
        within(rowOf('Emma Johnson')).getByRole('button', { name: 'Add a Request…' })
      ).toHaveAttribute('title', 'Add a request for Emma Johnson: Teen Winter Retreat')
    })

    it('says who added a request by name and on the day at camp, never an email or a UTC day', async () => {
      const added = intakeRow({
        key: '1000041:1000411',
        household_cm_id: 1000041,
        household_label: 'Pat & Sam Rivera',
        person_cm_id: 1000411,
        camper_name: 'Noah Rivera',
        enrolled_session_cm_ids: [S1],
        became: [
          became({
            request_id: 'reqnoahriv00001',
            origin: 'added',
            addition_id: 'addnoahriv00001',
            added_by: 'pat.garcia@example.com',
            // 02:00 UTC on Mar 4 is the evening of Mar 3 at camp.
            added_at: '2027-03-04 02:00:00.000Z',
            added_reason: 'Assessed by phone',
          }),
        ],
      })
      forms = formsRead([...ROWS_2027, added])
      renderAt('/aid/requests/intake?year=2027&show=all')
      await screen.findByText('Noah Rivera')
      // Open the row from a plain cell (the name is a link to the household).
      await userEvent.click(within(rowOf('Noah Rivera')).getAllByRole('cell')[2]!)
      // B3: no origin mark in Sessions; the line's title says who added it.
      expect(within(rowOf('Noah Rivera')).queryByText('added')).toBeNull()
      expect(
        within(rowOf('Noah Rivera')).getByText('S1').closest('[data-session-line]')
      ).toHaveAttribute(
        'title',
        expect.stringContaining('Added by Pat, Mar 3: “Assessed by phone”')
      )
      expect(await screen.findByText(/S1 \(added by Pat, Mar 3\)/)).toBeInTheDocument()
    })
  })
})

// CLOSED-SEASONS-DONE (owner ruling NG-01): a closed season's Form intake is history. The server sends no look
// reason, no Add a Request… and a waiting request as Closed (close_intake_row), and says `season_done`.
// B4 (owner 2026-12-08: "i agree with the eight recs, yes"): each row's main button is the fix, opened in place; each
// session chip opens the same fix for its session; Mark Reviewed is the small quiet button under it.
describe('B4: a button that does it, right here', () => {
  const S2_ = S1 + 1
  const S3_ = S1 + 2
  const EMMA_CHANGED = intakeRow({
    key: '1000021:1000211',
    household_cm_id: 1000021,
    household_label: 'Rosa Garcia',
    person_cm_id: 1000211,
    camper_name: 'Emma Garcia',
    enrolled_session_cm_ids: [TWR],
    became: [
      became({
        request_id: 'reqemmag000001',
        program_key: 'twr',
        session_cm_id: TWR,
        origin: 'registration_ask',
        ask: 290,
        addition_id: 'addemmag00001',
        reviewed: true,
        ask_changed: { amount: 600, changed_on: '2027-10-05', made_at: 290, reviewed: false },
      }),
    ],
    needs_look: true,
    look_reasons: ['registration_ask_changed'],
  })
  const LIAM_LEFT = intakeRow({
    key: '1000022:1000221',
    household_cm_id: 1000022,
    household_label: 'Kim Lee',
    person_cm_id: 1000221,
    camper_name: 'Liam Lee',
    enrolled_session_cm_ids: [],
    became: [
      became({ request_id: 'reqliams300001', session_cm_id: S3_, ask: 2000 }),
      became({ request_id: 'reqliamtwr0001', program_key: 'twr', session_cm_id: TWR, ask: 600 }),
    ],
    left_sessions: [
      { session_cm_id: S3_, status: 'not_registered', on: null, request_id: 'reqliams300001' },
      {
        session_cm_id: TWR,
        status: 'cancelled',
        on: '2027-11-02',
        request_id: 'reqliamtwr0001',
        campminder_cancelled: true,
      },
    ],
    needs_look: true,
    look_reasons: ['request_left_session', 'cancelled_no_reason'],
  })
  const RILEY_UNCLEAR = intakeRow({
    key: '1000023:1000231',
    household_cm_id: 1000023,
    household_label: 'Pat Sam',
    person_cm_id: 1000231,
    // The shared fixtures already hold a Riley Sam (household 1000004): a name of its own keeps the queries single.
    camper_name: 'Jordan Sam',
    enrolled_session_cm_ids: [S2_, S3_],
    became: [
      became({
        request_id: 'reqrileyuncl01',
        session_cm_id: 0,
        status: 'session_unclear',
        candidate_session_cm_ids: [S2_, S3_],
      }),
    ],
    needs_look: true,
    look_reasons: ['session_unclear'],
  })

  beforeEach(() => {
    forms = formsRead([...ROWS_2027, EMMA_CHANGED, LIAM_LEFT, RILEY_UNCLEAR])
  })

  const buttons = (name: string) =>
    within(rowOf(name))
      .getAllByRole('button')
      .map((b) => b.textContent)

  it('a new request from registration: Check Request…, then the quiet Mark Reviewed', async () => {
    renderAt()
    await screen.findByText('Ava Chen-Okafor')
    const row = rowOf('Ava Chen-Okafor')
    expect(within(row).getByRole('button', { name: 'Check Request…' })).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: 'Mark Reviewed' })).toBeInTheDocument()
    const all = buttons('Ava Chen-Okafor')
    expect(all.indexOf('Check Request…')).toBeLessThan(all.indexOf('Mark Reviewed'))
  })

  it('Check Request… opens the request under the row; Looks Right clears it and keeps the row in view', async () => {
    renderAt()
    await screen.findByText('Ava Chen-Okafor')
    await userEvent.click(
      within(rowOf('Ava Chen-Okafor')).getByRole('button', { name: 'Check Request…' })
    )
    expect(screen.getByText(/^Check Request · Ava Chen-Okafor · /)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Looks Right' }))
    await waitFor(() =>
      expect(posts()[0]![0]).toBe(
        '/api/financial-aid/requests/2027/additions/addava00000001/review'
      )
    )
    expect(await screen.findByText(/^✓ Looks right: Ava Chen-Okafor's /)).toBeInTheDocument()
    expect(rowOf('Ava Chen-Okafor')).toHaveAttribute('data-kept', 'true')
  })

  it("Update Amount… opens on the family's new amount; Save corrects it and clears the row in one write", async () => {
    renderAt()
    await screen.findByText('Emma Garcia')
    await userEvent.click(
      within(rowOf('Emma Garcia')).getByRole('button', { name: 'Update Amount…' })
    )
    expect(screen.getByText('Update Amount · Emma Garcia · TWR')).toBeInTheDocument()
    expect(screen.getByLabelText('Amount')).toHaveValue('600')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(posts()[0]![0]).toBe('/api/financial-aid/applications/2027/1000021/corrections')
    )
    expect(JSON.parse(posts()[0]![1]!.body as string)).toEqual({
      field: 'ask',
      new_value: '600',
      reason: '',
      request_id: 'reqemmag000001',
      review_addition_id: 'addemmag00001',
    })
    expect(
      await screen.findByText("✓ Updated: Emma Garcia's TWR request is now $600")
    ).toBeInTheDocument()
    expect(rowOf('Emma Garcia')).toHaveAttribute('data-kept', 'true')
  })

  // Owner 2026-12-23: a row open low in the list, then its session: the session opened under the edge of the window, or
  // (an editor that takes the focus) the browser centred the field and threw the list hundreds of pixels up.
  describe('what a button opens comes into view', () => {
    /** Each element scrolled into view, with what held the focus at that moment. */
    const scrolled: Array<{ part: string; block: unknown; focus: string | null }> = []
    beforeEach(() => {
      scrolled.length = 0
      vi.mocked(Element.prototype.scrollIntoView).mockImplementation(function (this: Element, how) {
        scrolled.push({
          part: this.hasAttribute('data-aid-detail')
            ? 'opened part'
            : this.hasAttribute('data-opened-editor')
              ? 'editor'
              : 'row',
          block: (how as ScrollIntoViewOptions).block,
          focus: document.activeElement?.getAttribute('aria-label') ?? null,
        })
      })
    })
    afterEach(() => void vi.mocked(Element.prototype.scrollIntoView).mockReset())

    it('in a row already open, moving the list no further than it must, before the field takes the focus', async () => {
      renderAt()
      await screen.findByText('Emma Garcia')
      await userEvent.click(within(rowOf('Emma Garcia')).getAllByRole('cell')[1]!)
      expect(rowOf('Emma Garcia')).toHaveAttribute('data-highlighted', 'true')
      scrolled.length = 0
      await userEvent.click(
        within(rowOf('Emma Garcia')).getByRole('button', { name: 'Update Amount…' })
      )
      expect(screen.getByLabelText('Amount')).toHaveFocus()
      expect(scrolled).toEqual([
        { part: 'opened part', block: 'nearest', focus: null },
        // Last, so a row too tall for the window still shows what was just opened.
        { part: 'editor', block: 'nearest', focus: null },
      ])
    })

    it('again when one fix replaces another in the same row', async () => {
      renderAt()
      await screen.findByText('Liam Lee')
      const row = rowOf('Liam Lee')
      await userEvent.click(within(row).getByRole('button', { name: 'Give a Reason…' }))
      scrolled.length = 0
      await userEvent.click(within(row).getByRole('button', { name: 'Cancel Request…' }))
      expect(screen.getByText('Cancelling the request')).toBeInTheDocument()
      expect(scrolled.map((s) => s.part)).toEqual(['opened part', 'editor'])
    })
  })

  it('a session chip with no request opens Add a Request… with that session picked', async () => {
    renderAt()
    await screen.findByText('Emma Johnson')
    const line = within(rowOf('Emma Johnson'))
      .getByText('TWR')
      .closest('[data-session-line]') as HTMLElement
    await userEvent.click(within(line).getByRole('button'))
    expect(screen.getByText('Add a Request · Emma Johnson')).toBeInTheDocument()
    // The Session picker (other rows' Settle Session… buttons also say "Session").
    expect(screen.getByRole('button', { name: /^Session:/ })).toHaveTextContent(
      'Teen Winter Retreat'
    )
  })

  it('two left sessions: Cancel Request… and Give a Reason…, each tagged; the sentence links the household', async () => {
    renderAt()
    await screen.findByText('Liam Lee')
    const row = rowOf('Liam Lee')
    expect(within(row).getByRole('button', { name: 'Cancel Request…' })).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: 'Give a Reason…' })).toBeInTheDocument()
    // CampMinder's cancellation has nothing to review: no Mark Reviewed.
    expect(within(row).queryByRole('button', { name: 'Mark Reviewed' })).toBeNull()
    expect(within(row).getByRole('link', { name: 'Open household ›' })).toHaveAttribute(
      'href',
      '/aid/households/1000022?year=2027'
    )
    await userEvent.click(within(row).getByRole('button', { name: 'Give a Reason…' }))
    expect(screen.getByText('Giving a reason')).toBeInTheDocument()
    await chooseAid('Cancel reason', 'schedule')
    await userEvent.click(screen.getByRole('button', { name: 'Save the Reason' }))
    await waitFor(() =>
      expect(posts()[0]![0]).toBe('/api/financial-aid/requests/reqliamtwr0001/cancellation')
    )
    expect(JSON.parse(posts()[0]![1]!.body as string)).toEqual({
      cancelled: true,
      reason: 'schedule',
      note: '',
    })
    expect(await screen.findByText("✓ Reason given: Liam Lee's TWR request")).toBeInTheDocument()
  })

  it('Cancel Request… cancels the request left on a session the camper is no longer registered for', async () => {
    renderAt()
    await screen.findByText('Liam Lee')
    await userEvent.click(
      within(rowOf('Liam Lee')).getByRole('button', { name: 'Cancel Request…' })
    )
    expect(screen.getByText('Cancelling the request')).toBeInTheDocument()
    await chooseAid('Cancel reason', 'schedule')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel the Request' }))
    await waitFor(() =>
      expect(posts()[0]![0]).toBe('/api/financial-aid/requests/reqliams300001/cancellation')
    )
    expect(await screen.findByText("✓ Cancelled Liam Lee's S3 request")).toBeInTheDocument()
  })

  it('Settle Session… opens on the row; a session chip opens it on that session', async () => {
    renderAt()
    await screen.findByText('Jordan Sam')
    expect(buttons('Jordan Sam')).not.toContain('Mark Reviewed')
    const line = within(rowOf('Jordan Sam'))
      .getByText('S3')
      .closest('[data-session-line]') as HTMLElement
    await userEvent.click(within(line).getByRole('button'))
    expect(screen.getByText('Settling the session')).toBeInTheDocument()
    expect(aidPicked('Session')).toBe('Session 3')
    await userEvent.type(screen.getByLabelText('Reason'), 'Registered for Session 3{Enter}')
    await waitFor(() =>
      expect(posts()[0]![0]).toBe('/api/financial-aid/requests/reqrileyuncl01/session')
    )
    expect(
      await screen.findByText("✓ Settled: Jordan Sam's request is on Session 3")
    ).toBeInTheDocument()
  })

  /** One camper, a request on Session 3 and one on TWR: two chips in the same row. */
  const TWO_REQUESTS = intakeRow({
    ...EMMA_CHANGED,
    enrolled_session_cm_ids: [S3_, TWR],
    became: [
      became({ request_id: 'reqemmags30001', session_cm_id: S3_, ask: 2000 }),
      became({ request_id: 'reqemmagtwr001', program_key: 'twr', session_cm_id: TWR, ask: 600 }),
    ],
    look_reasons: ['campminder_aid'],
  })
  const chipOf = (session: string) =>
    within(
      within(rowOf('Emma Garcia'))
        .getByText(session)
        .closest<HTMLElement>('[data-session-line]') as HTMLElement
    ).getByRole('button')

  it("a second session's chip opens on that session's own amount, never the first one's", async () => {
    forms = formsRead([TWO_REQUESTS])
    renderAt()
    await screen.findByText('Emma Garcia')
    await userEvent.click(chipOf('S3'))
    await userEvent.click(await screen.findByRole('button', { name: 'Correct…' }))
    expect(screen.getByLabelText('Amount')).toHaveValue('2000')
    await userEvent.click(chipOf('TWR'))
    expect(screen.queryByDisplayValue('2000')).toBeNull()
    // The other request opens as any plain chip does: to read. Correct… starts from its own amount.
    await userEvent.click(await screen.findByRole('button', { name: 'Correct…' }))
    expect(screen.getByLabelText('Amount')).toHaveValue('600')
    await userEvent.clear(screen.getByLabelText('Amount'))
    await userEvent.type(screen.getByLabelText('Amount'), '650')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(JSON.parse(posts()[0]![1]?.body as string)).toMatchObject({
      request_id: 'reqemmagtwr001',
      new_value: '650',
    })
  })

  it("from Check Request… to another session's Update Amount…: it opens on the family's new amount", async () => {
    const [changed] = EMMA_CHANGED.became ?? []
    const fresh = became({
      request_id: 'reqemmags30001',
      session_cm_id: S3_,
      origin: 'registration_ask',
      ask: 2000,
      addition_id: 'addemmags3001',
      reviewed: false,
    })
    forms = formsRead([
      {
        ...TWO_REQUESTS,
        became: [fresh, changed!],
        look_reasons: ['registration_ask_unreviewed', 'registration_ask_changed'],
      },
    ])
    renderAt()
    await screen.findByText('Emma Garcia')
    await userEvent.click(
      within(rowOf('Emma Garcia')).getByRole('button', { name: /Check Request…/ })
    )
    expect(await screen.findByRole('button', { name: 'Looks Right' })).toBeInTheDocument()
    await userEvent.click(
      within(rowOf('Emma Garcia')).getByRole('button', { name: /Update Amount…/ })
    )
    expect(await screen.findByLabelText('Amount')).toHaveValue('600')
    expect(screen.queryByRole('button', { name: 'Looks Right' })).toBeNull()
  })

  it('a view-only person gets plain session words, no chips', async () => {
    granted = ['financial_aid.view']
    renderAt()
    await screen.findByText('Emma Johnson')
    const line = within(rowOf('Emma Johnson'))
      .getByText('TWR')
      .closest('[data-session-line]') as HTMLElement
    expect(within(line).queryByRole('button')).toBeNull()
  })
})

// Owner 2026-12-08 (gap rows): "YES, Mark Reviewed applies". A session the camper is enrolled in that no request holds
// takes the quiet Mark Reviewed under Add a Request…; the mark is undoable, and comes back only when the facts change.
describe('Mark Reviewed on a session with no request', () => {
  const GAP_ROW = ROWS_2027.find(
    (r) => r.camper_name === 'Emma Johnson' && r.key === '1000001:1000011'
  )!
  const REVIEWED = intakeRow({
    ...GAP_ROW,
    key: '1000031:1000311',
    household_cm_id: 1000031,
    household_label: 'Pat Chen',
    person_cm_id: 1000311,
    camper_name: 'Mia Chen',
    gap_sessions: [
      {
        session_cm_id: TWR,
        program_key: 'twr',
        campminder_amount: null,
        reviewed: true,
        reviewed_by: 'staff@example.com',
        reviewed_at: '2027-11-03 10:00:00.000Z',
      },
    ],
    can_add: true,
    needs_look: false,
    look_reasons: [],
  })

  beforeEach(() => {
    forms = formsRead([...ROWS_2027, REVIEWED])
  })

  const labels = (name: string) =>
    within(rowOf(name))
      .getAllByRole('button')
      .map((b) => b.textContent)

  it("Add a Request…, then the quiet Mark Reviewed; it marks the row's gap and keeps the row in view", async () => {
    renderAt()
    await screen.findByText('Emma Johnson')
    const all = labels('Emma Johnson')
    expect(all).toContain('Mark Reviewed')
    expect(all.indexOf('Add a Request…')).toBeLessThan(all.indexOf('Mark Reviewed'))
    // Owner 2026-12-08 (F11): a request added on the session clears the mark too.
    expect(
      within(rowOf('Emma Johnson')).getByRole('button', { name: 'Mark Reviewed' })
    ).toHaveAttribute('title', expect.stringMatching(/or a request is added on it$/))
    await userEvent.click(
      within(rowOf('Emma Johnson')).getByRole('button', { name: 'Mark Reviewed' })
    )
    await waitFor(() => expect(posts()[0]![0]).toBe('/api/financial-aid/intake/2027/gaps/review'))
    expect(JSON.parse(posts()[0]![1]!.body as string)).toEqual({
      household_cm_id: 1000001,
      person_cm_id: 1000011,
      session_cm_ids: [TWR],
    })
    expect(
      await screen.findByText("✓ Marked reviewed: Emma Johnson's TWR needs no request")
    ).toBeInTheDocument()
    expect(rowOf('Emma Johnson')).toHaveAttribute('data-kept', 'true')
  })

  it('Add a Request… is the forest main button only while the gap needs a look; once reviewed it goes quiet', async () => {
    renderAt('/aid/requests/intake?year=2027&show=all')
    await screen.findByText('Mia Chen')
    const add = (name: string) =>
      within(rowOf(name)).getByRole('button', { name: 'Add a Request…' })
    expect(add('Emma Johnson').className).toBe(KIT_ROW_BTN_MAIN)
    // Nothing left to do on Mia's row: Add stays (a request can still be added), but quiet, like Undo Reviewed.
    expect(add('Mia Chen').className).toBe(KIT_ROW_BTN_QUIET)
    // CampMinder aid on the gap still needs its request: the main button.
    expect(add('Riley Sam').className).toBe(KIT_ROW_BTN_MAIN)
  })

  it("Mark Reviewed stamps only the gaps that need a look, never one no form of the camper's own covers (owner 12-09)", async () => {
    forms = formsRead([
      ...ROWS_2027.filter((r) => r.key !== EMMA.key),
      {
        ...EMMA,
        gap_sessions: [
          {
            session_cm_id: TLI,
            program_key: 'bmitzvah',
            campminder_amount: null,
            needs_look: false,
          },
          ...(EMMA.gap_sessions ?? []),
        ],
      },
      REVIEWED,
    ])
    renderAt()
    await screen.findByText('Emma Johnson')
    await userEvent.click(
      within(rowOf('Emma Johnson')).getByRole('button', { name: 'Mark Reviewed' })
    )
    await waitFor(() => expect(posts()[0]![0]).toBe('/api/financial-aid/intake/2027/gaps/review'))
    expect(JSON.parse(posts()[0]![1]!.body as string)).toMatchObject({ session_cm_ids: [TWR] })
  })

  it('no Mark Reviewed where CampMinder aid sits on the gap: that money still needs its request', async () => {
    renderAt()
    await screen.findByText('Riley Sam')
    expect(labels('Riley Sam')).not.toContain('Mark Reviewed')
  })

  it('a reviewed gap reads "reviewed" in Sessions and offers Undo Reviewed, which puts it back', async () => {
    renderAt('/aid/requests/intake?year=2027&show=all')
    await screen.findByText('Mia Chen')
    const line = within(rowOf('Mia Chen'))
      .getByText('TWR')
      .closest('[data-session-line]') as HTMLElement
    expect(line).toHaveTextContent('reviewed')
    const all = labels('Mia Chen')
    expect(all).toContain('Undo Reviewed')
    expect(all).not.toContain('Mark Reviewed')
    await userEvent.click(within(rowOf('Mia Chen')).getByRole('button', { name: 'Undo Reviewed' }))
    await waitFor(() =>
      expect(fetchSpy.mock.calls.find(([, init]) => init?.method === 'DELETE')?.[0]).toBe(
        `/api/financial-aid/intake/2027/gaps/review?household_cm_id=1000031&person_cm_id=1000311&session_cm_id=${String(TWR)}`
      )
    )
    expect(
      await screen.findByText("✓ Undone: Mia Chen's TWR needs a look again")
    ).toBeInTheDocument()
  })
})

describe('a closed season (CLOSED-SEASONS-DONE)', () => {
  const closedForms = () => {
    const rows = ROWS_2027.map((r): FormIntakeRowOut => ({
      ...r,
      needs_look: false,
      look_reasons: [],
      can_add: false,
      became: (r.became ?? []).map((b) =>
        b.status === 'session_unclear' || b.status === 'duplicate_pending'
          ? { ...b, status: 'closed' as const }
          : b
      ),
    }))
    return { ...formsRead(rows), grants_waiting_for_camper: 0, season_done: true }
  }
  beforeEach(() => {
    forms = closedForms()
  })

  it('opens on All forms, Needs a look reading 0 (CSD-6)', async () => {
    renderAt()
    await screen.findByText('Emma Johnson')
    const filters = screen.getByRole('group', { name: 'Show' })
    expect(within(filters).getByRole('button', { name: 'All forms 8' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(within(filters).getByRole('button', { name: 'Needs a look 0' })).toHaveAttribute(
      'aria-pressed',
      'false'
    )
    expect(names()).toHaveLength(8)
  })

  it('still opens Needs a look when a link asks for it, and says why it is empty', async () => {
    renderAt('/aid/requests/intake?year=2027&show=look')
    expect(await screen.findByText(/Nothing needs a look\. 2027 is closed/)).toBeInTheDocument()
  })

  it('says so in the band, in place of "(live)" (CSD-2)', async () => {
    renderAt()
    await screen.findByText('Emma Johnson')
    expect(
      screen.getByText('Requests · Season 2027 · closed, shown as history')
    ).toBeInTheDocument()
  })

  it('offers no action column and no Find a Camper Not Listed…, even to casework', async () => {
    renderAt()
    await screen.findByText('Emma Johnson')
    expect(screen.queryByRole('button', { name: 'Add a Request…' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Mark Reviewed' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Find a Camper Not Listed…' })).toBeNull()
  })

  it("keeps CampMinder's aid at its amounts in plain ink, with no amber footer sum", async () => {
    renderAt()
    await screen.findByText('Riley Sam')
    const aid = within(rowOf('Riley Sam')).getByText('$2,258')
    expect(aid.className).not.toMatch(/amber/)
    expect(document.querySelector('tfoot [class*="amber"]')?.outerHTML).toBeUndefined()
  })

  it('reads a request still waiting at close as Closed (CSD-1)', async () => {
    renderAt()
    await screen.findByText('Olivia Chen')
    expect(within(rowOf('Olivia Chen')).getAllByText('closed').length).toBeGreaterThan(0)
    expect(within(rowOf('Olivia Chen')).queryByText('Session unclear')).toBeNull()
  })
})

describe('an adult aid form row (adult aid form mock v2: K1 a, callouts 1–3)', () => {
  const grace = intakeRow({
    key: '1000016:1000161',
    household_cm_id: 1000016,
    household_label: 'Grace & Tom Chen-Whitfield',
    person_cm_id: 1000161,
    camper_name: 'Grace Chen-Whitfield',
    filed: true,
    registration_only: false,
    answers: [
      {
        program_key: 'family_camp',
        option_text: 'Family Camp 4: Labor Day (Sep 3-6)',
        ask: 700,
        named_session_cm_id: FC4,
        form_source: 'google_form',
      },
    ],
    enrolled_session_cm_ids: [FC4A],
    became: [
      {
        ...became({ program_key: 'family_camp', session_cm_id: FC4A, ask: 700 }),
        form_source: 'google_form',
        price_missing: true,
      },
    ],
  })
  beforeEach(() => {
    forms = { ...formsRead([...ROWS_2027, grace]), sessions: [...SESSIONS, ...ADULT_SESSIONS] }
  })

  // B3 (owner 2026-12-08): Camper 240, On the aid form 170; Sessions 230 and What to do takes the rest.
  it('B3: Camper 240px, On the aid form 170px, Sessions 230px', async () => {
    renderAt('/aid/requests/intake?year=2027&show=all')
    await screen.findByText('Grace Chen-Whitfield')
    const widths = [...document.querySelectorAll('colgroup col')].map(
      (c) => (c as HTMLElement).style.width
    )
    expect(widths.slice(0, 3)).toEqual(['240px', '170px', '230px'])
  })

  it('K1 a and callout 2: the outlined adult aid form chip, then the weekend and ask with no program prefix', async () => {
    renderAt('/aid/requests/intake?year=2027&show=all')
    await screen.findByText('Grace Chen-Whitfield')
    const row = rowOf('Grace Chen-Whitfield')
    const chip = within(row).getByText('adult aid form')
    expect(chip.className).toContain('border')
    expect(within(row).getByText('Family Camp 4 · $700')).toBeInTheDocument()
    expect(within(row).queryByText(/Family Camp: Family Camp 4/)).toBeNull()
    // CampMinder rows stay unmarked.
    expect(within(rowOf('Emma Johnson')).queryByText('adult aid form')).toBeNull()
  })

  it('callout 3: a request with no fee yet says so, in amber, after its session', async () => {
    renderAt('/aid/requests/intake?year=2027&show=all')
    await screen.findByText('Grace Chen-Whitfield')
    const row = rowOf('Grace Chen-Whitfield')
    const flag = within(row).getByText('no fee yet')
    expect(flag.className).toMatch(/amber/)
    expect(flag).toHaveAttribute('title', expect.stringContaining('No fee yet'))
  })

  // As the server sends it: the request and the registration on the weekend, and the Adult Reg session beside it.
  it('Sessions says Adults for an adult registered through Adult Reg: the line, its hover and the CSV', async () => {
    const registered = {
      ...grace,
      enrolled_session_cm_ids: [FC4],
      adult_reg_session_cm_ids: { [FC4]: FC4A },
      became: [became({ program_key: 'family_camp', session_cm_id: FC4, ask: 700 })],
    }
    forms = { ...formsRead([registered]), sessions: [...SESSIONS, ...ADULT_SESSIONS] }
    renderAt('/aid/requests/intake?year=2027&show=all')
    await screen.findByText('Grace Chen-Whitfield')
    const line = within(rowOf('Grace Chen-Whitfield')).getByText('FC4 Adults')
    expect(line.closest('[data-session-line]')).toHaveAttribute(
      'title',
      expect.stringMatching(/^Adult Reg: Family Camp 4.*: enrolled\. A request\.$/)
    )
    saved.length = 0
    await userEvent.click(screen.getByRole('button', { name: /Download CSV/ }))
    expect(saved[0]).toContain('FC4 Adults request')
  })

  it("the opened row names the request's form", async () => {
    renderAt('/aid/requests/intake?year=2027&show=all')
    await userEvent.click(await screen.findByText('Family Camp 4 · $700'))
    expect(
      await screen.findByText(/Requests: FC4 Adults \(from the adult aid form\)/)
    ).toBeInTheDocument()
  })
})

describe("the adult aid form's responses (adult aid form mock v2, steps 4–20)", () => {
  const jordan = intakeRow({
    key: '1000018:1000181',
    household_cm_id: 1000018,
    household_label: 'Jordan & Casey Sam',
    person_cm_id: 1000181,
    camper_name: 'Jordan Sam',
    filed: true,
    registration_only: false,
    needs_look: true,
    look_reasons: ['form_changed_after_decision'],
    answers: [
      {
        program_key: 'family_camp',
        option_text: 'Family Camp 4: Labor Day (Sep 3-6)',
        ask: 600,
        named_session_cm_id: FC4,
        form_source: 'google_form',
      },
    ],
    enrolled_session_cm_ids: [FC4A],
    became: [
      {
        ...became({ program_key: 'family_camp', session_cm_id: FC4A, ask: 600 }),
        request_id: 'reqjordan000001',
        form_source: 'google_form',
        form_change: {
          kind: 'changed_after_decision',
          at: '2026-11-10T18:00:00Z',
          reviewed: false,
        },
      },
    ],
  })
  const ana = intakeRow({
    key: '1000019:1000191',
    household_cm_id: 1000019,
    household_label: 'Ana Garcia',
    person_cm_id: 1000191,
    camper_name: 'Ana Garcia',
    filed: false,
    registration_only: false,
    needs_look: true,
    look_reasons: ['form_response_deleted'],
    answers: [],
    enrolled_session_cm_ids: [WW],
    became: [
      {
        ...became({ program_key: 'adult_weekend', session_cm_id: WW, ask: 350 }),
        request_id: 'reqana000000001',
        form_source: 'google_form',
        form_change: { kind: 'deleted', cause: 'deleted_in_google', at: '', reviewed: false },
      },
    ],
  })
  beforeEach(() => {
    forms = {
      ...formsRead([...ROWS_2027, jordan, ana]),
      sessions: [...SESSIONS, ...ADULT_SESSIONS],
      form_responses: [DANA, CASEY, LIN, JORDAN_REPLACED, JORDAN_2, ANA],
      google_form: LAST_READ,
    }
  })

  it('a response deleted in Google still reads as what the form asked, on its own row', async () => {
    renderAt()
    const [name] = await screen.findAllByText('Ana Garcia')
    const row = name!.closest('tr') as HTMLElement
    expect(within(row).getByText('adult aid form')).toBeInTheDocument()
    expect(within(row).getByText("Women's Weekend · $350")).toBeInTheDocument()
    // B3: What to do says it in words; the opened row's note keeps the mock's flag.
    expect(
      within(row).getByText(/was deleted in Google\. The request still uses it\./)
    ).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: 'Mark Reviewed' })).toHaveAttribute(
      'title',
      'The response was deleted in Google: the request and its decisions stay as they are, and it leaves Needs a look'
    )
  })

  it('opened, a deleted response\'s row reads its adult aid form and the deletion, never "no aid form"', async () => {
    renderAt()
    const [name] = await screen.findAllByText('Ana Garcia')
    const row = name!.closest('tr') as HTMLElement
    await userEvent.click(within(row).getAllByRole('cell')[2]!)
    const detail = row.nextElementSibling as HTMLElement
    expect(detail).toHaveTextContent('Adult aid form filed Nov 4')
    expect(detail).toHaveTextContent('⚠ response deleted in Google')
    expect(detail).not.toHaveTextContent('No aid form and no registration ask')
  })

  it("opened, a camper on a sibling's form reads the household's filing, never that they filed (owner 12-09)", async () => {
    forms = formsRead([
      ...ROWS_2027.filter((r) => r.key !== EMMA.key),
      {
        ...EMMA,
        answers: [],
        filed: true,
        registration_only: true,
        registration_only_programs: ['summer'],
        why_not: 'registration_only',
      },
    ])
    renderAt('/aid/requests/intake?year=2027&show=all')
    await screen.findByText('Emma Johnson')
    const row = rowOf('Emma Johnson')
    await userEvent.click(within(row).getAllByRole('cell')[2]!)
    const detail = row.nextElementSibling as HTMLElement
    expect(detail).toHaveTextContent(
      "Household's aid form filed · this camper has none of their own"
    )
    expect(detail).not.toHaveTextContent('names no program for this camper')
  })

  it("opened, a Family Camp camper on the family's form says Family Camp is the family's (owner 12-09)", async () => {
    forms = formsRead([
      ...ROWS_2027.filter((r) => r.key !== EMMA.key),
      { ...EMMA, answers: [], filed: true, on_family_form: true },
    ])
    renderAt('/aid/requests/intake?year=2027&show=all')
    await screen.findByText('Emma Johnson')
    const row = rowOf('Emma Johnson')
    expect(row).toHaveTextContent("On the family's form")
    expect(row).not.toHaveTextContent('Not on the form')
    await userEvent.click(within(row).getAllByRole('cell')[2]!)
    const detail = row.nextElementSibling as HTMLElement
    expect(detail).toHaveTextContent("Household's aid form filed · Family Camp is the family's")
    expect(detail).not.toHaveTextContent('this camper has none of their own')
  })

  it('a response staff ignored or linked to someone else reads "response no longer linked"', async () => {
    const unlinked = {
      ...ana,
      look_reasons: ['form_response_unlinked' as const],
      became: (ana.became ?? []).map((b) => ({
        ...b,
        form_change: {
          kind: 'deleted' as const,
          cause: 'unlinked' as const,
          at: '',
          reviewed: false,
        },
      })),
    }
    forms = { ...forms, rows: [...ROWS_2027, jordan, unlinked] }
    renderAt()
    const [name] = await screen.findAllByText('Ana Garcia')
    const row = name!.closest('tr') as HTMLElement
    expect(within(row).getByText(/is no longer linked to Ana/)).toBeInTheDocument()
    expect(within(row).queryByText(/deleted in Google/)).not.toBeInTheDocument()
    expect(within(row).getByRole('button', { name: 'Mark Reviewed' })).toHaveAttribute(
      'title',
      'The response is no longer linked to this request: the request and its decisions stay as they are, and it leaves Needs a look'
    )
  })

  it('opened, a row whose response was unlinked (no response on it) still names the adult aid form and the flag', async () => {
    const unlinked = {
      ...ana,
      look_reasons: ['form_response_unlinked' as const],
      became: (ana.became ?? []).map((b) => ({
        ...b,
        form_change: {
          kind: 'deleted' as const,
          cause: 'unlinked' as const,
          at: '',
          reviewed: false,
        },
      })),
    }
    forms = {
      ...forms,
      rows: [...ROWS_2027, jordan, unlinked],
      form_responses: (forms.form_responses ?? []).filter((r) => r.response_id !== ANA.response_id),
    }
    renderAt()
    const [name] = await screen.findAllByText('Ana Garcia')
    const row = name!.closest('tr') as HTMLElement
    await userEvent.click(within(row).getAllByRole('cell')[2]!)
    const detail = row.nextElementSibling as HTMLElement
    expect(detail).toHaveTextContent('Adult aid form · ⚠ response no longer linked')
    expect(detail).not.toHaveTextContent('No aid form and no registration ask')
  })

  it('Responses to link: a segment of its own, second, each response with Link… and Ignore…', async () => {
    renderAt('/aid/requests/intake?year=2027&show=link')
    const dana = (await screen.findByText('“Dana Okafor”')).closest('tr') as HTMLElement
    expect(screen.getByRole('button', { name: /Responses to link/ })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(within(dana).getByText('not linked')).toBeInTheDocument()
    expect(within(dana).getByText('Suggested')).toBeInTheDocument()
    expect(
      within(dana).getByText('Dana Okafor or Dana Okafor-Reyes · name only')
    ).toBeInTheDocument()
    expect(within(dana).getByRole('button', { name: 'Link…' })).toBeInTheDocument()
    expect(within(dana).getByRole('button', { name: 'Ignore…' })).toBeInTheDocument()
    expect(screen.getByText('“Casey Sam”')).toBeInTheDocument()
    expect(screen.queryByText('“Lin Chen”')).toBeNull()
    expect(screen.queryByText('Emma Johnson')).toBeNull()
  })

  it('an ignored response shows under All forms, offering only Link…', async () => {
    renderAt('/aid/requests/intake?year=2027&show=all')
    const lin = (await screen.findByText('“Lin Chen”')).closest('tr') as HTMLElement
    expect(within(lin).getByText('Ignored')).toBeInTheDocument()
    expect(within(lin).getByRole('button', { name: 'Link…' })).toBeInTheDocument()
    expect(within(lin).queryByRole('button', { name: 'Ignore…' })).toBeNull()
  })

  it('a response opened: what it asked, that no request is made yet, and its three panels', async () => {
    renderAt('/aid/requests/intake?year=2027&show=link')
    await userEvent.click(await screen.findByText('“Dana Okafor”'))
    expect(
      await screen.findByText('No request until the response is linked · typed “Dana Okafor”')
    ).toBeInTheDocument()
    expect(document.querySelector('[data-adult-form-panels]')).not.toBeNull()
  })

  it('Link…: candidates first with the respondent email, and Link Response posts the person', async () => {
    renderAt('/aid/requests/intake?year=2027&show=link')
    const dana = (await screen.findByText('“Dana Okafor”')).closest('tr') as HTMLElement
    expect(screen.queryByText('sam.lee@example.com')).toBeNull()
    await userEvent.click(within(dana).getByRole('button', { name: 'Link…' }))
    expect(await screen.findByText('sam.lee@example.com')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Link Response' }).closest('[data-opened-editor]')
    ).not.toBeNull()
    // The two people tie on name, so no one is picked for staff (owner, 12-06).
    await userEvent.click(screen.getByRole('radio', { name: 'Link to Dana Okafor' }))
    await userEvent.click(screen.getByRole('button', { name: 'Link Response' }))
    await waitFor(() =>
      expect(
        posts().some(([url]) => String(url).endsWith(`/intake/2027/form-responses/${DANA.id}/link`))
      ).toBe(true)
    )
    const [, init] = posts().find(([url]) => String(url).endsWith('/link'))!
    expect(JSON.parse(init?.body as string)).toEqual({ person_cm_id: 1000121 })
    expect(await screen.findByText(/✓ Linked/)).toBeInTheDocument()
  })

  it("Link… names a candidate's weekend by the season, not by the weekends its own read brings", async () => {
    const twoNights = {
      session_cm_id: 9300211,
      name: "Women's Weekend (2 nights)",
      session_type: 'adult',
      program_key: 'adult_weekend',
    }
    campSessions = () =>
      Promise.resolve([
        { cm_id: 9300211, name: twoNights.name, session_type: 'adult' },
        { cm_id: 9300212, name: "Women's Weekend (3 nights)", session_type: 'adult' },
      ])
    const [dana] = DANA_LINK.candidates ?? []
    const answer = fetchSpy.getMockImplementation()!
    fetchSpy.mockImplementation((url, init) =>
      String(url).includes('/candidates')
        ? Promise.resolve(
            json({
              ...DANA_LINK,
              candidates: [{ ...dana, session_cm_ids: [9300211] }],
              sessions: [twoNights],
            })
          )
        : answer(url, init)
    )
    renderAt('/aid/requests/intake?year=2027&show=link')
    const row = (await screen.findByText('“Dana Okafor”')).closest('tr') as HTMLElement
    await userEvent.click(within(row).getByRole('button', { name: 'Link…' }))
    expect(await screen.findByText("Women's Weekend (2 nights) · enrolled")).toBeInTheDocument()
  })

  it('Ignore…: Ignore Response stays off until a reason is picked, then posts it', async () => {
    renderAt('/aid/requests/intake?year=2027&show=link')
    const casey = (await screen.findByText('“Casey Sam”')).closest('tr') as HTMLElement
    await userEvent.click(within(casey).getByRole('button', { name: 'Ignore…' }))
    const save = await screen.findByRole('button', { name: 'Ignore Response' })
    expect(save.closest('[data-opened-editor]')).not.toBeNull()
    expect(save).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: /Why/ }))
    await userEvent.click(screen.getByRole('option', { name: 'A test or junk response' }))
    await userEvent.click(save)
    await waitFor(() =>
      expect(
        posts().some(([url]) =>
          String(url).endsWith(`/intake/2027/form-responses/${CASEY.id}/ignore`)
        )
      ).toBe(true)
    )
  })

  it('K4: the last read sits beside Pull Now, and Pull Now starts a read', async () => {
    renderAt()
    expect(await screen.findByText('Last read from Google: 2:20 PM')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Pull Now' }))
    expect(
      await screen.findByText(
        '✓ Reading the adult aid form from Google: the list refreshes when it lands'
      )
    ).toBeInTheDocument()
    expect(posts().some(([url]) => String(url).endsWith('/intake/2027/form-responses/pull'))).toBe(
      true
    )
  })

  it('callout 4: an incomplete list from Google is a warn row in every segment, and the last read turns amber', async () => {
    forms = { ...forms, google_form: REFUSED }
    renderAt()
    const lead =
      '⚠ Google sent back none of the 12 aid forms at 2:20 PM, so nothing was removed from this list.'
    expect(await screen.findByText(lead)).toBeInTheDocument()
    expect(screen.getByText('⚠ Incomplete list from Google')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /All forms/ }))
    expect(await screen.findByText(lead)).toBeInTheDocument()
  })

  it('Mark Reviewed on a request whose form changed after a decision', async () => {
    renderAt()
    await screen.findByText('Jordan Sam')
    const row = rowOf('Jordan Sam')
    // B3: What to do says it in words.
    expect(
      within(row).getByText(/sent the adult aid form again after the decision/)
    ).toBeInTheDocument()
    await userEvent.click(within(row).getByRole('button', { name: 'Mark Reviewed' }))
    await waitFor(() =>
      expect(
        posts().some(([url]) =>
          String(url).endsWith('/requests/2027/form-changes/reqjordan000001/review')
        )
      ).toBe(true)
    )
  })

  it("an opened linked row shows its response's panels, the flagged second response among them", async () => {
    renderAt()
    await screen.findByText('Jordan Sam')
    await userEvent.click(
      within(rowOf('Jordan Sam')).getByText(/sent the adult aid form again after the decision/)
    )
    expect(
      await screen.findByText(
        'Second response, Nov 10, after a decision (ask $600, 2026 gross $58,000): flagged, not applied'
      )
    ).toBeInTheDocument()
    // The figures shown are the ones the request was decided on, the flagged one noted beside.
    expect(
      screen.getByText('the Nov 10 response says $58,000: flagged, not applied', { exact: false })
    ).toBeInTheDocument()
  })

  describe('an adult with a form for each of two weekends', () => {
    const jordanWW = {
      ...JORDAN_2,
      id: 'rec000000000020',
      response_id: 'resp-jordan-ww',
      program_key: 'adult_weekend',
      program_choice: "Women's Weekend (Oct 14-17)",
      weekend_session_cm_id: WW,
      ask: 250,
      submitted_at: '2026-11-12T18:00:00Z',
      figures: (JORDAN_2.figures ?? []).map((f) => (f.field === 'ask' ? { ...f, value: 250 } : f)),
      superseded: [],
    }
    const panelSets = () => [...document.querySelectorAll<HTMLElement>('[data-adult-form-panels]')]
    const withForms = (row: FormIntakeRowOut, extra: NonNullable<typeof forms.form_responses>) => {
      forms = {
        ...formsRead([row]),
        sessions: [...SESSIONS, ...ADULT_SESSIONS],
        form_responses: extra,
        google_form: LAST_READ,
      }
    }

    it('opens onto both, each headed with its weekend, the flagged change on the form it came from', async () => {
      withForms(
        {
          ...jordan,
          answers: [
            ...(jordan.answers ?? []),
            {
              program_key: 'adult_weekend',
              option_text: "Women's Weekend (Oct 14-17)",
              ask: 250,
              named_session_cm_id: WW,
              form_source: 'google_form',
            },
          ],
        },
        [jordanWW, JORDAN_2, JORDAN_REPLACED]
      )
      renderAt()
      await screen.findByText('Jordan Sam')
      await userEvent.click(
        within(rowOf('Jordan Sam')).getByText(/sent the adult aid form again after the decision/)
      )
      await waitFor(() => expect(panelSets()).toHaveLength(2))
      const [women, family] = panelSets()
      expect(
        within(women!).getByText("Adult aid form · Nov 12 · Women's Weekend")
      ).toBeInTheDocument()
      expect(within(women!).getByText('This response, Nov 12')).toBeInTheDocument()
      expect(within(women!).queryByText(/flagged|prices the request/)).toBeNull()
      expect(
        within(family!).getByText('Adult aid form · Nov 4 · Family Camp 4')
      ).toBeInTheDocument()
      expect(
        within(family!).getByText('This response, Nov 4 · prices the request')
      ).toBeInTheDocument()
      expect(
        within(family!).getByText(/^Second response, Nov 10, after a decision/)
      ).toBeInTheDocument()
      expect(screen.getByText(/^Adult aid forms filed Nov 4 and Nov 12/)).toBeInTheDocument()
    })

    it('with no answers left on the row, On the aid form and the opened row still name both', async () => {
      withForms({ ...ana, key: JORDAN_2.row_key ?? '', camper_name: 'Jordan Sam' }, [
        { ...jordanWW, form_status: 'deleted' as const },
        { ...JORDAN_2, form_status: 'deleted' as const, superseded: [] },
      ])
      renderAt()
      await screen.findByText('Jordan Sam')
      const row = rowOf('Jordan Sam')
      expect(within(row).getByText(/Women's Weekend · \$250/)).toBeInTheDocument()
      expect(within(row).getByText(/Family Camp 4 · \$600/)).toBeInTheDocument()
      await userEvent.click(within(row).getByText(/Women's Weekend · \$250/))
      await waitFor(() => expect(panelSets()).toHaveLength(2))
      expect(screen.getByText(/Adult aid form filed Nov 12/)).toBeInTheDocument()
      expect(screen.getByText(/Adult aid form filed Nov 10/)).toBeInTheDocument()
    })
  })

  describe('a form already linked (owner 2026-12-23)', () => {
    const rachel = intakeRow({
      key: '1000009:1000091',
      household_cm_id: 1000009,
      household_label: 'Rachel Garcia',
      person_cm_id: 1000091,
      camper_name: 'Rachel Garcia',
      filed: true,
      registration_only: false,
      needs_look: false,
      look_reasons: [],
      answers: [
        {
          program_key: 'adult_weekend',
          option_text: "Women's Weekend (Oct 14-17)",
          ask: 400,
          named_session_cm_id: WW,
          form_source: 'google_form',
        },
      ],
      enrolled_session_cm_ids: [WW],
      became: [
        {
          ...became({ program_key: 'adult_weekend', session_cm_id: WW, ask: 400 }),
          request_id: 'reqrachel000001',
          form_source: 'google_form',
        },
      ],
    })
    const RACHEL_GF = response({
      person_cm_id: 1000091,
      request: { request_id: 'reqrachel000001', session_cm_id: WW, if_unlinked: 'withdrawn' },
    })
    const RACHEL_FC4 = response({
      ...RACHEL_GF,
      id: 'rec000000000021',
      response_id: 'resp-rachel-fc4',
      program_key: 'family_camp',
      program_choice: 'Family Camp 4: Labor Day (Sep 3-6)',
      weekend_session_cm_id: FC4,
      submitted_at: '2026-11-02T17:00:00Z',
      request: { request_id: 'reqrachel000002', session_cm_id: FC4, if_unlinked: 'repriced' },
    })
    const openRachel = async () => {
      renderAt('/aid/requests/intake?year=2027&show=all')
      const [name] = await screen.findAllByText('Rachel Garcia')
      const row = name!.closest('tr') as HTMLElement
      await userEvent.click(within(row).getAllByRole('cell')[1]!)
      await waitFor(() => expect(document.querySelector('[data-adult-form-panels]')).not.toBeNull())
      return row
    }
    const panelSets = () => [...document.querySelectorAll<HTMLElement>('[data-adult-form-panels]')]
    beforeEach(() => {
      forms = {
        ...forms,
        rows: [...ROWS_2027.filter((r) => r.key !== rachel.key), rachel],
        form_responses: [RACHEL_GF, DANA],
      }
      const answer = fetchSpy.getMockImplementation()!
      fetchSpy.mockImplementation((url, init) =>
        String(url).includes('/candidates')
          ? Promise.resolve(json({ ...DANA_LINK, id: RACHEL_GF.id, name_typed: 'Rachel Garcia' }))
          : answer(url, init)
      )
    })

    it('Link to Someone Else… and Ignore… sit in its panel, never on the row', async () => {
      const row = await openRachel()
      const panel = within(panelSets()[0]!)
      expect(panel.getByRole('button', { name: 'Link to Someone Else…' })).toBeInTheDocument()
      expect(panel.getByRole('button', { name: 'Ignore…' })).toBeInTheDocument()
      expect(within(row).queryByRole('button', { name: /Link|Ignore/ })).toBeNull()
    })

    it('Link to Someone Else… opens under the panel, posts the person, and says what became of the request', async () => {
      await openRachel()
      await userEvent.click(screen.getByRole('button', { name: 'Link to Someone Else…' }))
      expect(await screen.findByText(/^Link to Someone Else · “Rachel Garcia”/)).toBeInTheDocument()
      expect(
        screen.getByText("Pick who it belongs to: until then it stays Rachel Garcia's")
      ).toBeInTheDocument()
      await userEvent.click(screen.getByRole('radio', { name: 'Link to Dana Okafor' }))
      expect(screen.getByText("Withdraws Rachel Garcia's WW request")).toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: 'Link Response' }))
      expect(await screen.findByText(/Rachel Garcia's WW request is withdrawn/)).toBeInTheDocument()
      const [url, init] = posts().find(([u]) => String(u).endsWith('/link'))!
      expect(String(url)).toContain(`/intake/2027/form-responses/${RACHEL_GF.id}/link`)
      expect(JSON.parse(init?.body as string)).toEqual({ person_cm_id: 1000121 })
      // Saved: the editor is gone and the row stays in view, opened.
      expect(screen.queryByRole('button', { name: 'Link Response' })).toBeNull()
      expect(names()).toContain(rachel.key)
    })

    it('Ignore… posts the reason, and says what became of the request', async () => {
      await openRachel()
      await userEvent.click(within(panelSets()[0]!).getByRole('button', { name: 'Ignore…' }))
      await userEvent.click(await screen.findByRole('button', { name: /Why/ }))
      await userEvent.click(screen.getByRole('option', { name: 'Not asking for 2027 aid' }))
      await userEvent.click(screen.getByRole('button', { name: 'Ignore Response' }))
      expect(await screen.findByText(/Rachel Garcia's WW request is withdrawn/)).toBeInTheDocument()
      const [url] = posts().find(([u]) => String(u).endsWith('/ignore'))!
      expect(String(url)).toContain(`/intake/2027/form-responses/${RACHEL_GF.id}/ignore`)
    })

    it('off its person, the shorter row comes back into the list: it may have been scrolled off for the editor', async () => {
      const row = await openRachel()
      await userEvent.click(within(panelSets()[0]!).getByRole('button', { name: 'Ignore…' }))
      await userEvent.click(await screen.findByRole('button', { name: /Why/ }))
      await userEvent.click(screen.getByRole('option', { name: 'Not asking for 2027 aid' }))
      const scrolled = vi.mocked(Element.prototype.scrollIntoView)
      scrolled.mockClear()
      forms = { ...forms, form_responses: [{ ...RACHEL_GF, match_status: 'ignored', row_key: '' }] }
      await userEvent.click(screen.getByRole('button', { name: 'Ignore Response' }))
      await waitFor(() => expect(panelSets()).toHaveLength(0))
      expect(scrolled.mock.contexts).toEqual([row])
      expect(scrolled).toHaveBeenCalledWith({ block: 'nearest' })
    })

    it("a refused link shows the server's own words, never the row's Ignore…", async () => {
      const answer = fetchSpy.getMockImplementation()!
      fetchSpy.mockImplementation((url, init) =>
        init?.method === 'POST' && String(url).endsWith('/link')
          ? Promise.resolve(
              json({ detail: 'that person is not registered for a 2027 session' }, 422)
            )
          : answer(url, init)
      )
      await openRachel()
      await userEvent.click(screen.getByRole('button', { name: 'Link to Someone Else…' }))
      await userEvent.click(await screen.findByRole('radio', { name: 'Link to Dana Okafor' }))
      await userEvent.click(screen.getByRole('button', { name: 'Link Response' }))
      expect(
        await screen.findByText('that person is not registered for a 2027 session')
      ).toBeInTheDocument()
    })

    it('with a form for each of two weekends, the editor opens under the one it is for', async () => {
      forms = { ...forms, form_responses: [RACHEL_GF, RACHEL_FC4] }
      await openRachel()
      const [women, family] = panelSets()
      await userEvent.click(within(women!).getByRole('button', { name: 'Ignore…' }))
      const first = await screen.findByText(/^Ignore a Response · “Rachel Garcia”, sent Nov 5/)
      expect(women!.compareDocumentPosition(first)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
      expect(first.compareDocumentPosition(family!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
      // The other form's button moves it there, with nothing kept from the first.
      await userEvent.click(within(family!).getByRole('button', { name: 'Ignore…' }))
      const second = await screen.findByText(/^Ignore a Response · “Rachel Garcia”, sent Nov 2/)
      expect(family!.compareDocumentPosition(second)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
      expect(screen.queryByText(/sent Nov 5/)).toBeNull()
      expect(
        screen.getByText("Puts Rachel Garcia's FC4 request back on their earlier form")
      ).toBeInTheDocument()
    })

    it('a view-only person sees the form, and neither button nor what they would do', async () => {
      granted = ['financial_aid.view']
      await openRachel()
      expect(within(panelSets()[0]!).queryByRole('button')).toBeNull()
      expect(screen.queryByText(/withdraws the/)).toBeNull()
    })
  })

  it('Link… refused (422, no program choice): says so, and offers Ignore… to clear it', async () => {
    fetchSpy.mockImplementation((url, init) => {
      const path = String(url)
      if (init?.method === 'POST' && path.endsWith('/link'))
        return Promise.resolve(
          json({ detail: 'This response names no program, so it makes no request' }, 422)
        )
      if (path.includes('/intake/2027/forms')) return Promise.resolve(json(forms))
      if (path.includes('/candidates')) return Promise.resolve(json(DANA_LINK))
      if (path.includes('/definitions')) return Promise.resolve(json(NOTES))
      return Promise.resolve(json({ detail: 'not here' }, 404))
    })
    renderAt('/aid/requests/intake?year=2027&show=link')
    const dana = (await screen.findByText('“Dana Okafor”')).closest('tr') as HTMLElement
    await userEvent.click(within(dana).getByRole('button', { name: 'Link…' }))
    await userEvent.click(await screen.findByRole('radio', { name: 'Link to Dana Okafor' }))
    await userEvent.click(screen.getByRole('button', { name: 'Link Response' }))
    expect(
      await screen.findByText(
        'This response names no program, so it makes no request. Ignore… on the row clears it.'
      )
    ).toBeInTheDocument()
  })
})
