import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { ApiAidGridRow } from '../../../types/api-types'
import { gridRow, roundOut, ROW_EMMA } from '../requests/gridFixtures'
import { FormsHoldActions, HoldActions, ReleasedHolds } from './HoldActions'
import { HoldBanners } from './HoldBanners'
import { householdPage, householdRequest } from './householdFixtures'

const withHold = (code: string, severity: 'hold' | 'warn' = 'hold') =>
  householdRequest(gridRow({ ...ROW_EMMA, holds: [{ code, severity, message: 'm' }] }))

const release = vi.fn()
const manual = vi.fn()
vi.mock('../../../hooks/camperships/useAidWrites', () => ({
  useAidHoldRelease: () => ({
    // A test makes one write fail with release.mockImplementationOnce(() => Promise.reject(...)).
    mutateAsync: (vars: unknown) =>
      (release(vars) as Promise<unknown> | undefined) ?? Promise.resolve({}),
  }),
  useAidManualHold: () => ({
    mutateAsync: (vars: unknown) => {
      manual(vars)
      return Promise.resolve({})
    },
  }),
}))

beforeEach(() => {
  release.mockReset()
  manual.mockReset()
})

describe('HoldActions (Decision 25)', () => {
  it('releases a releasable hold with a note', async () => {
    render(
      <HoldActions request={withHold('py_confirm_tier_change')} code="py_confirm_tier_change" />
    )
    await userEvent.click(screen.getByRole('button', { name: 'Release…' }))
    await userEvent.type(screen.getByLabelText('Release note'), 'Checked{Enter}')
    expect(release).toHaveBeenCalledWith({
      requestId: 'reqemma00000001',
      body: { code: 'py_confirm_tier_change', released: true, note: 'Checked' },
    })
  })

  it('offers the fix, and no release, for a hold only its cause clears', () => {
    render(
      <HoldActions
        request={withHold('household_income_conflict')}
        code="household_income_conflict"
      />
    )
    expect(screen.getByRole('link', { name: 'Enter the Income ↓' })).toHaveAttribute(
      'href',
      '#income'
    )
    expect(screen.queryByRole('button', { name: 'Release…' })).toBeNull()
  })

  // CS-30 D3: no release-without-attaching. The page hands the attach link in as `after` (GrantHoldFix).
  it('offers no release for a grant-before-offer hold, only the attach link it is handed', () => {
    render(
      <HoldActions
        request={withHold('grant_not_attached')}
        code="grant_not_attached"
        after={<a href="#grants">Place on a Camper ↓</a>}
      />
    )
    expect(screen.queryByRole('button', { name: 'Release…' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Place on a Camper ↓' })).toHaveAttribute(
      'href',
      '#grants'
    )
  })

  // Item 4c (owner ruling 10-05): on a revived duplicate's hold only, Release… reads Keep This
  // Request…: the same release, the same note. No Keep the Other here.
  it('offers a revived duplicate Keep This Request…, which releases its hold with the note', async () => {
    render(
      <HoldActions
        request={withHold('duplicate_survivor_withdrawn')}
        code="duplicate_survivor_withdrawn"
      />
    )
    expect(screen.queryByRole('button', { name: 'Release…' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Keep the Other/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Keep This Request…' }))
    // Its box says keeping, not releasing (main's ruling 10-05): the same write underneath.
    expect(screen.getByText('Keeping this request')).toBeInTheDocument()
    expect(screen.queryByText('Releasing the hold')).toBeNull()
    expect(screen.getByRole('button', { name: 'Keep This Request' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Release the Hold' })).toBeNull()
    await userEvent.type(screen.getByLabelText('Reason'), 'The family re-applied{Enter}')
    expect(release).toHaveBeenCalledWith({
      requestId: 'reqemma00000001',
      body: { code: 'duplicate_survivor_withdrawn', released: true, note: 'The family re-applied' },
    })
  })

  it('puts what it is handed after (the withdrawn request link) after Keep This Request…', () => {
    render(
      <HoldActions
        request={withHold('duplicate_survivor_withdrawn')}
        code="duplicate_survivor_withdrawn"
        after={<a href="#request-reqwithdrawn001">Go to the Withdrawn Request ↓</a>}
      />
    )
    const keep = screen.getByRole('button', { name: 'Keep This Request…' })
    const link = screen.getByRole('link', { name: 'Go to the Withdrawn Request ↓' })
    expect(keep.nextElementSibling).toBe(link)
  })

  // B26 (ruled 10-04 late): the banner names the three fixes; the amount is the card's own editor.
  it('names the three fixes of an above-cost hold, and links the amount to the card', () => {
    const request = householdRequest(
      gridRow({
        ...ROW_EMMA,
        rounds: [roundOut(1, 'posted', { decided: 1800, posted: 1800 }), roundOut(3, 'held')],
        holds: [{ code: 'award_above_cost', severity: 'hold', message: 'm' }],
      })
    )
    render(<HoldActions request={request} code="award_above_cost" />)
    expect(
      screen.getByText('Three fixes: the cost, the grants, or the amount.')
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Change the Amount ↓' })).toHaveAttribute(
      'href',
      '#request-reqemma00000001'
    )
    expect(screen.queryByRole('button', { name: 'Release…' })).toBeNull()
  })

  it('keeps the words but draws no amount link when the card offers no money edit', () => {
    const request = householdRequest(
      gridRow({
        ...ROW_EMMA,
        cancellation: { by: 'kindred', on: '2027-05-02', reason: 'schedule', note: '' },
        holds: [{ code: 'award_above_cost', severity: 'hold', message: 'm' }],
      })
    )
    render(<HoldActions request={request} code="award_above_cost" />)
    expect(
      screen.getByText('Three fixes: the cost, the grants, or the amount.')
    ).toBeInTheDocument()
    expect(screen.queryByRole('link')).toBeNull()
  })

  it("offers no release for a warning the server doesn't hold the award on", () => {
    render(<HoldActions request={withHold('income_missing', 'warn')} code="income_missing" />)
    expect(screen.queryByRole('button', { name: 'Release…' })).toBeNull()
  })

  it('lifts the manual hold, not releases it', async () => {
    render(<HoldActions request={withHold('manual_hold')} code="manual_hold" />)
    expect(screen.queryByRole('button', { name: 'Release…' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Lift…' }))
    await userEvent.type(screen.getByLabelText('Why lift the hold'), 'Call done{Enter}')
    expect(manual).toHaveBeenCalledWith({
      requestId: 'reqemma00000001',
      body: { held: false, note: 'Call done' },
    })
  })

  it('puts a released hold back with a note', async () => {
    const request = householdRequest({
      ...ROW_EMMA,
      released_holds: [
        {
          code: 'py_confirm_tier_change',
          note: 'ok',
          released_by: 'Emma Johnson',
          released_at: '2027-03-01T10:00:00Z',
        },
      ],
    })
    render(<ReleasedHolds request={request} />)
    await userEvent.click(screen.getByRole('button', { name: 'Put Back…' }))
    await userEvent.type(screen.getByLabelText('Why put it back'), 'Mistake{Enter}')
    expect(release).toHaveBeenCalledWith({
      requestId: 'reqemma00000001',
      body: { code: 'py_confirm_tier_change', released: false, note: 'Mistake' },
    })
  })
})

it('dates a release made in the evening by its West Coast day', () => {
  render(
    <ReleasedHolds
      request={householdRequest({
        ...ROW_EMMA,
        released_holds: [
          {
            code: 'py_confirm_tier_change',
            note: 'ok',
            released_by: 'Emma Johnson',
            released_at: '2027-03-02T01:30:00Z',
          },
        ],
      })}
    />
  )
  expect(screen.getByText(/released Mar 1 by/)).toBeInTheDocument()
})

// Owner, sitting B: a released hold's line names the person as the History tab does, never an email.
describe('a released hold names who released it', () => {
  const released = (by: string) =>
    householdRequest({
      ...ROW_EMMA,
      released_holds: [
        {
          code: 'py_confirm_tier_change',
          note: 'Checked the file',
          released_by: by,
          released_at: '2027-03-01T10:00:00Z',
        },
      ],
    })

  it("reads a sign-in as its email's first word, capitalised", () => {
    render(<ReleasedHolds request={released('emma.chen@example.org')} />)
    expect(screen.getByText(/ by Emma: Checked the file$/)).toBeInTheDocument()
    expect(screen.queryByText(/example\.org/)).toBeNull()
  })

  it('reads a sign-in the receipts name as that first name', () => {
    render(
      <ReleasedHolds
        request={released('emma.chen@example.org')}
        names={new Map([['emma.chen@example.org', 'Emmy']])}
      />
    )
    expect(screen.getByText(/ by Emmy: Checked the file$/)).toBeInTheDocument()
  })
})

describe('holds on a request that is no longer live (m2)', () => {
  const withdrawn = (over: Record<string, unknown>) =>
    householdRequest(gridRow({ ...ROW_EMMA, request_status: 'withdrawn', ...over }))

  it('offers no Release or Lift', () => {
    const request = withdrawn({
      holds: [
        { code: 'py_confirm_tier_change', severity: 'hold', message: 'm' },
        { code: 'manual_hold', severity: 'hold', message: 'm' },
      ],
    })
    render(
      <>
        <HoldActions request={request} code="py_confirm_tier_change" />
        <HoldActions request={request} code="manual_hold" />
      </>
    )
    expect(screen.queryByRole('button', { name: 'Release…' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Lift…' })).toBeNull()
  })

  it('offers no Put back', () => {
    const request = withdrawn({
      released_holds: [
        {
          code: 'py_confirm_tier_change',
          note: 'ok',
          released_by: 'Emma Johnson',
          released_at: '2027-03-01T10:00:00Z',
        },
      ],
    })
    render(<ReleasedHolds request={request} />)
    expect(screen.queryByRole('button', { name: 'Put Back…' })).toBeNull()
  })
})

// Owner ruling 10-14 (option A): each reason form opens on its own full-width line. The hold
// banner's actions sit in an ml-auto flex child and the released-hold line is a flex row, so the form's
// wrapper must take the whole line (basis-full) or the form shrinks to a 22px strip.
describe('reason forms take their own full-width line', () => {
  it.each([
    ['Lift…', 'manual_hold', 'Why lift the hold'],
    ['Release…', 'py_confirm_tier_change', 'Release note'],
    ['Keep This Request…', 'duplicate_survivor_withdrawn', 'Reason'],
  ])(
    '%s opens its form in a banner slot that takes the whole line',
    async (button, code, label) => {
      render(
        <HoldBanners
          page={householdPage({ requests: [withHold(code)] })}
          actions={(r, c) => <HoldActions request={r} code={c} />}
        />
      )
      const slot = screen.getByRole('button', { name: button }).closest('.ml-auto') as HTMLElement
      expect(slot).toHaveClass('has-[form]:basis-full')
      await userEvent.click(screen.getByRole('button', { name: button }))
      expect(slot).toContainElement(screen.getByLabelText(label))
    }
  )

  it('Put Back… opens its form on a line of its own', async () => {
    const request = householdRequest({
      ...ROW_EMMA,
      released_holds: [
        {
          code: 'py_confirm_tier_change',
          note: 'ok',
          released_by: 'Emma Johnson',
          released_at: '2027-03-01T10:00:00Z',
        },
      ],
    })
    render(<ReleasedHolds request={request} />)
    await userEvent.click(screen.getByRole('button', { name: 'Put Back…' }))
    const wrapper = screen
      .getByLabelText('Why put it back')
      .closest('[data-editor-box]')?.parentElement
    expect(wrapper).toHaveClass('basis-full')
  })
})

// NOD-FD-1 = B (owner 12-08): the one forms-disagree banner's actions. The strip is the one place a
// form is chosen (#3387), so the banner links down; Release… shows only once income is settled, and
// then releases every request in the banner.
describe('FormsHoldActions (NOD-FD-1 = B)', () => {
  type Hold = ApiAidGridRow['holds'][number]
  const answers: Hold = { code: 'household_answer_conflict', severity: 'hold', message: 'm' }
  const income: Hold = { code: 'household_income_conflict', severity: 'hold', message: 'm' }
  const camper = (id: string, name: string, holds: Hold[], over: Partial<ApiAidGridRow> = {}) =>
    householdRequest(gridRow({ ...ROW_EMMA, request_id: id, camper_name: name, holds, ...over }))

  it('while income is open: says so, links to the strip, and offers no Release', () => {
    render(
      <FormsHoldActions
        requests={[
          camper('r1', 'Ada Reyes', [income, answers]),
          camper('r2', 'Ben Reyes', [income, answers]),
        ]}
        incomeOpen
      />
    )
    expect(screen.getByText('Income must be settled before the hold clears')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Choose Which Form ↓' })).toHaveAttribute(
      'href',
      '#income'
    )
    expect(screen.queryByRole('button', { name: 'Release…' })).toBeNull()
    expect(screen.queryAllByRole('button')).toHaveLength(0)
  })

  // Owner feedback on #3460 (12-08): when the banner's words need the room, the actions give way by
  // stacking at the right (the note over the link), never by breaking the note mid-sentence.
  it('stacks at the right when squeezed, the note kept whole', () => {
    render(
      <FormsHoldActions requests={[camper('r1', 'Ada Reyes', [income, answers])]} incomeOpen />
    )
    const note = screen.getByText('Income must be settled before the hold clears')
    expect(note).toHaveClass('whitespace-nowrap')
    expect(note.parentElement).toHaveClass('flex-wrap', 'justify-end')
  })

  it('once income agrees: Release… releases every request in the banner with the one note', async () => {
    const requests = ['r1', 'r2', 'r3', 'r4'].map((id) => camper(id, `${id} Reyes`, [answers]))
    render(<FormsHoldActions requests={requests} incomeOpen={false} />)
    expect(screen.queryByText('Income must be settled before the hold clears')).toBeNull()
    expect(screen.getByRole('link', { name: 'Choose Which Form ↓' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Release…' }))
    expect(screen.getByText('Releases the hold on all 4 requests.')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Release note'), 'Called the family{Enter}')
    expect(release.mock.calls.map(([vars]) => vars)).toEqual(
      ['r1', 'r2', 'r3', 'r4'].map((requestId) => ({
        requestId,
        body: { code: 'household_answer_conflict', released: true, note: 'Called the family' },
      }))
    )
    expect(screen.queryByLabelText('Release note')).toBeNull()
  })

  it('releases only the requests that hold it: not a note, not a request no longer live', async () => {
    const requests = [
      camper('r1', 'Ada Reyes', [answers]),
      camper('r2', 'Ben Reyes', [{ ...answers, severity: 'warn' }] as Array<typeof answers>),
      camper('r3', 'Cy Reyes', [answers], { request_status: 'withdrawn' }),
    ]
    render(<FormsHoldActions requests={requests} incomeOpen={false} />)
    await userEvent.click(screen.getByRole('button', { name: 'Release…' }))
    await userEvent.type(screen.getByLabelText('Release note'), 'ok{Enter}')
    expect(release.mock.calls.map(([vars]) => (vars as { requestId: string }).requestId)).toEqual([
      'r1',
    ])
  })

  it('offers no Release when nothing in the banner holds (a note only)', () => {
    render(
      <FormsHoldActions
        requests={[
          camper('r1', 'Ada Reyes', [{ ...answers, severity: 'warn' }] as Array<typeof answers>),
        ]}
        incomeOpen={false}
      />
    )
    expect(screen.queryByRole('button', { name: 'Release…' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Choose Which Form ↓' })).toBeInTheDocument()
  })

  it('says which campers released and which did not when one write fails, and keeps the note', async () => {
    release
      .mockImplementationOnce(() => Promise.resolve({}))
      .mockImplementationOnce(() => Promise.reject(new Error('The request changed under you')))
    const requests = [camper('r1', 'Ada Reyes', [answers]), camper('r2', 'Ben Reyes', [answers])]
    render(<FormsHoldActions requests={requests} incomeOpen={false} />)
    await userEvent.click(screen.getByRole('button', { name: 'Release…' }))
    await userEvent.type(screen.getByLabelText('Release note'), 'Called{Enter}')
    expect(release).toHaveBeenCalledTimes(2)
    expect(
      screen.getByText('Released 1 of 2 requests; not for Ben Reyes: The request changed under you')
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Release note')).toHaveValue('Called')
  })

  // Review of #3460: one camper at two sessions is two requests with one name.
  it('counts requests, so one camper on both sides still reads clearly', async () => {
    release
      .mockImplementationOnce(() => Promise.resolve({}))
      .mockImplementationOnce(() => Promise.reject(new Error('Refused')))
    const requests = [camper('r1', 'Ada Reyes', [answers]), camper('r2', 'Ada Reyes', [answers])]
    render(<FormsHoldActions requests={requests} incomeOpen={false} />)
    await userEvent.click(screen.getByRole('button', { name: 'Release…' }))
    await userEvent.type(screen.getByLabelText('Release note'), 'Called{Enter}')
    expect(
      screen.getByText('Released 1 of 2 requests; not for Ada Reyes: Refused')
    ).toBeInTheDocument()
  })

  // Review of #3460: each write refetches the page, so the failed request may stop holding mid-loop.
  it('keeps the refusal on screen when the refetch drops the request that failed', async () => {
    const ada = camper('r1', 'Ada Reyes', [answers])
    const ben = camper('r2', 'Ben Reyes', [answers])
    const view = render(<FormsHoldActions requests={[ada, ben]} incomeOpen={false} />)
    release
      .mockImplementationOnce(() => Promise.resolve({}))
      .mockImplementationOnce(() => {
        // The refetch after these writes: Ada released, Ben withdrawn under the person.
        view.rerender(
          <FormsHoldActions
            requests={[camper('r2', 'Ben Reyes', [answers], { request_status: 'withdrawn' })]}
            incomeOpen={false}
          />
        )
        return Promise.reject(new Error('The request was withdrawn'))
      })
    await userEvent.click(screen.getByRole('button', { name: 'Release…' }))
    await userEvent.type(screen.getByLabelText('Release note'), 'Called{Enter}')
    expect(
      screen.getByText('Released 1 of 2 requests; not for Ben Reyes: The request was withdrawn')
    ).toBeInTheDocument()
    // Back closes it, and with nothing left to release no Release… comes back.
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.queryByLabelText('Release note')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Release…' })).toBeNull()
  })

  it('says none released when every write fails', async () => {
    release
      .mockImplementationOnce(() => Promise.reject(new Error('Refused')))
      .mockImplementationOnce(() => Promise.reject(new Error('Refused')))
    const requests = [camper('r1', 'Ada Reyes', [answers]), camper('r2', 'Ben Reyes', [answers])]
    render(<FormsHoldActions requests={requests} incomeOpen={false} />)
    await userEvent.click(screen.getByRole('button', { name: 'Release…' }))
    await userEvent.type(screen.getByLabelText('Release note'), 'Called{Enter}')
    expect(
      screen.getByText('Not released for Ada Reyes and Ben Reyes: Refused')
    ).toBeInTheDocument()
  })

  it('opens its form on a line of its own inside the banner', async () => {
    const page = householdPage({
      requests: [camper('r1', 'Ada Reyes', [answers]), camper('r2', 'Ben Reyes', [answers])],
    })
    render(
      <HoldBanners
        page={page}
        formsActions={(requests, incomeOpen) => (
          <FormsHoldActions requests={requests} incomeOpen={incomeOpen} />
        )}
      />
    )
    const slot = screen.getByRole('button', { name: 'Release…' }).closest('.ml-auto') as HTMLElement
    expect(slot).toHaveClass('has-[form]:basis-full')
    await userEvent.click(screen.getByRole('button', { name: 'Release…' }))
    expect(slot).toContainElement(screen.getByLabelText('Release note'))
  })
})
