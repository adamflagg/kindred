import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { AidWriteError } from '../../../services/camperships/aidApi'
import type { ApiAidUnticked } from '../../../types/api-types'
import { gridRow, roundOut, ROW_EMMA, ROW_SAMUEL } from '../requests/gridFixtures'
import { householdRequest } from './householdFixtures'
import { roundLines } from './householdModel'
import { RoundChecklist, RoundNextAction } from './RoundActions'

const posted = vi.fn()
const accepted = vi.fn()
const undo = vi.fn()
const decide = vi.fn()
let failWith: Error | null = null
let pending = false
// Typed as a plain function: vitest 5's `Mock` type isn't callable under tsc (I1).
const mutation = (spy: (vars: unknown) => unknown) => ({
  isPending: pending,
  mutate: (vars: unknown, options?: { onError?: (error: Error) => void }) => {
    spy(vars)
    if (failWith !== null) options?.onError?.(failWith)
  },
  mutateAsync: (vars: unknown) => {
    spy(vars)
    return failWith === null ? Promise.resolve({}) : Promise.reject(failWith)
  },
})
vi.mock('../../../hooks/camperships/useAidWrites', () => ({
  useAidTickPosted: () => mutation(posted),
  useAidTickAccepted: () => mutation(accepted),
  useAidUndoPosted: () => mutation(undo),
  useAidRound3Decision: () => mutation(decide),
}))

beforeEach(() => {
  for (const spy of [posted, accepted, undo, decide]) spy.mockReset()
  failWith = null
  pending = false
})

const emma = householdRequest(ROW_EMMA)
const samuel = householdRequest(ROW_SAMUEL)
const lineOf = (request: typeof emma, round = 1) => {
  const line = roundLines(request).find((l) => l.round === round)
  if (line === undefined) throw new Error(`no round ${String(round)} line`)
  return line
}

