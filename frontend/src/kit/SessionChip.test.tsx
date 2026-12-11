/**
 * B4 (owner 2026-12-08: "the session requests should be clickable?"): a session line's words are a button. Underline
 * and a trailing › say "click it" without hover; a tint says "the fix is here" (forest for a request to check, amber
 * for a missing one, stone for a cancelled one); a plain chip just opens the request. Design-language rule 30.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { SessionChip } from './SessionChip'
import { SESSION_CHIP, SESSION_CHIP_FIX } from './kitType'

describe('SessionChip', () => {
  it('is a button with its words, a trailing ›, and its title', () => {
    const onClick = vi.fn()
    render(
      <SessionChip onClick={onClick} title="Open the TWR request">
        <span>TWR</span> <span data-word="">request</span>
      </SessionChip>
    )
    const chip = screen.getByRole('button', { name: /TWR request/ })
    expect(chip).toHaveAttribute('title', 'Open the TWR request')
    expect(chip).toHaveTextContent(/›$/)
    expect(chip.className).toBe(SESSION_CHIP)
    fireEvent.click(chip)
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('wears the fix tint it is given', () => {
    for (const fix of ['ok', 'amber', 'stone'] as const) {
      const { unmount } = render(
        <SessionChip onClick={vi.fn()} title="t" fix={fix}>
          x
        </SessionChip>
      )
      expect(screen.getByRole('button').className).toBe(`${SESSION_CHIP} ${SESSION_CHIP_FIX[fix]}`)
      unmount()
    }
  })

  it('underlines its words so it reads as a link at rest, with no hover needed', () => {
    expect(SESSION_CHIP).toContain('underline')
    expect(SESSION_CHIP).toContain('underline-offset-[3px]')
  })

  it('lets the click reach the grid row, so the row opens and its editor goes in its detail line (as a row action does)', () => {
    const onRow = vi.fn()
    render(
      <form onSubmit={onRow}>
        <SessionChip onClick={vi.fn()} title="t">
          x
        </SessionChip>
      </form>
    )
    // type="button": a chip inside an editor's form never submits it.
    expect(screen.getByRole('button')).toHaveAttribute('type', 'button')
    fireEvent.click(screen.getByRole('button'))
    expect(onRow).not.toHaveBeenCalled()
  })

  it('without onClick is plain text: no button, no ›', () => {
    render(<SessionChip title="t">S2 request</SessionChip>)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.getByText('S2 request')).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent('›')
  })

  it('keeps the underline off its ›: an atomic inline box, which a parent text decoration does not reach', () => {
    render(
      <SessionChip onClick={vi.fn()} title="t">
        TWR
      </SessionChip>
    )
    const arrow = [...screen.getByRole('button').querySelectorAll('span')].find(
      (s) => s.textContent === '›'
    )
    expect(arrow?.className).toContain('inline-block')
  })
})
