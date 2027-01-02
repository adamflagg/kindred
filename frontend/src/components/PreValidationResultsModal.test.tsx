/** Pre-Check's window: every check on the left, the picked one on the right (ruled Jan 1, 2027, 460 and 461). */
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImpossibilityReportItem, PendingRequest } from '../services/solver'
import { makeImpossibilityReport } from '../test/impossibilityReport'
import { makeNotePair, makePair, makeSide, TOBIAS } from '../test/opposedRequests'
import { unpairedLight } from '../test/unpairedLight'
import { weakInk } from '../test/weakInk'
import PreValidationResultsModal from './PreValidationResultsModal'

vi.mock('./CamperDetailsPanel', () => ({
  default: ({ camperId, onClose }: { camperId: string; onClose: () => void }) => (
    <button
      type="button"
      data-testid="camper-details-panel"
      data-camper-id={camperId}
      onClick={onClose}
    />
  ),
}))
// The real provider asks PocketBase. The marker shows that the panel stands inside it.
vi.mock('../providers/BunkRequestProvider', () => ({
  BunkRequestProvider: (p: { sessionCmId: number; children: React.ReactNode }) => (
    <div data-testid="bunk-request-provider" data-session-cm-id={p.sessionCmId}>
      {p.children}
    </div>
  ),
}))

const BOARD = 1000001
const ALL_GENDER = 1000002
type Results = Parameters<typeof PreValidationResultsModal>[0]['results']

const statistics = {
  total_campers: 41,
  total_bunks: 4,
  total_capacity: 48,
  total_requests: 52,
  campers_with_requests: 31,
  campers_without_requests: 10,
  capacity_breakdown: {
    boys: { campers: 20, beds: 24, sufficient: true },
    girls: { campers: 21, beds: 24, sufficient: true },
    ag: { campers: 0, beds: 0, sufficient: true },
  },
}
const results = (over: Partial<Results> = {}): Results => ({
  valid: true,
  errors: [],
  warnings: [],
  will_stop: false,
  statistics,
  impossibility_report: makeImpossibilityReport(),
  opposed_requests: { pairs: [], ages: [] },
  pending_requests: [],
  ...over,
})

const person = (cm_id: number, name: string, gender: string, grade: number) => ({
  cm_id,
  name,
  gender,
  grade,
  session_cm_id: BOARD,
})
const JASPER = person(1, 'Jasper Delacroix', 'M', 5)
const QUENTIN = person(2, 'Quentin Wickersham', 'M', 7)
const NKECHI = person(3, 'Nkechi Figueroa', 'F', 5)

const request = (
  reason_code: string,
  over: Partial<ImpossibilityReportItem> = {}
): ImpossibilityReportItem => ({
  request_id: `r-${reason_code}`,
  reason_code,
  reason_message: '',
  request_type: 'bunk_with',
  source_field: 'bunk_request_form',
  requester: JASPER,
  requestee: QUENTIN,
  detail: {},
  bucket: 'material_parent',
  requested_name: 'Quentin Wickersham',
  wrote: 'Quentin W., our neighbor',
  ...over,
})
/** The report over these requests. `nothing`: the campers none of whose family requests can be done. */
function report(items: ImpossibilityReportItem[], ...nothing: (typeof JASPER)[]) {
  const by_reason: Record<string, ImpossibilityReportItem[]> = {}
  for (const item of items) (by_reason[item.reason_code] ??= []).push(item)
  return makeImpossibilityReport({
    by_reason,
    flat: items,
    mp_campers_entirely_impossible: nothing.map((camper) => ({ ...camper, reason_codes: [] })),
  })
}
const pending = (over: Partial<PendingRequest> = {}): PendingRequest => ({
  request_id: 'p1',
  camper: JASPER,
  request_type: 'bunk_with',
  source_field: 'bunk_request_form',
  requested_name: 'Ravi Almquist',
  wrote: 'Ravi, or anybody from his school',
  ...over,
})

