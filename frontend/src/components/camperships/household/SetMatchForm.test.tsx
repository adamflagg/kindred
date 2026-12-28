import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { aidPicked, queryAidPicker, chooseAid } from '../../../test/aidPicker'
import { gridRow, roundOut } from '../requests/gridFixtures'
import { householdPage, householdRequest } from './householdFixtures'
import { SetMatchForm } from './SetMatchForm'

const send = vi.fn()
let answer: { written?: number; unchanged?: number } = {}
vi.mock('../../../hooks/camperships/useAidWrites', () => ({
  useAidRecordMatch: () => ({
    isPending: false,
    error: null,
    mutateAsync: (vars: unknown) => {
      send(vars)
      return Promise.resolve(answer)
    },
  }),
}))

const RIVERBEND = { key: 'riverbend_match', name: 'Riverbend Match' }
const LAKESIDE = { key: 'lakeside_match', name: 'Lakeside Match' }
const done = vi.fn()

beforeEach(() => {
  send.mockReset()
  answer = { written: 1, unchanged: 0 }
  done.mockReset()
})

function renderForm(
  funds: Array<{ key: string; name: string }>,
  over: Parameters<typeof gridRow>[0] = {}
) {
  render(
    <SetMatchForm
      request={householdRequest(gridRow(over))}
      page={householdPage({ match_funds: funds })}
      onDone={done}
    />
  )
}

describe('SetMatchForm with the standing fund', () => {
  const standing = (over: Parameters<typeof roundOut>[2] = {}) => ({
    rounds: [
      roundOut(1, 'needs_offer', {
        match_recorded: 500,
        match_fund_key: 'retired_match',
        match_recorded_fund_name: null,
        ...over,
      }),
    ],
  })

  it('removes a recorded match whose fund is no longer a match fund, labelled by its key', async () => {
    renderForm([], standing())
    expect(screen.getByLabelText('Match amount')).toHaveValue('500')
    await userEvent.clear(screen.getByLabelText('Match amount'))
    await userEvent.type(screen.getByLabelText('Match amount'), '0')
    expect(screen.getByTestId('set-match-lead')).toHaveTextContent(
      'Removes the match from retired_match'
    )
    await userEvent.type(screen.getByLabelText('Note'), 'Fund retired')
    await userEvent.click(screen.getByRole('button', { name: 'Set the Match' }))
    expect(send).toHaveBeenCalledWith({
      requestId: 'reqemma00000001',
      body: { fund_key: 'retired_match', amount: 0, note: 'Fund retired' },
    })
  })

  it('labels the removal by the fund name when it is known', async () => {
    renderForm([], standing({ match_recorded_fund_name: 'Retired Match' }))
    await userEvent.clear(screen.getByLabelText('Match amount'))
    await userEvent.type(screen.getByLabelText('Match amount'), '0')
    expect(screen.getByTestId('set-match-lead')).toHaveTextContent(
      'Removes the match from Retired Match'
    )
  })

  it('finds the standing fund by its key, never its display name', () => {
    // Another fund now carries the standing fund's old name; the key still picks the right one.
    renderForm(
      [
        { key: 'other_match', name: 'Riverbend Match' },
        { key: 'riverbend_match', name: 'Renamed Match' },
      ],
      standing({ match_fund_key: 'riverbend_match', match_recorded_fund_name: 'Riverbend Match' })
    )
    expect(aidPicked('Fund')).toBe('Renamed Match')
  })
})

