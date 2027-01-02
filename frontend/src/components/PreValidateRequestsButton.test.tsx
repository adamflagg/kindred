/** Pre-Check's window lists the requests that go against each other, and settles them on a click. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  check: vi.fn(),
  update: vi.fn(),
  send: vi.fn(),
  toastError: vi.fn(),
  canManage: { value: true },
  fetchWithAuth: vi.fn(),
}))
/** A save of the window with all requests, which can end after that window was closed. */
const saved = vi.hoisted(() => ({ now: undefined as ((requestId: string) => void) | undefined }))
vi.mock('../services/solver', () => ({ solverService: { preValidateRequests: mocks.check } }))
vi.mock('../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: mocks.fetchWithAuth }),
}))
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

const WARN = "While staff's “not bunk with” stands, Optimize may loosen its rules for everybody."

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

beforeEach(() => {
  vi.clearAllMocks()
  mocks.check.mockReset()
  mocks.canManage.value = true
  mocks.send.mockResolvedValue([])
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

function Address() {
  const { pathname, search } = useLocation()
  return <span data-testid="address">{`${pathname}${search}`}</span>
}

async function open(...replies: unknown[]) {
  for (const one of replies) mocks.check.mockResolvedValueOnce(one)
  const onFailed = vi.fn()
  const queryClient = new QueryClient()
  const page = (scenarioId: string) => (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/summer/session/2/bunks?year=2026']}>
        <Address />
        <Routes>
          <Route
            path="/summer/session/:sessionId/*"
            element={
              <PreValidateRequestsButton
                sessionCmId={1000001}
                year={2026}
                scenarioId={scenarioId}
                lockedBunkCmIds={[5]}
                onFailed={onFailed}
              />
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
  const { rerender } = render(page('sc1'))
  await userEvent.click(screen.getByRole('button', { name: /Pre-Check/ }))
  await screen.findByRole('dialog')
  return { onFailed, switchBoard: (scenarioId: string) => rerender(page(scenarioId)) }
}
const row = (name: RegExp) => screen.getByRole('group', { name })
const PAIR = /Tobias Jaramillo and Walter Ravenscroft/
const head = () => screen.getByTestId('dialog-head')

describe('a pair that waits for an answer', () => {
  it("shows both answers of Tobias's own record: whose, which day, the words, and what Optimize does", async () => {
    await open(reply([makePair()]))
    expect(head()).toHaveTextContent('1 pair to decide')
    const pair = row(PAIR)
    expect(pair).toHaveTextContent(
      "TogetherTobias's form, Apr 21: Walter R. and Stellan, all in the same band"
    )
    expect(within(pair).getByText('Walter R.').tagName).toBe('MARK')
    expect(pair).toHaveTextContent(
      "ApartStaff's “not bunk with” on Tobias, Apr 24: Walter Ravenscroft"
    )
    expect(pair).toHaveTextContent(
      'If you leave it: apart, unless a family would then get nothing it asked for.'
    )
    expect(screen.getByText(WARN)).toBeVisible()
  })

  it("says it when staff's field stands on the other camper", async () => {
    const [wish, field] = makePair().sides
    const other = { ...field!, requester_cm_id: WALTER.cm_id, requestee_cm_id: TOBIAS.cm_id }
    await open(reply([makePair({ sides: [wish!, other] })]))
    expect(row(PAIR)).toHaveTextContent("Staff's “not bunk with” on Walter, Apr 24")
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

  const other = (waiting = true) =>
    makePair({
      campers: [TOBIAS, { ...WALTER, cm_id: 13, name: 'Stellan Huckaby' }],
      ...(!waiting && { code: 'one_of_two' as const }),
    })

  it('the first is open, the others are one line each, and a click opens another one', async () => {
    await open(reply([makePair(), other()]))
    expect(head()).toHaveTextContent('2 pairs to decide')
    expect(row(PAIR)).toBeVisible()
    const closed = screen.getByRole('button', { name: /Stellan Huckaby/ })
    expect(closed).toHaveTextContent("Tobias's form: Walter R. and Stellan, all in the same band")
    expect(closed).toHaveTextContent("Staff's “not bunk with” on Tobias: Walter Ravenscroft")
    expect(closed).not.toHaveTextContent('Apr')
    await userEvent.click(closed)
    expect(row(/Stellan Huckaby/)).toBeVisible()
    expect(screen.queryByRole('group', { name: PAIR })).not.toBeInTheDocument()
  })

  it("says once which pairs staff's field keeps apart, and nothing when there are none", async () => {
    await open(reply([makePair(), other(false)]))
    expect(screen.getByText(/stands, Optimize may loosen/)).toHaveTextContent(
      "Tobias and Walter: while staff's “not bunk with” stands"
    )
  })

  it('counts pairs, not notes', async () => {
    await open(reply([makePair(), makeNotePair()]))
    expect(head()).toHaveTextContent('1 pair to decide')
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
    expect(screen.getByText(/Staff's answer and the note declined, just now by you/)).toBeVisible()
    expect(head()).toHaveTextContent('Ready to runNothing is left to decide')
    expect(screen.queryByText(WARN)).not.toBeInTheDocument()
  })

  it("Apart declines the request, and still warns while staff's field stands", async () => {
    await open(reply([makePair()]), reply([]))
    await userEvent.click(within(row(PAIR)).getByRole('button', { name: 'Apart' }))
    await screen.findByText(/Tobias Jaramillo and Walter Ravenscroft: Apart\./)
    expect(mocks.update.mock.calls).toEqual([
      ['bunk_requests', 'wish', { status: 'declined', staff_touched: true }],
    ])
    expect(screen.getByText(WARN)).toBeVisible()
    expect(head()).toHaveTextContent('Ready to run, with a warning')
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
    expect(head()).toHaveTextContent('1 pair to decide')
  })

  it('opens the next pair, and Undo the same one again', async () => {
    const second = makePair({
      campers: [TOBIAS, { ...WALTER, cm_id: 13, name: 'Stellan Huckaby' }],
    })
    await open(reply([makePair(), second]), reply([second]), reply([makePair(), second]))
    await userEvent.click(within(row(PAIR)).getByRole('button', { name: 'Apart' }))
    expect(await screen.findByRole('group', { name: /Stellan Huckaby/ })).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(row(PAIR)).toBeVisible())
    expect(screen.queryByRole('group', { name: /Stellan Huckaby/ })).not.toBeInTheDocument()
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
    expect(head()).toHaveTextContent('1 pair to decide')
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
    expect(await screen.findByText(/Nothing is in the way/)).toBeInTheDocument()
    expect(mocks.check).toHaveBeenCalledTimes(3)
  })
})

describe('a save from a window of another board', () => {
  const boardsRead = () =>
    mocks.check.mock.calls.map((call) => (call[3] as { scenarioId: string }).scenarioId)
  const other = makePair({ campers: [TOBIAS, { ...WALTER, cm_id: 13, name: 'Stellan Huckaby' }] })

  it('reads the board on screen again, not its own', async () => {
    const { switchBoard } = await open(reply([makePair()]), reply([makePair()]))
    await userEvent.click(within(row(PAIR)).getByRole('button', { name: /Tobias Jaramillo/ }))
    const late = saved.now
    await userEvent.click(screen.getByRole('button', { name: /close requests/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    switchBoard('sc2')
    mocks.check.mockResolvedValue(reply([other]))
    await userEvent.click(screen.getByRole('button', { name: /Pre-Check/ }))
    expect(await screen.findByRole('group', { name: /Stellan Huckaby/ })).toBeVisible()
    await act(async () => late?.('wish'))
    expect(boardsRead()).toEqual(['sc1', 'sc1', 'sc2', 'sc2'])
  })

  it('puts no answer into the list on screen', async () => {
    let saveEnds = () => {}
    mocks.send.mockReturnValueOnce(new Promise<void>((done) => (saveEnds = done)))
    const { switchBoard } = await open(reply([makePair()]))
    await userEvent.click(within(row(PAIR)).getByRole('button', { name: 'Apart' }))
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    switchBoard('sc2')
    mocks.check.mockResolvedValue(reply([other]))
    await userEvent.click(screen.getByRole('button', { name: /Pre-Check/ }))
    await screen.findByRole('group', { name: /Stellan Huckaby/ })
    await act(async () => saveEnds())
    await waitFor(() => expect(boardsRead()).toEqual(['sc1', 'sc2', 'sc2']))
    expect(screen.queryByText(/Walter Ravenscroft: Apart\./)).not.toBeInTheDocument()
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
    await waitFor(() => expect(head()).toHaveTextContent('Ready to run'))
  })

  it('a settled pair goes when one of its requests is changed in there', async () => {
    const second = makePair({
      campers: [TOBIAS, { ...WALTER, cm_id: 13, name: 'Stellan Huckaby' }],
      sides: makePair().sides.map((side) => ({ ...side, request_id: `other ${side.request_id}` })),
    })
    mocks.check.mockResolvedValue(reply([second]))
    await open(reply([makePair(), second]))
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
    await waitFor(() => expect(head()).toHaveTextContent('Ready to run'))
    expect(screen.getByText(/Nothing is in the way/)).toBeInTheDocument()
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

describe('the Requests tab', () => {
  it('opens on Pending, in the season on screen, and the window closes', async () => {
    const waiting = {
      request_id: 'p',
      camper: { cm_id: 11, name: 'Tobias Jaramillo', grade: 6, gender: 'M' },
      request_type: 'bunk_with',
      source_field: 'bunk_request_form',
      requested_name: 'Ravi Almquist',
      wrote: 'Ravi',
    }
    await open(reply([], [], { pending_requests: [waiting] }))
    await userEvent.click(screen.getByRole('button', { name: 'Open Pending' }))
    expect(screen.getByTestId('address')).toHaveTextContent(
      '/summer/session/2/requests?status=pending&year=2026'
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it("a name opens the camper's requests, on the one that waits", async () => {
    const waiting = {
      request_id: 'p',
      camper: { cm_id: 11, name: 'Tobias Jaramillo', grade: 6, gender: 'M' },
      request_type: 'bunk_with',
      source_field: 'bunk_request_form',
      requested_name: 'Ravi Almquist',
      wrote: 'Ravi',
    }
    await open(reply([], [], { pending_requests: [waiting] }), reply([]))
    await userEvent.click(screen.getByRole('button', { name: /Tobias Jaramillo/ }))
    await userEvent.click(
      screen.getByRole('button', { name: 'close requests of Tobias Jaramillo 11 2026 p' })
    )
    // Answered in there: the check is clean now, and the window says so instead of an empty list.
    expect(await screen.findByText(/Nothing is in the way/)).toBeInTheDocument()
  })
})

describe('what is only good to know', () => {
  const picked = () => screen.getByTestId('pre-check-picked')

  it('a note against a form: closed at first, and every line with its day once opened', async () => {
    await open(reply([makeNotePair()]))
    expect(head()).toHaveTextContent('Ready to runNothing is left to decide')
    expect(picked()).toHaveTextContent(
      'Note against the formOptimize follows the form. Change one only if the note is right.'
    )
    expect(screen.queryByRole('group', { name: PAIR })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: PAIR }))
    expect(row(PAIR)).toHaveTextContent('Note on Walter, Jun 12: Ok to keep with Tobias')
    expect(row(PAIR)).toHaveTextContent('Note on Walter, Apr 7, 2025: Should not be with Tobias')
    expect(row(PAIR)).toHaveTextContent('Note on Walter, no date: Ask again in June')
    expect(within(row(PAIR)).getByRole('button', { name: 'Together' })).toBeInTheDocument()
  })

  it('a note against a note is not called a form', async () => {
    await open(reply([makeNotePair({ code: 'one_of_two' })]))
    expect(picked()).toHaveTextContent('Kept apart only by a note')
    expect(picked()).not.toHaveTextContent('follows the form')
  })

  it('a note against what a family told us is not called a form either', async () => {
    const [, note] = makeNotePair().sides
    await open(reply([makeNotePair({ sides: [makeSide('told', 'bunk_with', 'manual'), note!] })]))
    expect(picked()).toHaveTextContent('Kept apart only by a note')
    expect(picked()).not.toHaveTextContent('follows the form')
  })

  it('older and younger', async () => {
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
    expect(picked()).toHaveTextContent('Older and younger kidsOne camper asked for both.')
    expect(picked()).toHaveTextContent('Form: older kidsAge dropdown: younger kids')
    expect(picked()).toHaveTextContent('The form counts, not the age dropdown.')
    expect(head()).toHaveTextContent('Ready to run')
  })
})