const onOpenPending = vi.fn()
const onClose = vi.fn()
beforeEach(() => vi.clearAllMocks())
function open(over: Partial<Results> = {}, sessionCmId = BOARD) {
  render(
    <PreValidationResultsModal
      isOpen
      onClose={onClose}
      results={results(over)}
      onOpenPending={onOpenPending}
      sessionCmId={sessionCmId}
    />
  )
  return screen.getByRole('dialog')
}
const head = () => screen.getByTestId('dialog-head')
const list = () => screen.getByRole('navigation')
const shown = () => screen.getByTestId('pre-check-picked')
const check = (name: string | RegExp) => within(list()).getByRole('button', { name })
const pick = (name: string | RegExp) => userEvent.click(check(name))
const headings = () =>
  within(list())
    .getAllByRole('heading')
    .map((heading) => heading.textContent)

describe('the left side', () => {
  it('lists every check in its part, also the ones that found nothing', () => {
    open()
    expect(headings()).toEqual([
      'Can stop the solver',
      'To decide',
      "Can't be done",
      'Good to know',
    ])
    expect(
      within(list())
        .getAllByRole('button')
        .map((button) => button.textContent)
    ).toEqual([
      'Room in the cabinsenough',
      'Together and apartnone',
      'Requests still pendingnone',
      'Gets nothing they asked fornone',
      'Friend not in this sessionnone',
      'Grades too far apartnone',
      'Boy and girlnone',
      'One is in all-gendernone',
      'No older or younger kidsnone',
      'No camper namednone',
      'Note against the formnone',
      'Older and younger kidsnone',
    ])
    expect(head()).toHaveTextContent('Ready to runAll 12 checks found nothing')
    expect(shown()).toHaveTextContent('Nothing is in the way. Optimize can run.')
  })

  it('opens the beds of a clean board, and nothing else that is clean', async () => {
    open()
    expect(check(/Together and apart/)).toBeDisabled()
    await pick(/Room in the cabins/)
    expect(shown()).toHaveTextContent('Boys✓20 / 24 bedsGirls✓21 / 24 beds')
    expect(shown()).not.toHaveTextContent('All-gender')
  })

  it('says beside each heading how soon to do it, when something was found under it', () => {
    open({
      opposed_requests: { pairs: [makePair(), makeNotePair()], ages: [] },
      impossibility_report: report([request('grade_compatibility')]),
    })
    expect(headings()).toEqual([
      'Can stop the solver',
      'To decideBest done first',
      "Can't be doneIgnored by solver",
      'Good to knowNo action needed',
    ])
    expect(check(/Together and apart/)).toHaveTextContent(/apart1$/)
    expect(check(/Grades too far apart/)).toHaveTextContent(/apart1$/)
  })

  it('says nothing beside To decide for notes that wait: they are advice', () => {
    open({ pending_requests: [pending({ source_field: 'internal_notes' })] })
    expect(headings()).toContain('To decide')
    expect(check(/Requests still pending/)).toHaveTextContent(/^Requests still pending$/)
  })
})

