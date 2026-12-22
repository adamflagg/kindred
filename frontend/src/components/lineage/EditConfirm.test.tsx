import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { StrictMode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LineagePlanResponse } from '../../types/api-generated'
import { session } from '../../test/explorerSession'
import { forgetAsker, recordAsker } from './editAnchor'
import { EditConfirm } from './EditConfirm'
import { editWords, type EditWords } from './editWords'

const words = (over: Partial<EditWords> = {}): EditWords => ({
  change: 'Session A (2027) will no longer be linked to Session A (2026).',
  toast: 'Unlinked.',
  title: 'Change how 2026 and 2027 link?',
  verb: 'Unlink',
  also: ['Session B (2027) moves too.', 'Session C (2027) comes off the 2027 price table.'],
  older: null,
  screens: [],
  confirm: 'small',
  nothing: false,
  ...over,
})
const strong = (over: Partial<EditWords> = {}) =>
  words({
    confirm: 'strong',
    title: 'Change how 2024 and 2025 link?',
    older: '2024–2025 is an older pair, not the newest (2026–2027).',
    screens: [
      'Retention and Velocity: their 2024–2025 comparisons',
      'The solver and Check Bunking: the prior-year read for 2025',
      'Manage › Registration: the 2025 price table, where a marked session is left off',
    ],
    ...over,
  })

function setup(w: EditWords) {
  const props = { onYes: vi.fn(), onNo: vi.fn() }
  const view = render(<EditConfirm words={w} {...props} />)
  return {
    ...props,
    view,
    again: (next: EditWords) => view.rerender(<EditConfirm words={next} {...props} />),
  }
}
const dialog = () => screen.getByRole('dialog')
const lines = () =>
  within(dialog())
    .getAllByRole('listitem')
    .map((li) => li.textContent)

beforeEach(forgetAsker)