describe('RoundNextAction (D51; Decision 22)', () => {
  it('names what the tick locks to the cent, as it is checked against CampMinder', async () => {
    const [r1] = ROW_EMMA.rounds
    const cents = householdRequest({
      ...ROW_EMMA,
      rounds: r1 === undefined ? [] : [{ ...r1, decided: 864.72 }],
    })
    render(<RoundNextAction request={cents} line={lineOf(cents)} year={2027} canApprove={false} />)
    await userEvent.click(screen.getByRole('button', { name: 'Mark Posted · locks $864.72' }))
    expect(posted).toHaveBeenCalledWith({
      year: 2027,
      body: { rows: [{ request_id: 'reqemma00000001', round: 1, amount: 864.72 }] },
    })
  })

  it('marks posted at the decided amount it names', async () => {
    render(<RoundNextAction request={emma} line={lineOf(emma)} year={2027} canApprove={false} />)
    await userEvent.click(screen.getByRole('button', { name: 'Mark Posted · locks $1,420' }))
    expect(posted).toHaveBeenCalledWith({
      year: 2027,
      body: { rows: [{ request_id: 'reqemma00000001', round: 1, amount: 1420 }] },
    })
  })

  it("shows the server's refusal", async () => {
    failWith = new Error(
      'A decided amount moved since it was shown, so nothing was posted: check the rows and tick again'
    )
    render(<RoundNextAction request={emma} line={lineOf(emma)} year={2027} canApprove={false} />)
    await userEvent.click(screen.getByRole('button', { name: 'Mark Posted · locks $1,420' }))
    expect(
      screen.getByText(
        'A decided amount moved since it was shown, so nothing was posted: check the rows and tick again'
      )
    ).toBeInTheDocument()
  })

  // Owner ruling 10-14: the refusal sits in a nowrap cell and pushed the table past its card at 1100.
  it('lets the safety refusal wrap and caps its width, so it cannot widen the table', async () => {
    failWith = new Error('A decided amount moved since it was shown, so nothing was posted')
    render(<RoundNextAction request={emma} line={lineOf(emma)} year={2027} canApprove={false} />)
    await userEvent.click(screen.getByRole('button', { name: 'Mark Posted · locks $1,420' }))
    const words = screen.getByText(/A decided amount moved/)
    expect(words).toHaveClass('whitespace-normal')
    expect(words.className).toMatch(/\bmax-w-/)
  })

  it('lets finance refuse a Round 3 with a reason', async () => {
    const pending = householdRequest(
      gridRow({
        rounds: [
          roundOut(1, 'posted', { posted: 1420 }),
          roundOut(3, 'pending_approval', { pending_approval: 450 }),
        ],
      })
    )
    render(<RoundNextAction request={pending} line={lineOf(pending, 3)} year={2027} canApprove />)
    await userEvent.click(screen.getByRole('button', { name: 'Refuse…' }))
    expect(screen.getByText('Refusing Round 3 · $450')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Why refuse'), 'Over the reserve{Enter}')
    expect(decide).toHaveBeenCalledWith({
      requestId: 'reqemma00000001',
      body: { approve: false, amount: 450, note: 'Over the reserve' },
    })
  })

  // Owner Rev 3 wording ruling (10-10): the refusal reads "Say why you're refusing", the approval
  // keeps "<label> is required".
  it("refuses an empty Refuse with 'Say why you're refusing'", async () => {
    const pending = householdRequest(
      gridRow({
        rounds: [
          roundOut(1, 'posted', { posted: 1420 }),
          roundOut(3, 'pending_approval', { pending_approval: 450 }),
        ],
      })
    )
    render(<RoundNextAction request={pending} line={lineOf(pending, 3)} year={2027} canApprove />)
    await userEvent.click(screen.getByRole('button', { name: 'Refuse…' }))
    await userEvent.click(screen.getByRole('button', { name: 'Refuse' }))
    expect(screen.getByText("Say why you're refusing")).toBeInTheDocument()
    expect(decide).not.toHaveBeenCalled()
  })

  describe('where Mark Posted is hidden (D162)', () => {
    const MARK = { name: /Mark Posted/ }
    const untickedFor = (mark_posted: boolean): ApiAidUnticked => ({
      round: 1,
      code: mark_posted ? 'short_posting' : 'on_hold',
      label: mark_posted ? 'Short posting' : 'On hold',
      message: 'Why it is not ticked',
      mark_posted,
    })

    it('keeps the hand tick on an ordinary needs-offer round', () => {
      const request = householdRequest(
        gridRow({ rounds: [roundOut(1, 'needs_offer', { decided: 1420 })] })
      )
      render(
        <RoundNextAction request={request} line={lineOf(request)} year={2027} canApprove={false} />
      )
      expect(screen.getByRole('button', { name: 'Mark Posted · locks $1,420' })).toBeInTheDocument()
    })

    it('hides it on a round whose CampMinder check is pending (C1)', () => {
      const request = householdRequest(
        gridRow({ rounds: [roundOut(1, 'needs_offer', { decided: 1420, cm_pending: true })] })
      )
      render(
        <RoundNextAction request={request} line={lineOf(request)} year={2027} canApprove={false} />
      )
      expect(screen.queryByRole('button', MARK)).toBeNull()
    })

    it('hides it where the server says the round cannot be hand-ticked (mark_posted false)', () => {
      const request = householdRequest(
        gridRow({
          rounds: [roundOut(1, 'needs_offer', { decided: 1420 })],
          unticked: [untickedFor(false)],
        })
      )
      render(
        <RoundNextAction request={request} line={lineOf(request)} year={2027} canApprove={false} />
      )
      expect(screen.queryByRole('button', MARK)).toBeNull()
    })

    it('shows it where the server says the round can be hand-ticked (mark_posted true)', () => {
      const request = householdRequest(
        gridRow({
          rounds: [roundOut(1, 'needs_offer', { decided: 1420 })],
          unticked: [untickedFor(true)],
        })
      )
      render(
        <RoundNextAction request={request} line={lineOf(request)} year={2027} canApprove={false} />
      )
      expect(screen.getByRole('button', { name: 'Mark Posted · locks $1,420' })).toBeInTheDocument()
    })
  })

  it('shows nothing for a posted round', () => {
    const { container } = render(
      <RoundNextAction request={samuel} line={lineOf(samuel)} year={2027} canApprove />
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('lets finance approve or refuse a Round 3 with a note, and tells the registrar it waits (D79)', async () => {
    const pending = householdRequest(
      gridRow({
        rounds: [
          roundOut(1, 'posted', { posted: 1420 }),
          roundOut(3, 'pending_approval', { pending_approval: 450 }),
        ],
      })
    )
    const { unmount } = render(
      <RoundNextAction request={pending} line={lineOf(pending, 3)} year={2027} canApprove={false} />
    )
    expect(screen.getByText('Pending finance approval')).toBeInTheDocument()
    unmount()
    render(<RoundNextAction request={pending} line={lineOf(pending, 3)} year={2027} canApprove />)
    await userEvent.click(screen.getByRole('button', { name: 'Approve…' }))
    await userEvent.type(screen.getByLabelText('Approval note'), 'Within the reserve{Enter}')
    expect(decide).toHaveBeenCalledWith({
      requestId: 'reqemma00000001',
      body: { approve: true, amount: 450, note: 'Within the reserve' },
    })
  })

  // The form decides the amount it opened on. A refresh while it is open moves nothing: the head and
  // the send keep the amount finance read, and the server refuses it if that amount has moved.
  const atAmount = (amount: number) =>
    householdRequest(
      gridRow({
        rounds: [
          roundOut(1, 'posted', { posted: 1420 }),
          roundOut(3, 'pending_approval', { pending_approval: amount }),
        ],
      })
    )

  it('keeps the amount a Round 3 decision opened on when the line refreshes under it', async () => {
    const shown = atAmount(450)
    const { rerender } = render(
      <RoundNextAction request={shown} line={lineOf(shown, 3)} year={2027} canApprove />
    )
    await userEvent.click(screen.getByRole('button', { name: 'Approve…' }))
    expect(screen.getByText('Approving Round 3 · $450')).toBeInTheDocument()
    const rekeyed = atAmount(900)
    rerender(<RoundNextAction request={rekeyed} line={lineOf(rekeyed, 3)} year={2027} canApprove />)
    expect(screen.getByText('Approving Round 3 · $450')).toBeInTheDocument()
    expect(screen.queryByText('Approving Round 3 · $900')).not.toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Approval note'), 'Within the reserve{Enter}')
    expect(decide).toHaveBeenLastCalledWith({
      requestId: 'reqemma00000001',
      body: { approve: true, amount: 450, note: 'Within the reserve' },
    })
  })

  // A re-key since is a 409 in the words every other moved-under-you Camperships write uses. The form
  // stays open, and its head moves to the amount the 409 names only together with that sentence, so
  // the next Enter decides an amount finance has been shown.
  it('moves a Round 3 decision to the amount its 409 names, beside the refusal', async () => {
    const shown = atAmount(450)
    render(<RoundNextAction request={shown} line={lineOf(shown, 3)} year={2027} canApprove />)
    const moved = new AidWriteError('Someone else changed this; reload and try again', 409)
    moved.rows = [{ request_id: 'reqemma00000001', round: 3, confirmed: 450, decided_now: 900 }]
    failWith = moved
    await userEvent.click(screen.getByRole('button', { name: 'Refuse…' }))
    await userEvent.type(screen.getByLabelText('Why refuse'), 'Over the reserve{Enter}')
    expect(
      await screen.findByText('Someone else changed this; reload and try again')
    ).toBeInTheDocument()
    expect(screen.getByText('Refusing Round 3 · $900')).toBeInTheDocument()
    expect(screen.queryByText('Refusing Round 3 · $450')).not.toBeInTheDocument()
    expect(decide).toHaveBeenLastCalledWith({
      requestId: 'reqemma00000001',
      body: { approve: false, amount: 450, note: 'Over the reserve' },
    })
    failWith = null
    await userEvent.click(screen.getByRole('button', { name: 'Refuse' }))
    expect(decide).toHaveBeenLastCalledWith({
      requestId: 'reqemma00000001',
      body: { approve: false, amount: 900, note: 'Over the reserve' },
    })
  })

  it('disables Mark posted while its write is pending', () => {
    pending = true
    render(<RoundNextAction request={emma} line={lineOf(emma)} year={2027} canApprove={false} />)
    expect(screen.getByRole('button', { name: 'Mark Posted · locks $1,420' })).toBeDisabled()
  })

  it('closes the Round 3 form after a successful decision', async () => {
    const pendingRound = householdRequest(
      gridRow({
        rounds: [
          roundOut(1, 'posted', { posted: 1420 }),
          roundOut(3, 'pending_approval', { pending_approval: 450 }),
        ],
      })
    )
    render(
      <RoundNextAction
        request={pendingRound}
        line={lineOf(pendingRound, 3)}
        year={2027}
        canApprove
      />
    )
    await userEvent.click(screen.getByRole('button', { name: 'Approve…' }))
    await userEvent.type(screen.getByLabelText('Approval note'), 'Within the reserve{Enter}')
    await waitFor(() => expect(screen.queryByLabelText('Approval note')).not.toBeInTheDocument())
  })

  // A withheld round's decided_now is what the tick WOULD lock, so refresh-and-tick-again loops:
  // the refusal offers the amount itself (#2981).
  describe('Mark Posted at the amount the server named (#2981)', () => {
    const moved = (decidedNow: number | null) => {
      const error = new AidWriteError('Decided amounts moved since they were shown', 409)
      error.rows = [
        { request_id: 'reqemma00000001', round: 1, confirmed: 1420, decided_now: decidedNow },
      ]
      return error
    }

    it('re-sends the round at decided_now and the offer goes away, with no second 409 needed', async () => {
      failWith = moved(1500)
      render(<RoundNextAction request={emma} line={lineOf(emma)} year={2027} canApprove={false} />)
      await userEvent.click(screen.getByRole('button', { name: 'Mark Posted · locks $1,420' }))
      failWith = null
      await userEvent.click(screen.getByRole('button', { name: 'Mark Posted at $1,500' }))
      expect(posted).toHaveBeenCalledTimes(2)
      expect(posted).toHaveBeenLastCalledWith({
        year: 2027,
        body: { rows: [{ request_id: 'reqemma00000001', round: 1, amount: 1500 }] },
      })
      expect(screen.queryByRole('button', { name: /Mark Posted at/ })).not.toBeInTheDocument()
      expect(screen.queryByText(/moved since/)).not.toBeInTheDocument()
    })

    it('offers nothing when decided_now is null or equals the decided amount', async () => {
      failWith = moved(null)
      const { unmount } = render(
        <RoundNextAction request={emma} line={lineOf(emma)} year={2027} canApprove={false} />
      )
      await userEvent.click(screen.getByRole('button', { name: 'Mark Posted · locks $1,420' }))
      expect(screen.getByText(/Decided amounts moved/)).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Mark Posted at/ })).not.toBeInTheDocument()
      unmount()
      failWith = moved(1420)
      render(<RoundNextAction request={emma} line={lineOf(emma)} year={2027} canApprove={false} />)
      await userEvent.click(screen.getByRole('button', { name: 'Mark Posted · locks $1,420' }))
      expect(screen.queryByRole('button', { name: /Mark Posted at/ })).not.toBeInTheDocument()
    })
  })

  it('clears a Mark posted refusal when the line changes under it', async () => {
    failWith = new Error('A decided amount moved since it was shown, so nothing was posted')
    const { rerender } = render(
      <RoundNextAction request={emma} line={lineOf(emma)} year={2027} canApprove={false} />
    )
    await userEvent.click(screen.getByRole('button', { name: 'Mark Posted · locks $1,420' }))
    expect(screen.getByText(/A decided amount moved/)).toBeInTheDocument()
    const postedRow = householdRequest(
      gridRow({ rounds: [roundOut(1, 'posted', { posted: 1420, decided: 1420 })] })
    )
    rerender(
      <RoundNextAction
        request={postedRow}
        line={lineOf(postedRow)}
        year={2027}
        canApprove={false}
      />
    )
    rerender(<RoundNextAction request={emma} line={lineOf(emma)} year={2027} canApprove={false} />)
    expect(screen.queryByText(/A decided amount moved/)).not.toBeInTheDocument()
  })

  it('offers no Mark posted on a round whose earlier round is not posted yet', () => {
    const two = householdRequest(
      gridRow({
        rounds: [
          roundOut(1, 'needs_offer', { decided: 1420 }),
          roundOut(2, 'needs_offer', { decided: 300 }),
        ],
      })
    )
    render(<RoundNextAction request={two} line={lineOf(two, 2)} year={2027} canApprove={false} />)
    expect(screen.queryByRole('button', { name: /Mark Posted/ })).not.toBeInTheDocument()
    expect(screen.getByText('after Round 1 is posted')).toBeInTheDocument()
  })
})

describe('RoundChecklist (§5.2; D47)', () => {
  // Owner rule: a checkbox that cannot be clicked looks greyed out, muted box and label. The browser greys its own box.
  it('greys out a disabled box and its label', () => {
    render(<RoundChecklist request={emma} line={lineOf(emma)} year={2027} />)
    const off = screen.getByRole('checkbox', { name: 'Accepted' })
    expect(off).toBeDisabled()
    expect(off.closest('label')).toHaveClass(
      'has-[:disabled]:cursor-not-allowed',
      'has-[:disabled]:text-muted-foreground'
    )
    expect(off).toHaveClass('disabled:cursor-not-allowed')
    expect(off).not.toHaveClass('disabled:cursor-default')
  })

  // B22 (ruled 10-04 late): since D162 the overnight tick is the normal path, and it never re-marks a
  // round unmarked by hand; the undo says so before it is sent.
  it('warns that the overnight sync will not re-mark the round, and where it will show', async () => {
    render(<RoundChecklist request={samuel} line={lineOf(samuel)} year={2027} />)
    await userEvent.click(screen.getByRole('checkbox', { name: /^Posted/ }))
    expect(
      screen.getByText(
        'The overnight sync won\'t mark it posted again: it will show in Not reconciled as "Unmarked by hand".'
      )
    ).toBeInTheDocument()
  })

  it('asks why before undoing a Posted tick, then undoes it', async () => {
    render(<RoundChecklist request={samuel} line={lineOf(samuel)} year={2027} />)
    await userEvent.click(screen.getByRole('checkbox', { name: /^Posted/ }))
    // B22 (owner, sitting B): the form says it is for a tick made by mistake, and nothing about amounts standing.
    expect(screen.getByText('For a box checked by mistake.')).toBeInTheDocument()
    expect(screen.queryByText(/A posted amount stands/)).not.toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Why undo Posted'), 'Ticked the wrong family{Enter}')
    expect(undo).toHaveBeenCalledWith({
      year: 2027,
      body: { request_id: 'reqsamuel000005', round: 1, reason: 'Ticked the wrong family' },
    })
  })

  it('ticks Accepted on a posted round, and keeps it off until the round is posted', async () => {
    render(<RoundChecklist request={samuel} line={lineOf(samuel)} year={2027} />)
    await userEvent.click(screen.getByRole('checkbox', { name: 'Accepted' }))
    expect(accepted).toHaveBeenCalledWith({
      year: 2027,
      body: { rows: [{ request_id: 'reqsamuel000005', round: 1 }], accepted: true },
    })
  })

  // The server refuses both on a loaded round (LOADED in decisions/rounds.py): the card says read-only, so they are off.
  it.each(['reproduced', 'campminder_only'])(
    'offers neither box on a round loaded from past records (%s), ticked or not',
    (lock_source) => {
      const loaded = (accepted: boolean) =>
        householdRequest(
          gridRow({
            rounds: [
              roundOut(1, 'posted', {
                posted: 900,
                posted_on: '2026-03-09',
                accepted,
                lock_source,
              }),
            ],
          })
        )
      for (const request of [loaded(false), loaded(true)]) {
        const { unmount } = render(
          <RoundChecklist request={request} line={lineOf(request)} year={2026} />
        )
        expect(screen.getByRole('checkbox', { name: /^Posted/ })).toBeDisabled()
        expect(screen.getByRole('checkbox', { name: 'Accepted' })).toBeDisabled()
        unmount()
      }
    }
  )

  it('offers neither box on a round not yet posted: Mark posted is the way', () => {
    render(<RoundChecklist request={emma} line={lineOf(emma)} year={2027} />)
    expect(screen.getByRole('checkbox', { name: /^Posted/ })).toBeDisabled()
    expect(screen.getByRole('checkbox', { name: 'Accepted' })).toBeDisabled()
  })

  // P1 (owner, sitting B): the grid's acceptedTarget offers Accepted on a C1 round (in CampMinder in
  // full, tonight's tick posts it); the household page offers it too.
  it('offers Accepted on a C1 (cm_pending) round and sends the write', async () => {
    const c1 = householdRequest(
      gridRow({
        rounds: [roundOut(1, 'needs_offer', { decided: 900, cm_pending: true })],
      })
    )
    render(<RoundChecklist request={c1} line={lineOf(c1)} year={2027} />)
    expect(screen.getByRole('checkbox', { name: /^Posted/ })).toBeDisabled()
    const box = screen.getByRole('checkbox', { name: 'Accepted' })
    expect(box).toBeEnabled()
    await userEvent.click(box)
    expect(accepted).toHaveBeenCalledWith({
      year: 2027,
      body: { rows: [{ request_id: c1.row.request_id, round: 1 }], accepted: true },
    })
  })

  it('keeps the Posted box ticked on a CampMinder-reversed round', () => {
    const reversed = householdRequest(
      gridRow({
        rounds: [
          roundOut(1, 'posted', { posted: 1800, posted_on: '2027-03-09', clawed_back: true }),
        ],
      })
    )
    render(<RoundChecklist request={reversed} line={lineOf(reversed)} year={2027} />)
    expect(screen.getByRole('checkbox', { name: /^Posted/ })).toBeChecked()
  })

  it("shows the server's refusal of an undo and keeps the form", async () => {
    failWith = new Error('Untick Accepted on Round 1 first')
    render(<RoundChecklist request={samuel} line={lineOf(samuel)} year={2027} />)
    await userEvent.click(screen.getByRole('checkbox', { name: /^Posted/ }))
    await userEvent.type(screen.getByLabelText('Why undo Posted'), 'Ticked the wrong family{Enter}')
    expect(await screen.findByText('Untick Accepted on Round 1 first')).toBeInTheDocument()
    expect(screen.getByLabelText('Why undo Posted')).toHaveValue('Ticked the wrong family')
  })

  it('shows an Accepted refusal once and clears it on the next try', async () => {
    failWith = new Error('reqsamuel000005: Round 1 is not posted')
    render(<RoundChecklist request={samuel} line={lineOf(samuel)} year={2027} />)
    await userEvent.click(screen.getByRole('checkbox', { name: 'Accepted' }))
    expect(screen.getAllByText('reqsamuel000005: Round 1 is not posted')).toHaveLength(1)
    failWith = null
    await userEvent.click(screen.getByRole('checkbox', { name: 'Accepted' }))
    expect(screen.queryByText('reqsamuel000005: Round 1 is not posted')).not.toBeInTheDocument()
  })

  it('says only "a box checked by mistake" on a reversed round', async () => {
    const reversed = householdRequest(
      gridRow({
        rounds: [
          roundOut(1, 'posted', { posted: 1800, posted_on: '2027-03-09', clawed_back: true }),
        ],
      })
    )
    render(<RoundChecklist request={reversed} line={lineOf(reversed)} year={2027} />)
    await userEvent.click(screen.getByRole('checkbox', { name: /^Posted/ }))
    expect(screen.getByText('For a box checked by mistake.')).toBeInTheDocument()
    expect(screen.queryByText(/A posted amount stands/)).not.toBeInTheDocument()
  })

  // Owner 2026-12-06 (OD-27, UB-3020-0) restored the line the 2026-10-05 call had dropped: the server names
  // what Undo Posted returns the round to (`undo_to`, on today's rules), and the form says so under the hint.
  it.each([
    ['a posted round', false],
    ['a reversed round', true],
  ])(
    'says "Undoing returns Round N to today\'s $X" under the hint on %s when the server names one',
    async (_label, clawedBack) => {
      const moved = householdRequest(
        gridRow({
          rounds: [
            roundOut(1, 'posted', {
              decided: 1800,
              posted: 1800,
              undo_to: 1600,
              posted_on: '2027-03-09',
              clawed_back: clawedBack,
            }),
          ],
        })
      )
      render(<RoundChecklist request={moved} line={lineOf(moved)} year={2027} />)
      await userEvent.click(screen.getByRole('checkbox', { name: /^Posted/ }))
      expect(screen.getByText('For a box checked by mistake.')).toBeInTheDocument()
      expect(screen.getByText("Undoing returns Round 1 to today's $1,600.")).toBeInTheDocument()
    }
  )

  it('names the figure even when it equals the locked amount', async () => {
    const same = householdRequest(
      gridRow({
        rounds: [roundOut(1, 'posted', { posted: 1800, undo_to: 1800, posted_on: '2027-03-09' })],
      })
    )
    render(<RoundChecklist request={same} line={lineOf(same)} year={2027} />)
    await userEvent.click(screen.getByRole('checkbox', { name: /^Posted/ }))
    expect(screen.getByText("Undoing returns Round 1 to today's $1,800.")).toBeInTheDocument()
  })

  it('says nothing about a figure when the server names none (a held round, a refused undo)', async () => {
    const none = householdRequest(
      gridRow({
        rounds: [roundOut(1, 'posted', { posted: 1800, undo_to: null, posted_on: '2027-03-09' })],
      })
    )
    render(<RoundChecklist request={none} line={lineOf(none)} year={2027} />)
    await userEvent.click(screen.getByRole('checkbox', { name: /^Posted/ }))
    expect(screen.getByText('For a box checked by mistake.')).toBeInTheDocument()
    expect(screen.queryByText(/Undoing returns/)).not.toBeInTheDocument()
  })

  // Ruled 2026-10-05: the grid never offers Accepted on a reversed round (ticks.ts acceptedTarget),
  // so neither does the household page; unticking one already accepted stays open.
  describe('Accepted on a reversed round', () => {
    const reversedRound = (accepted: boolean) =>
      householdRequest(
        gridRow({
          rounds: [
            roundOut(1, 'posted', {
              posted: 1800,
              posted_on: '2027-03-09',
              clawed_back: true,
              accepted,
            }),
          ],
        })
      )

    it('disables Accepted with a reason when the round is reversed and not accepted', () => {
      const reversed = reversedRound(false)
      render(<RoundChecklist request={reversed} line={lineOf(reversed)} year={2027} />)
      expect(screen.getByRole('checkbox', { name: 'Accepted' })).toBeDisabled()
      expect(screen.getByText('Reversed: nothing to accept')).toBeInTheDocument()
    })

    it('keeps Accepted enabled, with no reason, on a normal posted round', () => {
      render(<RoundChecklist request={samuel} line={lineOf(samuel)} year={2027} />)
      expect(screen.getByRole('checkbox', { name: 'Accepted' })).toBeEnabled()
      expect(screen.queryByText('Reversed: nothing to accept')).not.toBeInTheDocument()
    })

    it('still lets an already-accepted reversed round be unticked', async () => {
      const reversed = reversedRound(true)
      render(<RoundChecklist request={reversed} line={lineOf(reversed)} year={2027} />)
      expect(screen.getByRole('checkbox', { name: 'Accepted' })).toBeEnabled()
      expect(screen.queryByText('Reversed: nothing to accept')).not.toBeInTheDocument()
      await userEvent.click(screen.getByRole('checkbox', { name: 'Accepted' }))
      expect(accepted).toHaveBeenCalledWith({
        year: 2027,
        body: { rows: [{ request_id: reversed.row.request_id, round: 1 }], accepted: false },
      })
    })
  })

  it('lets the Accepted refusal wrap and caps its width, so it cannot widen the table', async () => {
    failWith = new Error('Accepted needs the round posted first, and this one is not')
    render(<RoundChecklist request={samuel} line={lineOf(samuel)} year={2027} />)
    await userEvent.click(screen.getByRole('checkbox', { name: 'Accepted' }))
    const words = screen.getByText(/Accepted needs the round posted/)
    expect(words).toHaveClass('whitespace-normal')
    expect(words.className).toMatch(/\bmax-w-/)
  })

  it('disables Accepted while its write is pending', () => {
    pending = true
    render(<RoundChecklist request={samuel} line={lineOf(samuel)} year={2027} />)
    expect(screen.getByRole('checkbox', { name: 'Accepted' })).toBeDisabled()
  })

  it('closes the undo form after a successful undo', async () => {
    render(<RoundChecklist request={samuel} line={lineOf(samuel)} year={2027} />)
    await userEvent.click(screen.getByRole('checkbox', { name: /^Posted/ }))
    await userEvent.type(screen.getByLabelText('Why undo Posted'), 'Ticked the wrong family{Enter}')
    await waitFor(() => expect(screen.queryByLabelText('Why undo Posted')).not.toBeInTheDocument())
  })
})

describe('a request cancelled in Kindred takes no tick (the server refuses it: reopen first)', () => {
  const cancelled = (rounds: Array<ReturnType<typeof roundOut>>) =>
    householdRequest(
      gridRow({
        rounds,
        cancellation: { by: 'kindred', on: '2027-06-02', reason: 'medical', note: '' },
      })
    )

  it('offers no Mark posted, and says to reopen first', () => {
    const request = cancelled([roundOut(1, 'needs_offer', { ask: 1500, decided: 900 })])
    render(<RoundNextAction request={request} line={lineOf(request)} year={2027} canApprove />)
    expect(screen.queryByRole('button', { name: /Mark Posted/ })).toBeNull()
    expect(screen.getByText('Cancelled in the dashboard: reopen it first')).toBeInTheDocument()
  })

  it('offers no Approve or Refuse on a pending Round 3', () => {
    const request = cancelled([
      roundOut(1, 'posted', { posted: 1420 }),
      roundOut(3, 'pending_approval', { pending_approval: 450 }),
    ])
    render(<RoundNextAction request={request} line={lineOf(request, 3)} year={2027} canApprove />)
    expect(screen.queryByRole('button', { name: 'Approve…' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Refuse…' })).toBeNull()
  })

  it('disables Accepted on a posted round not yet accepted', () => {
    const request = cancelled([roundOut(1, 'posted', { posted: 900, decided: 900 })])
    render(<RoundChecklist request={request} line={lineOf(request)} year={2027} />)
    expect(screen.getByRole('checkbox', { name: 'Accepted' })).toBeDisabled()
  })

  it('still lets an accepted round be unticked, sending accepted: false', async () => {
    const request = cancelled([
      roundOut(1, 'posted', { posted: 900, decided: 900, accepted: true }),
    ])
    render(<RoundChecklist request={request} line={lineOf(request)} year={2027} />)
    const box = screen.getByRole('checkbox', { name: 'Accepted' })
    expect(box).toBeEnabled()
    await userEvent.click(box)
    expect(accepted).toHaveBeenCalledWith({
      year: 2027,
      body: { rows: [{ request_id: request.row.request_id, round: 1 }], accepted: false },
    })
  })
})

// B35 (owner ruling 10-05): ANY cancelled request takes no money write, CampMinder's as well.
describe('a request cancelled in CampMinder takes no money write either (B35)', () => {
  const cancelled = (rounds: Array<ReturnType<typeof roundOut>>) =>
    householdRequest(
      gridRow({
        rounds,
        cancellation: { by: 'campminder', on: '2027-06-02', reason: null, note: '' },
      })
    )

  it('offers no Mark Posted, and says it was cancelled in CampMinder', () => {
    const request = cancelled([roundOut(1, 'needs_offer', { ask: 1500, decided: 900 })])
    render(<RoundNextAction request={request} line={lineOf(request)} year={2027} canApprove />)
    expect(screen.queryByRole('button', { name: /Mark Posted/ })).toBeNull()
    expect(screen.getByText('Cancelled in CampMinder')).toBeInTheDocument()
  })

  it('offers no Approve or Refuse on a pending Round 3', () => {
    const request = cancelled([
      roundOut(1, 'posted', { posted: 1420 }),
      roundOut(3, 'pending_approval', { pending_approval: 450 }),
    ])
    render(<RoundNextAction request={request} line={lineOf(request, 3)} year={2027} canApprove />)
    expect(screen.queryByRole('button', { name: 'Approve…' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Refuse…' })).toBeNull()
    expect(screen.getByText('Cancelled in CampMinder')).toBeInTheDocument()
  })

  it('disables Accepted on a posted round not yet accepted (#3023)', () => {
    const request = cancelled([roundOut(1, 'posted', { posted: 900, decided: 900 })])
    render(<RoundChecklist request={request} line={lineOf(request)} year={2027} />)
    expect(screen.getByRole('checkbox', { name: 'Accepted' })).toBeDisabled()
  })

  it('still lets an accepted round be unchecked, sending accepted: false', async () => {
    const request = cancelled([
      roundOut(1, 'posted', { posted: 900, decided: 900, accepted: true }),
    ])
    render(<RoundChecklist request={request} line={lineOf(request)} year={2027} />)
    const box = screen.getByRole('checkbox', { name: 'Accepted' })
    expect(box).toBeEnabled()
    await userEvent.click(box)
    expect(accepted).toHaveBeenCalledWith({
      year: 2027,
      body: { rows: [{ request_id: request.row.request_id, round: 1 }], accepted: false },
    })
  })
})

describe('while the card has a money editor open (editing)', () => {
  it('hides Mark posted, and says to save or close the edit first', () => {
    render(
      <RoundNextAction request={emma} line={lineOf(emma)} year={2027} canApprove={false} editing />
    )
    expect(screen.queryByRole('button', { name: /Mark Posted/ })).toBeNull()
    expect(screen.getByText('save or close the edit first')).toBeInTheDocument()
  })

  it('disables the Posted undo and the Accepted box', () => {
    render(<RoundChecklist request={samuel} line={lineOf(samuel)} year={2027} editing />)
    expect(screen.getByRole('checkbox', { name: /^Posted/ })).toBeDisabled()
    expect(screen.getByRole('checkbox', { name: 'Accepted' })).toBeDisabled()
  })
})