describe('room in the cabins', () => {
  const SHORT = "The planned cabins can't hold everyone enrolled. Girls: 27 enrolled, 24 beds."
  const few = { ...statistics, capacity_breakdown: { ...statistics.capacity_breakdown } }
  few.capacity_breakdown.girls = { campers: 27, beds: 24, sufficient: false }

  it('that stops the run comes before everything else', () => {
    const words = `${SHORT} Optimize will stop: the girls don't fit even with 13 in every cabin.`
    open({
      will_stop: true,
      warnings: [words],
      statistics: few,
      opposed_requests: { pairs: [makePair()], ages: [] },
    })
    expect(head()).toHaveTextContent('Optimize will stopThere is also 1 pair to decide.')
    expect(screen.getByTestId('dialog-head-icon')).toHaveClass('bg-red-500')
    expect(headings().slice(0, 2)).toEqual(['Can stop the solverFix first', 'To decide'])
    expect(within(list()).getByText('Fix first').className).toMatch(/text-red-/)
    expect(shown()).toHaveTextContent(words)
    expect(shown()).toHaveTextContent('3 over')
    expect(screen.getByText(words).className).toContain('red')
  })

  it('that is only short of beds is a warning: the run goes on', () => {
    open({ warnings: [SHORT], statistics: few })
    expect(head()).toHaveTextContent('Ready to run, with a warning')
    expect(headings()[0]).toBe('Can stop the solver')
    expect(screen.getByText(SHORT).className).toContain('amber')
    expect(screen.getByText('3 over').className).toContain('amber')
    expect(check(/Room in the cabins/)).not.toHaveTextContent('enough')
  })

  it('that boys and girls share says so where only both together are too many', () => {
    const capacity_breakdown = {
      boys: { campers: 16, beds: 24, sufficient: false },
      girls: { campers: 9, beds: 24, sufficient: false },
      ag: { campers: 0, beds: 0, sufficient: true },
    }
    open({ warnings: [SHORT], statistics: { ...statistics, capacity_breakdown } })
    expect(within(shown()).getAllByText('shared beds')).toHaveLength(2)
  })

  it('names an error the server found', () => {
    open({ valid: false, will_stop: true, errors: ['Session has no bunks configured.'] })
    expect(head()).toHaveTextContent('Optimize will stop')
    expect(shown()).toHaveTextContent('Session has no bunks configured.')
  })
})

