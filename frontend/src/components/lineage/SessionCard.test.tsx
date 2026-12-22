import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { session, unlinked } from '../../test/explorerSession'
import type { Session } from './lineageIndex'
import { SessionCard } from './SessionCard'

const card = (s: Session, all: Session[], over: Partial<Parameters<typeof SessionCard>[0]> = {}) =>
  render(<SessionCard session={s} all={all} left={2026} {...over} />)

describe('SessionCard', () => {
  it('says its name, nights, start date and riders', () => {
    const s = session(2027, 9100001, {
      riders: [{ name: 'Adult Reg: Weekend 1', session_type: 'family_adult' }],
    })
    card(s, [s])
    expect(screen.getByTitle('Session A')).toBeInTheDocument()
    expect(screen.getByText('5 nights')).toBeInTheDocument()
    expect(screen.getByText('Jun 13')).toBeInTheDocument()
    expect(screen.getByText('with adult registration')).toBeInTheDocument()
    expect(screen.getByTitle('Adult Reg: Weekend 1')).toBeInTheDocument()
  })

  it('leaves out a date or a length CampMinder does not give', () => {
    const s = session(2027, 9100001, { start_date: null, nights: null })
    const { container } = card(s, [s])
    expect(container.textContent).toBe('Session A')
  })

  it('draws the chips the rules give, each whole in its tooltip', () => {
    const whole = session(2026, 9100001, { prev: [], nights: 19 })
    const a = session(2027, 9100011, { name: 'A', prev: [whole.id], nights: 12, year: 2028 })
    const b = session(2027, 9100012, { name: 'B', prev: [whole.id] })
    card(a, [whole, a, b])
    for (const words of ['split from Session A', 'filed under 2028'])
      expect(screen.getByTitle(words)).toHaveTextContent(words)
  })

  it('draws no by-hand tag on a hand-linked or a kept session, in either column', () => {
    const old = session(2026, 9100001, { prev: ['2025:9100001'], link: 'hand', via: null })
    const kept = session(2027, 9100001, { link: 'hand', kept: true })
    const { container } = render(
      <>
        <SessionCard session={old} all={[old, kept]} left={2026} />
        <SessionCard session={kept} all={[old, kept]} left={2026} />
      </>
    )
    expect(container.textContent).not.toMatch(/by hand|kept|checked/i)
  })

  describe('its buttons', () => {
    const prior = session(2026, 9100001, { name: 'Session B', prev: [], state: 'new' })
    const due = unlinked(2027, 9100011, { name: 'Session B' })

    it('draws none when the page is read only', () => {
      card(due, [prior, due])
      expect(screen.queryByRole('button')).toBeNull()
    })

    it('sends the edits that need no picker, and offers the picker only when there is one', () => {
      const onEdit = vi.fn().mockResolvedValue(undefined)
      const onPick = vi.fn()
      const { rerender } = card(due, [prior, due], { onEdit })
      expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual([
        'Link to Session B',
        'New this year',
      ])
      fireEvent.click(screen.getByRole('button', { name: 'Link to Session B' }))
      expect(onEdit).toHaveBeenCalledWith({
        action: 'link',
        year: 2027,
        cm_id: 9100011,
        target: { year: 2026, cm_id: 9100001 },
      })
      rerender(
        <SessionCard session={due} all={[prior, due]} left={2026} onEdit={onEdit} onPick={onPick} />
      )
      fireEvent.click(screen.getByRole('button', { name: 'Pick a match' }))
      expect(onPick).toHaveBeenCalledWith(due)
    })

    it('are off while a save is running', () => {
      card(due, [prior, due], { onEdit: vi.fn(), saving: true })
      for (const b of screen.getAllByRole('button')) expect(b).toBeDisabled()
    })

    it('are not on a card that asks for nothing', () => {
      const s = session(2027, 9100001)
      card(s, [s], { onEdit: vi.fn() })
      expect(screen.queryByRole('button')).toBeNull()
    })
  })
})