describe('SetMatchForm', () => {
  it('SetMatchForm records the fund and amount', async () => {
    renderForm([RIVERBEND])
    // One match fund: no picker, the fund's name is said instead.
    expect(queryAidPicker('Fund')).toBeNull()
    expect(screen.getByTestId('set-match-lead')).toHaveTextContent('Riverbend Match')
    await userEvent.type(screen.getByLabelText('Match amount'), '$500')
    await userEvent.type(screen.getByLabelText('Note'), 'Matches the donor gift')
    await userEvent.click(screen.getByRole('button', { name: 'Set the Match' }))
    expect(send).toHaveBeenCalledWith({
      requestId: 'reqemma00000001',
      body: { fund_key: 'riverbend_match', amount: 500, note: 'Matches the donor gift' },
    })
    expect(done).toHaveBeenCalled()
  })

  it('asks which fund only when the season has more than one', async () => {
    renderForm([RIVERBEND, LAKESIDE])
    expect(aidPicked('Fund')).toBe('Choose a fund…')
    await userEvent.type(screen.getByLabelText('Match amount'), '250')
    await userEvent.type(screen.getByLabelText('Note'), 'Second fund')
    await userEvent.click(screen.getByRole('button', { name: 'Set the Match' }))
    expect(screen.getByText('Choose a fund')).toBeInTheDocument()
    expect(send).not.toHaveBeenCalled()
    await chooseAid('Fund', 'Lakeside Match')
    await userEvent.click(screen.getByRole('button', { name: 'Set the Match' }))
    expect(send).toHaveBeenCalledWith({
      requestId: 'reqemma00000001',
      body: { fund_key: 'lakeside_match', amount: 250, note: 'Second fund' },
    })
  })

  it('SetMatchForm hides with no match fund', () => {
    const { container } = render(
      <SetMatchForm
        request={householdRequest(gridRow())}
        page={householdPage({ match_funds: [] })}
        onDone={done}
      />
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('needs an amount and a note, in turn', async () => {
    renderForm([RIVERBEND])
    await userEvent.click(screen.getByRole('button', { name: 'Set the Match' }))
    expect(screen.getByText('Type the match amount')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Match amount'), 'abc')
    await userEvent.click(screen.getByRole('button', { name: 'Set the Match' }))
    expect(screen.getByText('Type the match in dollars, like 500 or 500.50')).toBeInTheDocument()
    await userEvent.clear(screen.getByLabelText('Match amount'))
    await userEvent.type(screen.getByLabelText('Match amount'), '500')
    await userEvent.click(screen.getByRole('button', { name: 'Set the Match' }))
    expect(screen.getByText('A note is required')).toBeInTheDocument()
    expect(send).not.toHaveBeenCalled()
  })

  it('opens on the match already recorded, and a 0 removes it', async () => {
    renderForm([RIVERBEND], {
      rounds: [
        roundOut(1, 'needs_offer', {
          decided: 800,
          match: 500,
          match_fund_name: 'Riverbend Match',
        }),
      ],
    })
    expect(screen.getByLabelText('Match amount')).toHaveValue('500')
    await userEvent.clear(screen.getByLabelText('Match amount'))
    await userEvent.type(screen.getByLabelText('Match amount'), '0')
    expect(screen.getByTestId('set-match-lead')).toHaveTextContent('Removes the match')
    await userEvent.type(screen.getByLabelText('Note'), 'Entered by mistake')
    await userEvent.click(screen.getByRole('button', { name: 'Set the Match' }))
    expect(send).toHaveBeenCalledWith({
      requestId: 'reqemma00000001',
      body: { fund_key: 'riverbend_match', amount: 0, note: 'Entered by mistake' },
    })
  })

  it('opens on a late match still waiting for its offer, not on "No match to remove"', async () => {
    renderForm([RIVERBEND], {
      rounds: [
        roundOut(1, 'posted', {
          decided: 800,
          posted: 800,
          match_recorded: 500,
          match_recorded_fund_name: 'Riverbend Match',
          late_match: { amount: 500, status: 'needs_offer', fund_name: 'Riverbend Match' },
        }),
      ],
    })
    expect(screen.getByLabelText('Match amount')).toHaveValue('500')
    await userEvent.clear(screen.getByLabelText('Match amount'))
    await userEvent.type(screen.getByLabelText('Match amount'), '0')
    expect(screen.getByTestId('set-match-lead')).toHaveTextContent('Removes the match')
  })

  it('opens on a match recorded on a held Round 1, which prices none', () => {
    renderForm([RIVERBEND, LAKESIDE], {
      rounds: [
        roundOut(1, 'held', {
          match_recorded: 250,
          match_recorded_fund_name: 'Lakeside Match',
          match_fund_key: 'lakeside_match',
        }),
      ],
    })
    expect(screen.getByLabelText('Match amount')).toHaveValue('250')
    expect(aidPicked('Fund')).toBe('Lakeside Match')
  })

  it('warns that a match is its own line only when it is not already inside the posted Round 1', () => {
    renderForm([RIVERBEND], {
      rounds: [roundOut(1, 'posted', { decided: 800, posted: 800 })],
    })
    expect(screen.getByText(/a match recorded now is its own line/)).toBeInTheDocument()
  })

  it('does not say a late match is its own line when the match is already in Round 1', () => {
    renderForm([RIVERBEND], {
      rounds: [
        roundOut(1, 'posted', {
          decided: 1300,
          posted: 1300,
          match: 500,
          match_fund_name: 'Riverbend Match',
        }),
      ],
    })
    expect(screen.queryByText(/a match recorded now is its own line/)).toBeNull()
  })

  // Owner 12-26 (209): the server writes nothing for the match already there, and its note went with it.
  describe('a save that would change nothing', () => {
    const save = () => userEvent.click(screen.getByRole('button', { name: 'Set the Match' }))
    const recorded = (over: Parameters<typeof roundOut>[2] = {}) => ({
      rounds: [
        roundOut(1, 'needs_offer', {
          match: 500,
          match_fund_name: 'Riverbend Match',
          match_recorded: 500,
          match_recorded_fund_name: 'Riverbend Match',
          match_fund_key: 'riverbend_match',
          ...over,
        }),
      ],
    })

    it('stays open and says the match is already that, keeping the note', async () => {
      renderForm([RIVERBEND], recorded())
      await userEvent.type(screen.getByLabelText('Note'), 'Donor confirmed')
      await save()
      expect(
        screen.getByText('The match is already $500. Change the amount, or Back.')
      ).toBeInTheDocument()
      expect(send).not.toHaveBeenCalled()
      expect(done).not.toHaveBeenCalled()
      expect(screen.getByLabelText('Note')).toHaveValue('Donor confirmed')
    })

    it('says a match with cents to the cent, as its field shows it', async () => {
      renderForm([RIVERBEND], recorded({ match: 500.5, match_recorded: 500.5 }))
      await userEvent.type(screen.getByLabelText('Note'), 'Donor confirmed')
      await save()
      expect(
        screen.getByText('The match is already $500.50. Change the amount, or Back.')
      ).toBeInTheDocument()
    })

    it('still saves the same amount from another fund', async () => {
      renderForm([RIVERBEND, LAKESIDE], recorded())
      await chooseAid('Fund', 'Lakeside Match')
      await userEvent.type(screen.getByLabelText('Note'), 'Wrong fund')
      await save()
      expect(send).toHaveBeenCalledWith({
        requestId: 'reqemma00000001',
        body: { fund_key: 'lakeside_match', amount: 500, note: 'Wrong fund' },
      })
      expect(done).toHaveBeenCalledTimes(1)
    })

    it('still saves a changed amount', async () => {
      renderForm([RIVERBEND], recorded())
      await userEvent.clear(screen.getByLabelText('Match amount'))
      await userEvent.type(screen.getByLabelText('Match amount'), '600')
      await userEvent.type(screen.getByLabelText('Note'), 'Raised')
      await save()
      expect(send).toHaveBeenCalledTimes(1)
      expect(done).toHaveBeenCalledTimes(1)
    })

    it('says there is no match to remove when 0 is typed and none stands', async () => {
      renderForm([RIVERBEND])
      await userEvent.type(screen.getByLabelText('Match amount'), '0')
      await userEvent.type(screen.getByLabelText('Note'), 'Not needed')
      await save()
      expect(
        screen.getByText('There is no match to remove. Type an amount, or Back.')
      ).toBeInTheDocument()
      expect(send).not.toHaveBeenCalled()
    })

    it('stays open when the server finds nothing changed (somebody else just set it)', async () => {
      answer = { written: 0, unchanged: 1 }
      renderForm([RIVERBEND])
      await userEvent.type(screen.getByLabelText('Match amount'), '500')
      await userEvent.type(screen.getByLabelText('Note'), 'Donor confirmed')
      await save()
      expect(
        screen.getByText('The match is already $500. Change the amount, or Back.')
      ).toBeInTheDocument()
      expect(done).not.toHaveBeenCalled()
    })
  })
})