describe("requests that can't be done", () => {
  it.each<[string, string, Partial<ImpossibilityReportItem>, string]>([
    [
      'grade_compatibility',
      'Grades too far apart',
      {},
      'asked for Quentin Wickersham (M) 7th2 grades apart',
    ],
    [
      'pair_no_shared_bunk',
      'Boy and girl',
      { requestee: NKECHI },
      'asked for Nkechi Figueroa (F) 5tha boy and a girl',
    ],
    [
      'cross_session',
      'One is in all-gender',
      { detail: { requester_session: BOARD, requestee_session: ALL_GENDER } },
      'asked for Quentin Wickersham (M) 7thQuentin is in all-gender',
    ],
    [
      'cross_session',
      'One is in all-gender',
      { detail: { requester_session: ALL_GENDER, requestee_session: BOARD } },
      'asked for Quentin Wickersham (M) 7thJasper is in all-gender',
    ],
    [
      'target_not_in_solver',
      'Friend not in this session',
      { requestee: null, requested_name: 'Gustavo Zapata' },
      'asked for Gustavo Zapata',
    ],
    [
      'age_pref_no_eligible_grade',
      'No older or younger kids',
      {
        request_type: 'age_preference',
        requestee: null,
        detail: { direction: 'older', pool_min_grade: 3, pool_max_grade: 5 },
      },
      'asked for older kids 5th is the highest grade here',
    ],
    [
      'age_pref_no_eligible_grade',
      'No older or younger kids',
      { request_type: 'age_preference', requestee: null, detail: { direction: 'younger' } },
      'asked for younger kids no other boys here',
    ],
    [
      'malformed',
      'No camper named',
      { requestee: null, wrote: 'His two friends\nfrom last year' },
      'wrote “His two friends / from last year”',
    ],
    [
      'grade_compatibility',
      'Grades too far apart',
      { source_field: 'bunking_notes', bucket: 'staff' },
      'a note asks for Quentin Wickersham',
    ],
    [
      'grade_compatibility',
      'Grades too far apart',
      { request_type: 'not_bunk_with' },
      'asked not to be with Quentin Wickersham',
    ],
  ])('%s %#', async (code, name, over, words) => {
    open({ impossibility_report: report([request(code, over)]) })
    expect(head()).toHaveTextContent("Ready to run1 request can't be done.")
    expect(within(shown()).getByRole('heading')).toHaveTextContent(name)
    expect(shown()).toHaveTextContent(`Jasper Delacroix (M) 5th${words}`)
  })

  it('stands under every reason it has, and is counted once', async () => {
    const two = { requester: NKECHI, request_id: 'same' }
    open({
      impossibility_report: report([
        request('grade_compatibility', two),
        request('pair_no_shared_bunk', two),
      ]),
    })
    expect(head()).toHaveTextContent("1 request can't be done.")
    expect(shown()).toHaveTextContent('2 grades apart')
    expect(shown()).not.toHaveTextContent('a girl and a boy')
    await userEvent.click(screen.getByRole('button', { name: 'Next: Boy and girl' }))
    expect(shown()).toHaveTextContent('a girl and a boy')
  })

  it('says who is in all-gender also when the grades are too far apart as well', async () => {
    const detail = { requester_session: BOARD, requestee_session: ALL_GENDER }
    open({
      impossibility_report: report(
        [
          request('grade_compatibility', { request_id: 'same', detail: { gap: 2 } }),
          request('cross_session', { request_id: 'same', detail }),
        ],
        JASPER
      ),
    })
    expect(shown()).toHaveTextContent('2 grades apart, Quentin is in all-gender')
    await pick(/One is in all-gender/)
    expect(shown()).toHaveTextContent('Quentin is in all-gender')
  })

  it('a camper who gets nothing has one row, with each request, why not and what to do', async () => {
    open({
      impossibility_report: report(
        [
          request('grade_compatibility', { request_id: 'a' }),
          request('target_not_in_solver', {
            request_id: 'b',
            requestee: null,
            requested_name: 'Ravi Almquist',
          }),
          request('malformed', {
            request_id: 'n',
            bucket: 'staff',
            source_field: 'internal_notes',
          }),
        ],
        JASPER
      ),
    })
    expect(head()).toHaveTextContent(
      "1 camper gets nothing they asked for. 3 requests can't be done."
    )
    expect(shown()).toHaveTextContent('Gets nothing they asked for')
    expect(within(shown()).getAllByRole('button', { name: /Jasper/ })).toHaveLength(1)
    expect(shown()).toHaveTextContent(
      'asked for Quentin Wickersham (M) 7th2 grades apartAsk the family for another friend.'
    )
    expect(shown()).toHaveTextContent(
      'asked for Ravi Almquistnot in this sessionSee if Ravi is still coming.'
    )
    await pick(/Grades too far apart/)
    expect(shown()).toHaveTextContent('gets nothing')
    await pick(/No camper named/)
    expect(shown()).not.toHaveTextContent('gets nothing')
  })

  it('leaves a form against itself to its pair, and the age dropdown out', () => {
    open({
      impossibility_report: report([
        request('self_conflict'),
        request('age_pref_no_eligible_grade', { source_field: 'socialize_with' }),
      ]),
    })
    expect(head()).toHaveTextContent('All 12 checks found nothing')
  })

  it('names a camper who is not on the board by number, without empty brackets', () => {
    open({
      impossibility_report: report([
        request('malformed', { requester: { cm_id: 999 }, requestee: null }),
      ]),
    })
    expect(screen.getByRole('button', { name: /#999/ })).toBeInTheDocument()
    expect(shown().textContent).toMatch(/#999 \?/)
    expect(shown().textContent).not.toMatch(/undefined|\(\s*\)/)
  })

  it.each([
    [/Jasper/, '1'],
    [/Quentin/, '2'],
  ])('opens the panel of %s, for this session', async (name, id) => {
    open({ impossibility_report: report([request('grade_compatibility')]) })
    await userEvent.click(within(shown()).getByRole('button', { name }))
    const panel = await screen.findByTestId('camper-details-panel')
    expect(panel).toHaveAttribute('data-camper-id', id)
    const provider = screen.getByTestId('bunk-request-provider')
    expect(provider).toHaveAttribute('data-session-cm-id', String(BOARD))
    expect(provider).toContainElement(panel)
  })
})

describe('requests still pending', () => {
  const four = [
    pending(),
    pending({ request_id: 'p2', request_type: 'age_preference', wrote: 'Girls who like to read' }),
    pending({
      request_id: 'p3',
      request_type: 'not_bunk_with',
      source_field: 'staff_not_bunk_with',
      requested_name: 'Marcus Adeyemi',
    }),
    pending({ request_id: 'p4', source_field: 'bunking_notes', requested_name: 'Katya Novak' }),
  ]

  it('are named by where they stand, and the ones from notes only counted', () => {
    open({ pending_requests: four })
    expect(head()).toHaveTextContent('Ready to run3 requests still wait.')
    expect(check(/Requests still pending/)).toHaveTextContent(/pending3$/)
    expect(shown()).toHaveTextContent("Optimize doesn't use them until somebody approves them.")
    expect(shown()).toHaveTextContent('From the form 2')
    expect(shown()).toHaveTextContent('Jasper Delacroix (M) 5th asked for Ravi Almquist')
    expect(shown()).toHaveTextContent('Jasper Delacroix (M) 5th an age: “Girls who like to read”')
    expect(shown()).toHaveTextContent('Staff’s “not bunk with” 1')
    expect(shown()).toHaveTextContent('Jasper Delacroix (M) 5th not with Marcus Adeyemi')
    expect(shown()).toHaveTextContent('From notes 1Notes are advice only.')
    expect(shown()).not.toHaveTextContent('Katya')
  })

  it('say "a friend" when nobody is named', () => {
    open({ pending_requests: [pending({ source_field: 'manual', requested_name: '' })] })
    expect(shown()).toHaveTextContent('Jasper Delacroix (M) 5th asked for a friend')
  })

  it('open on the Requests tab', async () => {
    open({ pending_requests: four })
    await userEvent.click(screen.getByRole('button', { name: 'Open Pending' }))
    expect(onOpenPending).toHaveBeenCalledTimes(1)
  })
})

describe('the window', () => {
  it('opens on what waits, whatever else was found, and Next goes down the list', async () => {
    open({
      pending_requests: [pending()],
      impossibility_report: report([request('grade_compatibility')], JASPER),
      opposed_requests: { pairs: [makeNotePair()], ages: [] },
    })
    const title = () => within(shown()).getByRole('heading').textContent
    expect(title()).toBe('Requests still pending')
    for (const next of [
      'Gets nothing they asked for',
      'Grades too far apart',
      'Note against the form',
    ]) {
      await userEvent.click(screen.getByRole('button', { name: `Next: ${next}` }))
      expect(title()).toBe(next)
    }
    expect(screen.queryByRole('button', { name: /^Next/ })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('has the numbers of the board on top', () => {
    open()
    expect(screen.getByRole('dialog')).toHaveTextContent(
      '41campers4cabins48beds52requests from 31 campers'
    )
  })

  it.each([
    ['1 pair to decide', 'amber', { opposed_requests: { pairs: [makePair()], ages: [] } }],
    ['Ready to run', 'forest', {}],
  ])('"%s" is a serif title on %s', (title, colour, over) => {
    open(over)
    expect(within(head()).getByRole('heading', { name: title })).toHaveClass('font-display')
    expect(head().className).toMatch(new RegExp(`(^|\\s)from-${colour}-`))
    expect(within(head()).getByTestId('dialog-head-icon')).toHaveClass(`bg-${colour}-500`)
  })

  it('has no word too weak, too small or without a dark colour, on any check', async () => {
    const window = open({
      will_stop: true,
      warnings: ['Too few beds.'],
      pending_requests: [pending(), pending({ request_id: 'n', source_field: 'internal_notes' })],
      opposed_requests: {
        pairs: [makePair({ friend_group: 3 }), makeNotePair()],
        ages: [
          {
            camper: TOBIAS,
            sides: [
              makeSide('o', 'age_preference', 'bunk_request_form', { direction: 'older' }),
              makeSide('y', 'age_preference', 'socialize_with', { direction: 'younger' }),
            ],
            code: 'form_counts',
            friend_first: false,
          },
        ],
      },
      impossibility_report: report(
        [
          request('grade_compatibility'),
          request('malformed', { requestee: null }),
          request('target_not_in_solver', { requestee: null }),
        ],
        JASPER
      ),
    })
    const all = within(list())
      .getAllByRole('button')
      .filter((button) => !button.hasAttribute('disabled'))
    expect(all).toHaveLength(9)
    for (const button of all) {
      await userEvent.click(button)
      expect(weakInk(window)).toEqual([])
      expect(unpairedLight(window)).toEqual([])
    }
  })
})
