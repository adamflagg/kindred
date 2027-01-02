/** Pre-Check's window lists the requests that go against each other, and settles them on a click. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  check: vi.fn(),
  update: vi.fn(),
  send: vi.fn(),
  leave: vi.fn(),
  undoLeave: vi.fn(),
  toastError: vi.fn(),
  canManage: { value: true },
  fetchWithAuth: vi.fn(),
}))
/** A save of the window with all requests, which can end after that window was closed. */
const saved = vi.hoisted(() => ({ now: undefined as ((requestId: string) => void) | undefined }))
vi.mock('../services/solver', () => ({
  solverService: {
    preValidateRequests: mocks.check,
    leavePair: mocks.leave,
    undoLeavePair: mocks.undoLeave,
  },
}))
vi.mock('../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: mocks.fetchWithAuth }),
}))
vi.mock('../hooks/useSessionList', () => ({ useSessionList: () => ({ data: [] }) }))
vi.mock('../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => mocks.canManage.value }),
}))
vi.mock('../lib/pocketbase', () => ({
  pb: {
    createBatch: () => ({
      collection: (name: string) => ({
        update: (id: string, body: unknown) => mocks.update(name, id, body),
      }),
      send: mocks.send,
    }),
  },
}))
vi.mock('../kit/toast', () => ({ toast: { error: mocks.toastError, success: vi.fn() } }))
vi.mock('../providers/BunkRequestProvider', () => ({
  BunkRequestProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))
vi.mock('./AllCamperRequestsModal', () => ({
  AllCamperRequestsModal: (p: {
    isOpen: boolean
    requesterCmId: number
    requesterName: string
    year: number
    currentRequestId: string | null
    onClose: () => void
    onSaved?: (requestId: string) => void
  }) => {
    saved.now = p.onSaved
    return p.isOpen ? (
      <button onClick={p.onClose}>
        {`close requests of ${p.requesterName} ${String(p.requesterCmId)} ${String(p.year)} ${p.currentRequestId ?? 'none'}`}
      </button>
    ) : null
  },
}))

import { makeImpossibilityReport } from '../test/impossibilityReport'
import { makeNotePair, makePair, makeSide, TOBIAS, WALTER } from '../test/opposedRequests'
import type { OpposedAges, OpposedPair } from '../services/solver'
import PreValidateRequestsButton from './PreValidateRequestsButton'

const WARN =
  "As long as staff's line stands, Optimize may have to loosen its rules for the whole board."

const reply = (pairs: OpposedPair[], ages: OpposedAges[] = [], more: object = {}) => ({
  valid: true,
  errors: [],
  warnings: [],
  statistics: {
    total_campers: 30,
    total_bunks: 4,
    total_capacity: 48,
    total_requests: 25,
    campers_with_requests: 18,
    campers_without_requests: 12,
  },
  impossibility_report: makeImpossibilityReport(),
  opposed_requests: { pairs, ages },
  ...more,
})

const impossible = (request_id: string, reason_code: string) => ({
  request_id,
  reason_code,
  reason_message: '',
  request_type: 'bunk_with',
  source_field: 'bunk_request_form',
  requester: { cm_id: 14, name: 'Pilar Birdsong', grade: 5, gender: 'F' },
  requestee: { cm_id: 15, name: 'Bianca Quesada', grade: 7, gender: 'F' },
  detail: {},
  bucket: 'material_parent' as const,
})

beforeEach(() => {
  vi.clearAllMocks()
  mocks.check.mockReset()
  mocks.canManage.value = true
  mocks.send.mockResolvedValue([])
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

async function open(...replies: unknown[]) {
  for (const one of replies) mocks.check.mockResolvedValueOnce(one)
  const onFailed = vi.fn()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PreValidateRequestsButton
        sessionCmId={1000001}
        year={2026}
        scenarioId="sc1"
        lockedBunkCmIds={[5]}
        onFailed={onFailed}
      />
    </QueryClientProvider>
  )
  await userEvent.click(screen.getByRole('button', { name: /Pre-Check/ }))
  await screen.findByRole('dialog')
  return { onFailed }
}
const row = (name: RegExp) => screen.getByRole('group', { name })
const PAIR = /Tobias Jaramillo and Walter Ravenscroft/
const head = () => screen.getByTestId('dialog-head')

describe('a pair that waits for an answer', () => {
  it("shows both answers of Tobias's own record: whose, which day, the words, and what Optimize does", async () => {
    await open(reply([makePair()]))
    expect(head()).toHaveTextContent('1 pair to settle')
    expect(head()).toHaveTextContent('Asked for and kept apart at the same time')
    const pair = row(PAIR)
    expect(pair).toHaveTextContent(
      "TogetherTobias's form, Apr 21: Walter R. and Stellan, all in the same band"
    )
    expect(within(pair).getByText('Walter R.').tagName).toBe('MARK')
    expect(pair).toHaveTextContent(
      'ApartDo NOT Share Bunk With, on Tobias, Apr 24: Walter Ravenscroft'
    )
    expect(pair).toHaveTextContent(
      'Optimize keeps them apart, unless a family would then get none of its wishes.'
    )
    expect(pair).toHaveTextContent(WARN)
    expect(screen.queryByText(/No conflicts found/)).not.toBeInTheDocument()
  })

  it("says it when staff's field stands on the other camper", async () => {
    const [wish, field] = makePair().sides
    const other = { ...field!, requester_cm_id: WALTER.cm_id, requestee_cm_id: TOBIAS.cm_id }
    await open(reply([makePair({ sides: [wish!, other] })]))
    expect(row(PAIR)).toHaveTextContent('Do NOT Share Bunk With, on Walter, Apr 24')
  })

  it('says when one friend group holds both, and where they are now', async () => {
    const campers = [TOBIAS, WALTER].map((camper) => ({ ...camper, cabin: 'B-5' }))
    await open(reply([makePair({ friend_group: 7, campers })]))
    expect(row(PAIR)).toHaveTextContent('one friend group of 7')
    expect(row(PAIR)).toHaveTextContent('both in B-5 now')
  })

  it('draws no buttons for somebody who may not change requests', async () => {
    mocks.canManage.value = false
    await open(reply([makePair()]))
    expect(within(row(PAIR)).queryByRole('button', { name: 'Apart' })).not.toBeInTheDocument()
  })

  it('counts pairs with errors and warnings, not notes, ages or impossible wishes', async () => {
    const both = [impossible('a', 'grade_compatibility'), impossible('b', 'grade_compatibility')]
    await open(
      reply([makePair(), makeNotePair()], [], {
        warnings: ['Too few beds.'],
        impossibility_report: makeImpossibilityReport({
          total_impossible: 2,
          affected_campers: 1,
          by_reason: { grade_compatibility: both },
          flat: both,
        }),
      })
    )
    expect(head()).toHaveTextContent('Heads Up')
    expect(head()).toHaveTextContent('2 things to review')
  })
})

describe('an answer', () => {
  it('Together declines every request that says apart, as a staff decision, and reads Pre-Check again', async () => {
    const pair = makePair({
      sides: [...makePair().sides, makeSide('note', 'not_bunk_with', 'bunking_notes')],
    })
    await open(reply([pair]), reply([]))
    await userEvent.click(within(row(PAIR)).getByRole('button', { name: 'Together' }))
    await screen.findByText(/Tobias Jaramillo and Walter Ravenscroft: Together\./)
    expect(mocks.update.mock.calls).toEqual([
      ['bunk_requests', 'field', { status: 'declined', staff_touched: true }],
      ['bunk_requests', 'note', { status: 'declined', staff_touched: true }],
    ])
    expect(mocks.send).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(mocks.check).toHaveBeenCalledTimes(2))
    expect(mocks.check.mock.calls[1]).toEqual(mocks.check.mock.calls[0])
    expect(screen.getByText(/Staff's line and the note declined, just now by you/)).toBeVisible()
    expect(head()).toHaveTextContent('Ready to Run!')
    expect(head()).toHaveTextContent('1 pair settled')
  })

  it("Apart declines the wish, and still warns while staff's line stands", async () => {
    await open(reply([makePair()]), reply([]))
    await userEvent.click(within(row(PAIR)).getByRole('button', { name: 'Apart' }))
    await screen.findByText(/Tobias Jaramillo and Walter Ravenscroft: Apart\./)
    expect(mocks.update.mock.calls).toEqual([
      ['bunk_requests', 'wish', { status: 'declined', staff_touched: true }],
    ])
    expect(screen.getByText(WARN)).toBeVisible()
    expect(head()).toHaveTextContent('Ready to Run, with a warning')
  })

  it('Undo approves the same requests again, with the staff mark they had, and the pair waits again', async () => {
    const [wish, field] = makePair().sides
    const pair = makePair({ sides: [{ ...wish!, staff_touched: true }, field!] })
    await open(reply([pair]), reply([]), reply([pair]))
    await userEvent.click(within(row(PAIR)).getByRole('button', { name: 'Apart' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(row(PAIR)).toBeInTheDocument())
    expect(mocks.update).toHaveBeenLastCalledWith('bunk_requests', 'wish', {
      status: 'resolved',
      staff_touched: true,
    })
    expect(head()).toHaveTextContent('1 pair to settle')
  })

  it('keeps the pair open when the save fails, says so, and reads again what is true', async () => {
    mocks.send.mockRejectedValueOnce(new Error('no'))
    await open(reply([makePair()]), reply([makePair()]))
    await userEvent.click(within(row(PAIR)).getByRole('button', { name: 'Apart' }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledTimes(1))
    expect(row(PAIR)).toBeInTheDocument()
    await waitFor(() => expect(mocks.check).toHaveBeenCalledTimes(2))
  })

  it('opens the pair again when the new answer still has it', async () => {
    await open(reply([makePair()]), reply([makePair()]))
    await userEvent.click(within(row(PAIR)).getByRole('button', { name: 'Apart' }))
    await waitFor(() => expect(mocks.check).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(row(PAIR)).toBeInTheDocument())
    expect(head()).toHaveTextContent('1 pair to settle')
  })

  it('a save that ends while a new check is being read makes it read again', async () => {
    let saveEnds = () => {}
    mocks.send.mockReturnValueOnce(new Promise<void>((done) => (saveEnds = done)))
    await open(reply([makePair()]))
    await userEvent.click(within(row(PAIR)).getByRole('button', { name: 'Apart' }))
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    let oldRead = (_: unknown) => {}
    mocks.check.mockReturnValueOnce(new Promise((done) => (oldRead = done)))
    mocks.check.mockResolvedValueOnce(reply([]))
    await userEvent.click(screen.getByRole('button', { name: /Pre-Check/ }))
    await act(async () => saveEnds())
    await act(async () => oldRead(reply([makePair()])))
    expect(await screen.findByText(/No conflicts found/)).toBeInTheDocument()
    expect(mocks.check).toHaveBeenCalledTimes(3)
  })
})

describe('Leave both', () => {
  const left = { by: 'Robin Thistlewood', day: '2026-06-03' }
  const open_ = makePair({ code: 'one_of_two' })
  const board = { sessionCmId: 1000001, year: 2026, campers: [11, 12] }

  it('changes no request: the pair stops asking, at its place, and the server is told what it said', async () => {
    mocks.leave.mockResolvedValue({ ...left, is_yours: true })
    const other = makePair({ campers: [TOBIAS, { ...WALTER, cm_id: 13, name: 'Stellan Huckaby' }] })
    await open(reply([open_, other]), reply([{ ...open_, left }, other]))
    await userEvent.click(within(row(PAIR)).getByRole('button', { name: 'Leave both' }))
    const line = await screen.findByText(/Walter Ravenscroft: Left both\./)
    expect(mocks.leave).toHaveBeenCalledExactlyOnceWith(
      { ...board, said: open_.said },
      mocks.fetchWithAuth
    )
    expect(mocks.send).not.toHaveBeenCalled()
    await waitFor(() => expect(mocks.check).toHaveBeenCalledTimes(2))
    expect(line.parentElement).toHaveTextContent('Left both. Just now by you.')
    expect(line.compareDocumentPosition(row(/Stellan/))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(head()).toHaveTextContent('1 pair to settle')
  })

  it('names the colleague who left it first, while this window was open', async () => {
    mocks.leave.mockResolvedValue({ ...left, is_yours: false })
    await open(reply([open_]), reply([{ ...open_, left }]))
    await userEvent.click(within(row(PAIR)).getByRole('button', { name: 'Leave both' }))
    const line = await screen.findByText(/Walter Ravenscroft: Left both\./)
    await waitFor(() => expect(mocks.check).toHaveBeenCalledTimes(2))
    expect(line.parentElement).toHaveTextContent('Left both. By Robin Thistlewood, Jun 3.')
  })

  it('a pair left earlier says who and when, and does not count', async () => {
    await open(reply([{ ...open_, left }]))
    expect(screen.queryByRole('group', { name: PAIR })).toBeNull()
    expect(screen.getByText(/Walter Ravenscroft: Left both\./).parentElement).toHaveTextContent(
      'Left both. By Robin Thistlewood, Jun 3.'
    )
    expect(head()).toHaveTextContent('Ready to Run!')
    expect(head()).toHaveTextContent('1 pair settled')
  })

  it("one left against staff's line keeps its warning", async () => {
    await open(reply([makePair({ left })]))
    expect(screen.getByText(WARN)).toBeVisible()
    expect(head()).toHaveTextContent('Ready to Run, with a warning')
    expect(head()).toHaveTextContent('See the line under the pair left as it is')
  })

  it('Undo makes the pair wait again, whoever left it', async () => {
    mocks.undoLeave.mockResolvedValue(undefined)
    await open(reply([{ ...open_, left }]), reply([open_]))
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(row(PAIR)).toBeInTheDocument())
    expect(mocks.undoLeave).toHaveBeenCalledExactlyOnceWith(board, mocks.fetchWithAuth)
    expect(mocks.send).not.toHaveBeenCalled()
    expect(head()).toHaveTextContent('1 pair to settle')
  })

  it('waits again at once when an answer changed since the window was opened', async () => {
    mocks.leave.mockResolvedValue({ ...left, is_yours: true })
    await open(reply([open_]), reply([{ ...open_, said: 'b'.repeat(64) }]))
    await userEvent.click(within(row(PAIR)).getByRole('button', { name: 'Leave both' }))
    await waitFor(() => expect(mocks.check).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(row(PAIR)).toBeInTheDocument())
  })

  it('keeps the pair open when the save fails, and says so', async () => {
    mocks.leave.mockRejectedValueOnce(new Error('no'))
    await open(reply([open_]), reply([open_]))
    await userEvent.click(within(row(PAIR)).getByRole('button', { name: 'Leave both' }))
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith('Failed to save'))
    expect(row(PAIR)).toBeInTheDocument()
  })

  it('says the connection was lost when no answer came at all', async () => {
    mocks.leave.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await open(reply([open_]), reply([open_]))
    await userEvent.click(within(row(PAIR)).getByRole('button', { name: 'Leave both' }))
    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith(
        'Lost the connection while saving. Check the pair before trying again.'
      )
    )
  })

  it('stays in the list when the answer to another pair is undone', async () => {
    const other = makePair({ campers: [TOBIAS, { ...WALTER, cm_id: 13, name: 'Stellan Huckaby' }] })
    await open(reply([{ ...open_, left }, other]), reply([{ ...open_, left }]))
    await userEvent.click(within(row(/Stellan/)).getByRole('button', { name: 'Apart' }))
    await waitFor(() => expect(mocks.check).toHaveBeenCalledTimes(2))
    mocks.check.mockRejectedValueOnce(new Error('no')) // what stands is then the window's own
    await userEvent.click(screen.getAllByRole('button', { name: 'Undo' })[1]!)
    await waitFor(() => expect(row(/Stellan/)).toBeInTheDocument())
    expect(screen.getByText(/Walter Ravenscroft: Left both\./)).toBeInTheDocument()
  })

  it('draws no Undo for somebody who may not change requests', async () => {
    mocks.canManage.value = false
    await open(reply([{ ...open_, left }]))
    expect(screen.getByText(/Walter Ravenscroft: Left both\./)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })

  it('a note left as it is stays in its fold', async () => {
    await open(reply([makeNotePair({ left })]))
    const fold = screen.getByText("A note against a family's form").closest('details')!
    expect(fold).toHaveTextContent('Left both. By Robin Thistlewood, Jun 3.')
  })
})

describe("the window with all of a camper's requests", () => {
  it('a save in there that ends after it closed is read too', async () => {
    await open(reply([makePair()]), reply([makePair()]), reply([]))
    await userEvent.click(within(row(PAIR)).getByRole('button', { name: /Tobias Jaramillo/ }))
    await userEvent.click(screen.getByRole('button', { name: /close requests/ }))
    await waitFor(() => expect(mocks.check).toHaveBeenCalledTimes(2))
    expect(row(PAIR)).toBeInTheDocument()
    await act(async () => saved.now?.('wish'))
    await waitFor(() => expect(head()).toHaveTextContent('Ready to Run!'))
  })

  it('a settled pair goes when one of its requests is changed in there', async () => {
    const other = makePair({
      campers: [TOBIAS, { ...WALTER, cm_id: 13, name: 'Stellan Huckaby' }],
      sides: makePair().sides.map((side) => ({ ...side, request_id: `other ${side.request_id}` })),
    })
    mocks.check.mockResolvedValue(reply([other]))
    await open(reply([makePair(), other]))
    await userEvent.click(within(row(PAIR)).getByRole('button', { name: 'Apart' }))
    await screen.findByText(/Tobias Jaramillo and Walter Ravenscroft: Apart\./)
    await waitFor(() => expect(mocks.check).toHaveBeenCalledTimes(2))
    await userEvent.click(
      within(row(/Stellan Huckaby/)).getByRole('button', { name: /Tobias Jaramillo/ })
    )
    await act(async () => saved.now?.('another'))
    expect(screen.getByText(/Tobias Jaramillo and Walter Ravenscroft: Apart\./)).toBeVisible()
    await act(async () => saved.now?.('wish'))
    expect(screen.queryByText(/Walter Ravenscroft: Apart\./)).not.toBeInTheDocument()
  })

  it('opens on the request of this pair, and reads Pre-Check again when it closes', async () => {
    await open(reply([makePair()]), reply([]))
    await userEvent.click(within(row(PAIR)).getByRole('button', { name: /Tobias Jaramillo/ }))
    await userEvent.click(
      screen.getByRole('button', { name: 'close requests of Tobias Jaramillo 11 2026 wish' })
    )
    await waitFor(() => expect(head()).toHaveTextContent('Ready to Run!'))
    expect(screen.getByText(/No conflicts found/)).toBeInTheDocument()
  })

  it('opens for the other camper too, who asked nothing', async () => {
    await open(reply([makePair()]))
    await userEvent.click(within(row(PAIR)).getByRole('button', { name: /Walter Ravenscroft/ }))
    expect(
      screen.getByRole('button', { name: 'close requests of Walter Ravenscroft 12 2026 none' })
    ).toBeInTheDocument()
  })

  it('keeps the old answer and says so when that read fails', async () => {
    const { onFailed } = await open(reply([makePair()]))
    mocks.check.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await userEvent.click(within(row(PAIR)).getByRole('button', { name: /Tobias Jaramillo/ }))
    await userEvent.click(screen.getByRole('button', { name: /close requests/ }))
    expect(
      await screen.findByText(/Pre-Check couldn't run: the server did not answer/)
    ).toBeVisible()
    expect(row(PAIR)).toBeInTheDocument()
    expect(onFailed).not.toHaveBeenCalledWith(expect.any(String))
  })
})

describe('what only tells stands in a fold', () => {
  const fold = (name: string) => screen.getByText(name).closest('details')!

  it('a note against a form: does not count, shows its newest line, and every line once opened', async () => {
    await open(reply([makeNotePair()]))
    expect(head()).toHaveTextContent('Ready to Run!')
    const notes = fold("A note against a family's form")
    expect(notes).not.toHaveAttribute('open')
    expect(notes).toHaveTextContent('Optimize follows the form.')
    await userEvent.click(within(notes).getByRole('button', { name: PAIR }))
    const pair = row(PAIR)
    expect(pair).toHaveTextContent('Bunking Notes, on Walter, Jun 12: Ok to keep with Tobias')
    expect(pair).toHaveTextContent(
      'Bunking Notes, on Walter, Apr 7, 2025: Should not be with Tobias'
    )
    expect(pair).toHaveTextContent('Bunking Notes, on Walter, no date: Ask again in June')
    expect(within(pair).getByRole('button', { name: 'Together' })).toBeInTheDocument()
  })

  it('the closed line shows the newest of all notes that say apart, and counts the others', async () => {
    const newer = makeSide('newer', 'not_bunk_with', 'internal_notes', {
      answers: [{ source_field: 'internal_notes', day: '2026-06-20', text: 'Apart again, please' }],
    })
    await open(reply([makeNotePair({ sides: [...makeNotePair().sides, newer] })]))
    expect(fold("A note against a family's form")).toHaveTextContent(
      'Internal Notes, on Tobias, Jun 20: Apart again, please (and 3 more lines)'
    )
  })

  it('a note against a note is not called a form', async () => {
    await open(reply([makeNotePair({ code: 'one_of_two' })]))
    expect(fold('Kept apart only by a note')).not.toHaveTextContent('follows the form')
  })

  it('older against younger', async () => {
    await open(
      reply(
        [],
        [
          {
            camper: TOBIAS,
            sides: [
              makeSide('f', 'age_preference', 'bunk_request_form', { direction: 'older' }),
              makeSide('d', 'age_preference', 'socialize_with', { direction: 'younger' }),
            ],
            code: 'form_counts',
            friend_first: false,
          },
        ]
      )
    )
    const ages = fold('Older against younger')
    expect(ages).not.toHaveAttribute('open')
    expect(ages).toHaveTextContent('form: older')
    expect(ages).toHaveTextContent('dropdown: younger')
    expect(ages).toHaveTextContent('The form counts, not the dropdown.')
    expect(head()).toHaveTextContent('Ready to Run!')
  })

  it("wishes that can't come true: say who has no other, leave a clash to its pair, and do not stop the run", async () => {
    const grades = impossible('a', 'grade_compatibility')
    const clash = [impossible('wish', 'self_conflict'), impossible('no', 'self_conflict')]
    await open(
      reply([], [], {
        impossibility_report: makeImpossibilityReport({
          total_impossible: 3,
          affected_campers: 2,
          by_reason: { grade_compatibility: [grades], self_conflict: clash },
          flat: [grades, ...clash],
          mp_campers_entirely_impossible: [
            {
              cm_id: 14,
              name: 'Pilar Birdsong',
              grade: 5,
              gender: 'F',
              reason_codes: ['grade_compatibility'],
              session_cm_id: 1000001,
            },
          ],
        }),
      })
    )
    expect(head()).toHaveTextContent('Ready to Run!')
    expect(head()).toHaveTextContent("1 wish can't come true")
    const wishes = fold("Wishes that can't come true")
    expect(wishes).not.toHaveAttribute('open')
    expect(wishes).toHaveTextContent('1 camper has no other')
    expect(within(wishes).getAllByText('Pilar Birdsong')).toHaveLength(1)
    expect(wishes).toHaveTextContent('no other wish')
    expect(screen.queryByText('Contradicting requests')).not.toBeInTheDocument()
  })
})
