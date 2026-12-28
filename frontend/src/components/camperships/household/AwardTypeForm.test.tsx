import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { aidPicked, chooseAid } from '../../../test/aidPicker'
import { gridRow } from '../requests/gridFixtures'
import { AwardTypeForm } from './AwardTypeForm'
import { householdPage, householdRequest } from './householdFixtures'

const send = vi.fn()
vi.mock('../../../hooks/camperships/useAidWrites', () => ({
  useAidAwardType: () => ({
    isPending: false,
    error: null,
    mutateAsync: (vars: unknown) => {
      send(vars)
      return Promise.resolve({})
    },
  }),
}))

const asked = vi.fn()
vi.mock('../../../hooks/camperships/useAidAwardTypePreview', () => ({
  useAidAwardTypePreview: (requestId: string, typeKey: string | null) => {
    asked(requestId, typeKey)
    return {
      isPending: false,
      error: null,
      data:
        typeKey === 'unpriced_type'
          ? { round1_before: null, round1_after: null, label: 'Unpriced type' }
          : typeKey === 'full_cost_type'
            ? {
                round1_before: 450,
                round1_after: 1600,
                label: 'Full-cost type',
                extra_amount: 100,
                cost: 6800,
                outside_grants: 5300,
                allows_appeal: false,
                counts_toward_budget: true,
              }
            : { round1_before: 450, round1_after: 450, label: null },
    }
  },
}))

const TYPES = [
  {
    key: 'full_cost_type',
    label: 'Full-cost type',
    extra_amount: 100,
    allows_appeal: false,
    counts_toward_budget: true,
  },
]
const done = vi.fn()

beforeEach(() => {
  send.mockReset()
  done.mockReset()
  asked.mockReset()
})

function renderForm(over: Parameters<typeof gridRow>[0] = {}) {
  render(
    <AwardTypeForm
      request={householdRequest(gridRow(over))}
      page={householdPage({ award_types: TYPES })}
      onDone={done}
    />
  )
}

describe('AwardTypeForm', () => {
  it('offers Normal tables and the rules’ types, by their labels from data, opening on Normal tables', async () => {
    renderForm()
    expect(aidPicked('Award type')).toBe('Normal tables')
    await userEvent.click(screen.getByRole('button', { name: /^Award type: / }))
    expect(screen.getAllByRole('option').map((o) => o.textContent.replace('✓', ''))).toEqual([
      'Normal tables',
      'Full-cost type',
    ])
  })

  it('says what saving does, from the pricing path: "If you save: Round 1 becomes $1,600, was $450"', async () => {
    renderForm()
    await chooseAid('Award type', 'Full-cost type')
    expect(screen.getByTestId('award-type-lead')).toHaveTextContent(
      'If you save: Round 1 becomes $1,600, was $450'
    )
    expect(asked).toHaveBeenLastCalledWith('reqemma00000001', 'full_cost_type')
  })

  it('says Round 1 cannot be priced yet when the preview has no price', async () => {
    render(
      <AwardTypeForm
        request={householdRequest(gridRow())}
        page={householdPage({
          award_types: [
            ...TYPES,
            {
              key: 'unpriced_type',
              label: 'Unpriced type',
              extra_amount: 0,
              allows_appeal: false,
              counts_toward_budget: true,
            },
          ],
        })}
        onDone={done}
      />
    )
    await chooseAid('Award type', 'Unpriced type')
    expect(screen.getByTestId('award-type-lead')).toHaveTextContent(
      "If you save: Round 1 can't be priced yet"
    )
  })

  it('saves the picked type with its note', async () => {
    renderForm()
    await chooseAid('Award type', 'Full-cost type')
    await userEvent.type(screen.getByLabelText('Note'), 'On the partner’s list')
    await userEvent.click(screen.getByRole('button', { name: 'Save the Award Type' }))
    expect(send).toHaveBeenCalledWith({
      requestId: 'reqemma00000001',
      body: { type_key: 'full_cost_type', note: 'On the partner’s list' },
    })
    expect(done).toHaveBeenCalled()
  })

  it('needs a note', async () => {
    renderForm()
    await chooseAid('Award type', 'Full-cost type')
    await userEvent.click(screen.getByRole('button', { name: 'Save the Award Type' }))
    expect(send).not.toHaveBeenCalled()
    expect(screen.getByText('A note is required')).toBeInTheDocument()
  })

  it('removes a mark by picking Normal tables, sending a null type', async () => {
    renderForm({
      award_type: {
        key: 'full_cost_type',
        label: 'Full-cost type',
        kind: 'full_cost',
        extra_amount: 100,
      },
    })
    expect(aidPicked('Award type')).toBe('Full-cost type')
    await chooseAid('Award type', 'Normal tables')
    await userEvent.type(screen.getByLabelText('Note'), 'Marked the wrong camper')
    await userEvent.click(screen.getByRole('button', { name: 'Save the Award Type' }))
    expect(send).toHaveBeenCalledWith({
      requestId: 'reqemma00000001',
      body: { type_key: null, note: 'Marked the wrong camper' },
    })
  })

  it('refuses to save the type already marked', async () => {
    renderForm({
      award_type: {
        key: 'full_cost_type',
        label: 'Full-cost type',
        kind: 'full_cost',
        extra_amount: 100,
      },
    })
    await userEvent.type(screen.getByLabelText('Note'), 'Again')
    await userEvent.click(screen.getByRole('button', { name: 'Save the Award Type' }))
    expect(send).not.toHaveBeenCalled()
    expect(screen.getByText('Choose a different award type, or Back')).toBeInTheDocument()
  })
})