describe('EditConfirm', () => {
  it('draws nothing for an edit that needs no question', () => {
    const { onYes, onNo } = setup(words({ confirm: 'none' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onYes).not.toHaveBeenCalled()
    expect(onNo).not.toHaveBeenCalled()
  })

  describe('small', () => {
    it('lists what else moves, in the order given, and says what yes does', () => {
      const { onYes, onNo } = setup(words())
      expect(screen.getByText('This also changes:')).toBeInTheDocument()
      expect(lines()).toEqual(words().also)
      fireEvent.click(screen.getByText('Unlink'))
      expect(onYes).toHaveBeenCalledTimes(1)
      expect(onNo).not.toHaveBeenCalled()
    })

    it('shows the season setting, the note, the planner’s words and the prices of an unlink, whole', () => {
      const note = 'A long note about why this one was linked by hand. '.repeat(6).trim()
      const s = session(2027, 9100001, {
        name: 'Session A',
        season: 2026,
        link: 'hand',
        note,
        prev: ['2025:9100001'],
      })
      const sentence =
        'Session B (2027) and Session A (2027) will count together with Session A (2026).'
      const plan = {
        rows: [{}],
        also_moves: [{ id: '2027:9100002', before: [], after: [], words: sentence }],
        also_reviewed: [],
        price_moves: [{ id: '2027:9100001', listed: true }],
        pairs: [],
      } as unknown as LineagePlanResponse
      const w = editWords({ action: 'unlink', year: 2027, cm_id: 9100001 }, plan, [s])
      setup(w)
      expect(lines()).toEqual(w.also)
      expect(lines().join('\n')).toContain('counts toward 2026')
      expect(lines().join('\n')).toContain(note)
      expect(lines()).toContain(sentence)
      expect(lines().at(-1)).toContain('price table')
    })

    it('says what will change when it has no line to list', () => {
      setup(words({ also: [] }))
      expect(screen.getByText(words().change)).toBeInTheDocument()
      expect(screen.queryByText('This also changes:')).toBeNull()
    })

    it('opens where the button was, though a refetch took the button away', () => {
      const b = document.createElement('button')
      b.getBoundingClientRect = () => ({ top: 200, left: 400, width: 100, height: 26 }) as DOMRect
      document.body.append(b)
      recordAsker(b)
      b.remove()
      setup(words())
      // jsdom's own size is 0: below the button, on its middle.
      expect(dialog()).toHaveStyle({ top: '234px', left: '450px' })
    })

    it('calls no once for Cancel, for Escape and for a click elsewhere', () => {
      for (const leave of [
        () => fireEvent.click(screen.getByText('Cancel')),
        () => fireEvent.keyDown(document, { key: 'Escape' }),
        () => fireEvent.mouseDown(document.body),
      ]) {
        const { onYes, onNo, view } = setup(words())
        leave()
        leave()
        expect(onNo).toHaveBeenCalledTimes(1)
        expect(onYes).not.toHaveBeenCalled()
        view.unmount()
      }
    })

    it('keeps the keyboard on Cancel when the page draws again', () => {
      const w = words()
      const { again } = setup(w)
      screen.getByText('Cancel').focus()
      again(w)
      expect(screen.getByText('Cancel')).toHaveFocus()
    })
  })

  describe('strong', () => {
    it('names the pair, the change, what else moves, the screens and the undo', () => {
      setup(strong())
      expect(
        screen.getByRole('dialog', { name: 'Change how 2024 and 2025 link?' })
      ).toBeInTheDocument()
      const said = dialog().textContent
      for (const part of [strong().older ?? '', strong().change, 'This also changes:']) {
        expect(said).toContain(part)
      }
      expect(lines().slice(0, 2)).toEqual(strong().also)
      expect(screen.getByText('Retention and Velocity')).toBeInTheDocument()
      expect(screen.getByText('their 2024–2025 comparisons')).toBeInTheDocument()
      expect(
        screen.getByText('the 2025 price table, where a marked session is left off')
      ).toBeInTheDocument()
      expect(screen.getByText('You can Undo for 5 seconds.')).toBeInTheDocument()
    })

    it('leaves the list out when nothing else moves', () => {
      setup(strong({ also: [] }))
      expect(screen.queryByText('This also changes:')).toBeNull()
    })

    it('starts on the button that says yes', async () => {
      setup(strong())
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Unlink anyway' })).toHaveFocus()
      )
    })

    it('calls no once for Cancel, the X, Escape and the scrim', () => {
      for (const leave of [
        () => fireEvent.click(screen.getByText('Cancel')),
        () => fireEvent.click(screen.getByRole('button', { name: /close/i })),
        () => fireEvent.keyDown(document, { key: 'Escape' }),
        () => fireEvent.click(screen.getByTestId('modal-backdrop')),
      ]) {
        const { onYes, onNo, view } = setup(strong())
        leave()
        leave()
        expect(onNo).toHaveBeenCalledTimes(1)
        expect(onYes).not.toHaveBeenCalled()
        view.unmount()
      }
    })
  })

  it.each([
    ['small', words(), 'Unlink'],
    ['strong', strong(), 'Unlink anyway'],
  ])('takes one answer: a double click on yes, then Escape (%s)', (_, w, yes) => {
    const { onYes, onNo } = setup(w)
    const button = screen.getByText(yes)
    fireEvent.click(button)
    fireEvent.click(button)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onYes).toHaveBeenCalledTimes(1)
    expect(onNo).not.toHaveBeenCalled()
  })

  it('asks again when the next edit brings new words', () => {
    const { again, onNo, onYes } = setup(words())
    fireEvent.click(screen.getByText('Cancel'))
    again(words({ verb: 'Link' }))
    act(() => screen.getByText('Link').click())
    expect(onNo).toHaveBeenCalledTimes(1)
    expect(onYes).toHaveBeenCalledTimes(1)
  })

  it('does not answer by itself in strict mode', () => {
    const props = { onYes: vi.fn(), onNo: vi.fn() }
    render(
      <StrictMode>
        <EditConfirm words={words()} {...props} />
      </StrictMode>
    )
    expect(props.onNo).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Unlink'))
    expect(props.onYes).toHaveBeenCalledTimes(1)
  })
})
