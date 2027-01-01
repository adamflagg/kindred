/**
 * The opened adult-form row's three panels (adult aid form mock v2, steps 14–16; K2 a): the figures with each parse
 * note beside its figure, the special circumstances and signature, then the match evidence and the responses.
 * Fictional data (adultFormFixtures).
 */
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { AdultFormPanels } from './AdultFormPanels'
import {
  ADULT_SESSIONS,
  FC4,
  GRACE,
  HANNAH,
  JORDAN,
  JORDAN_2,
  JORDAN_CHANGE,
  JORDAN_REPLACED,
  response,
  WW,
} from './adultFormFixtures'
import { sessionIndex } from './intakeModel'
import type { FormResponseOut } from './intakeTypes'
import { KIT_ROW_BTN_QUIET } from '../../../kit/tokens'
import { storeSessionNames } from '../../../test/sessionNames'

storeSessionNames()

const names = sessionIndex(ADULT_SESSIONS, 2027)
const panels = () => [...document.querySelectorAll<HTMLElement>('[data-adult-form-panels] > div')]

describe('AdultFormPanels', () => {
  it('draws three panels under a dashed amber rule: the form, its words, the match', () => {
    render(<AdultFormPanels response={response()} year={2027} names={names} />)
    expect(panels()).toHaveLength(3)
    expect(document.querySelector('[data-adult-form-panels]')?.className).toContain('border-dashed')
    expect(within(panels()[0]!).getByText('Adult aid form · Nov 5')).toBeInTheDocument()
    expect(within(panels()[1]!).getByText('Special circumstances')).toBeInTheDocument()
    expect(within(panels()[2]!).getByText('Match')).toBeInTheDocument()
    expect(within(panels()[2]!).getByText('Responses')).toBeInTheDocument()
  })

  it('lists the priced figures, then the answers that price nothing on one line', () => {
    render(<AdultFormPanels response={response()} year={2027} names={names} />)
    const left = panels()[0]!
    expect(within(left).getByText('2026 gross income')).toBeInTheDocument()
    expect(within(left).getByText('$80,000')).toBeInTheDocument()
    expect(
      within(left).getByText(
        'Also: mortgage none · rent $2,200 · student loans $250 · 0 dependents · unemployment no'
      )
    ).toBeInTheDocument()
  })

  it('K2 a: a parse note sits beside its figure, the typed words in plain ink', () => {
    render(<AdultFormPanels response={GRACE} year={2027} names={names} />)
    const note = document.querySelector('[data-figure="total_gross_income"] [data-note]')
    expect(note).toHaveTextContent('read “approx 85k” as $85,000')
    expect(note?.querySelector('[data-quoted]')).toHaveTextContent('“approx 85k”')
  })

  it('an unread figure reads unknown in amber italics, never $0', () => {
    render(<AdultFormPanels response={HANNAH} year={2027} names={names} />)
    const value = document.querySelector('[data-figure="expected_gross_income"] [data-value]')
    expect(value).toHaveTextContent('unknown')
    expect(value?.className).toContain('italic')
  })

  it('quotes the narrative and the signature; a blank narrative says so', () => {
    render(<AdultFormPanels response={response()} year={2027} names={names} />)
    expect(
      screen.getByText('“I lost my job in June and started a new one in September.”')
    ).toBeInTheDocument()
    expect(screen.getByText('Signed “Rachel Garcia”, Nov 5')).toBeInTheDocument()
    render(<AdultFormPanels response={GRACE} year={2027} names={names} />)
    expect(screen.getByText('Left blank')).toBeInTheDocument()
  })

  it('the match evidence with its clues in bold, and every response, this one in plain ink', () => {
    render(<AdultFormPanels response={JORDAN} year={2027} names={names} change={JORDAN_CHANGE} />)
    const right = panels()[2]!
    expect(within(right).getByText('name, birthdate and email').tagName).toBe('B')
    const items = within(right).getAllByRole('listitem')
    expect(items.map((li) => li.textContent)).toEqual([
      'This response, Nov 4 · prices the request',
      'Second response, Nov 10, after a decision: flagged, not applied',
    ])
    expect(items[1]?.className).toContain('text-muted-foreground')
  })

  describe('a form already linked (owner 2026-12-23)', () => {
    const made = (over: Partial<FormResponseOut> = {}) =>
      response({
        request: { request_id: 'reqrachel000001', session_cm_id: WW, if_unlinked: 'withdrawn' },
        ...over,
      })
    const match = () => panels()[2]!

    it('takes two quiet buttons under its match, and says what they do to its request', async () => {
      const onFix = vi.fn()
      render(<AdultFormPanels response={made()} year={2027} names={names} onFix={onFix} />)
      const buttons = within(match()).getAllByRole('button')
      expect(buttons.map((b) => b.textContent)).toEqual(['Link to Someone Else…', 'Ignore…'])
      for (const b of buttons) expect(b.className).toBe(KIT_ROW_BTN_QUIET)
      expect(
        within(match()).getByText(
          'Either one withdraws the WW request it made: no decision on it yet.'
        )
      ).toBeInTheDocument()
      await userEvent.click(buttons[0]!)
      expect(onFix).toHaveBeenLastCalledWith(made(), 'link')
      await userEvent.click(buttons[1]!)
      expect(onFix).toHaveBeenLastCalledWith(made(), 'ignore')
    })

    it('without casework: no buttons, no line', () => {
      render(<AdultFormPanels response={made()} year={2027} names={names} />)
      expect(screen.queryByRole('button')).toBeNull()
      expect(screen.queryByText(/withdraws the/)).toBeNull()
    })

    it('with a second response flagged, the buttons are for the second, and say its day', async () => {
      const onFix = vi.fn()
      const second: FormResponseOut = {
        ...JORDAN_2,
        request: { request_id: 'reqjordan000001', session_cm_id: FC4, if_unlinked: 'unchanged' },
      }
      render(
        <AdultFormPanels
          response={JORDAN_REPLACED}
          year={2027}
          names={names}
          change={JORDAN_CHANGE}
          flagged={second}
          onFix={onFix}
        />
      )
      expect(within(match()).getByText('Nov 10 response:')).toBeInTheDocument()
      expect(
        within(match()).getByText(
          'The FC4 request is priced from their other form, so neither one changes it.'
        )
      ).toBeInTheDocument()
      await userEvent.click(within(match()).getByRole('button', { name: 'Ignore…' }))
      expect(onFix).toHaveBeenCalledWith(second, 'ignore')
    })

    it('one deleted in Google offers Ignore… alone', () => {
      render(
        <AdultFormPanels
          response={made({ form_status: 'deleted' })}
          year={2027}
          names={names}
          onFix={vi.fn()}
        />
      )
      expect(
        within(match())
          .getAllByRole('button')
          .map((b) => b.textContent)
      ).toEqual(['Ignore…'])
    })
  })
})
