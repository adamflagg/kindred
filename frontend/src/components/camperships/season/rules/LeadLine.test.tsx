/**
 * The chapter bar's lead slot (final mock season-rules.html: lead()). ONE row, ~36px, in every state: the receipt
 * line is 12px words and a 12px link, never the 16px wrapping link; the discard question asks inline.
 */
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState, type ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { SeasonTabRowContext } from '../seasonTabRow'
import { LeadLine, type LeadState } from './LeadLine'

const RECEIPT: LeadState = {
  kind: 'receipt',
  words: 'Rules v3 · approved Oct 8, 2026',
  version: 3,
  backHref: '/aid/season/rules?year=2027',
}

const FINANCE: LeadState = {
  kind: 'finance',
  show: 'draft',
  draftVersion: 4,
  approvedVersion: 3,
  hold: null,
  draftHref: '/d',
  approvedHref: '/a',
}

/** The page's tab row, as AidSeasonPage draws it: the slot, then Approve…. */
function TabRow({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  return (
    <SeasonTabRowContext.Provider value={slot}>
      <nav data-testid="tab-row">
        <span ref={setSlot} className="contents" />
        <button type="button">Approve…</button>
      </nav>
      <div data-testid="bar">{children}</div>
    </SeasonTabRowContext.Provider>
  )
}

function lead(state: LeadState, props: Partial<Parameters<typeof LeadLine>[0]> = {}) {
  return render(
    <MemoryRouter>
      <TabRow>
        <LeadLine state={state} onAll={vi.fn()} {...props} />
      </TabRow>
    </MemoryRouter>
  )
}

describe('the receipt line (owner item 13)', () => {
  it('reads "Rules v3 · approved Oct 8, 2026" as a 12px status whose title says which version this is', () => {
    lead(RECEIPT)
    const status = screen.getByText('Rules v3 · approved Oct 8, 2026')
    expect(status).toHaveAttribute(
      'title',
      "You came from a receipt: this is rules v3 exactly as it was approved on Oct 8, 2026, the version that priced it. Later approvals don't change it."
    )
    expect(status).toHaveClass('text-[12.5px]')
  })

  it('offers "Back to the rules in effect ›" as a small link, not the 16px "The Rules as They Price the Season ›"', () => {
    lead(RECEIPT)
    const back = screen.getByRole('link', { name: 'Back to the rules in effect ›' })
    expect(back).toHaveAttribute('href', '/aid/season/rules?year=2027')
    expect(back).toHaveAttribute('title', 'Back to Season › Rules as it prices the season today')
    expect(back).toHaveClass('text-xs')
    expect(back).not.toHaveClass('text-[13.5px]')
    expect(screen.queryByText(/They Price the Season/)).toBeNull()
  })

  it('stays on one row: nothing wraps, and Open All / Close All sit after the link', () => {
    lead(RECEIPT)
    const row = screen.getByText('Rules v3 · approved Oct 8, 2026').parentElement as HTMLElement
    expect(row).not.toHaveClass('flex-wrap')
    expect(row).toHaveClass('flex-nowrap')
    expect(within(row).getByRole('button', { name: 'Open All' })).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: 'Close All' })).toBeInTheDocument()
  })

  it("gives the registrar's line the same one-row treatment", () => {
    lead({ kind: 'registrar', version: 3 })
    const status = screen.getByText('The approved rules: v3, in effect.')
    expect(status.parentElement).not.toHaveClass('flex-wrap')
    expect(status).toHaveAttribute('title')
  })
})

describe('the version note sits beside Approve…, off the jump bar (owner 2026-12-23)', () => {
  const row = () => within(screen.getByTestId('tab-row'))
  const bar = () => within(screen.getByTestId('bar'))

  it.each([
    ['the draft', FINANCE, 'v3 is approved · approving puts v4 in effect'],
    ['the version in effect', { ...FINANCE, show: 'approved' }, 'Approved · edits go to draft v4'],
  ] as const)('for %s', (_, state, words) => {
    lead(state)
    expect(row().getByText(words)).toBeInTheDocument()
    expect(bar().queryByText(words)).toBeNull()
  })

  // Owner, 2026-12-24: why the page is held stays on the bar, which stays in view; the tab row scrolls away.
  it.each([
    ['an edit in progress', 'edit', 'Save or cancel the edit first.'],
    ['an open Approve panel', 'approve', 'Approve or cancel first.'],
  ] as const)(
    'says why the page is held on the bar, in amber, with the note still beside Approve…, for %s',
    (_, hold, words) => {
      lead({ ...FINANCE, hold })
      expect(bar().getByText(words)).toHaveClass('text-amber-700')
      expect(row().queryByText(words)).toBeNull()
      expect(row().getByText('v3 is approved · approving puts v4 in effect')).toBeInTheDocument()
    }
  )

  it('keeps the discard question on the bar, beside its Discard and Keep, with no note meanwhile', () => {
    lead(FINANCE, { asking: true })
    expect(bar().getByText('Discard v4? Changes since v3 are lost.')).toBeInTheDocument()
    expect(row().queryByText(/v3/)).toBeNull()
  })

  it("leaves the registrar's line and a receipt's line on the bar: neither has Approve… or Discard Draft…", () => {
    const registrar = lead({ kind: 'registrar', version: 3 })
    expect(bar().getByText('The approved rules: v3, in effect.')).toBeInTheDocument()
    registrar.unmount()
    lead(RECEIPT)
    expect(bar().getByText('Rules v3 · approved Oct 8, 2026')).toBeInTheDocument()
  })
})

describe('the discard question, inline on the bar (mock P.discardAsk)', () => {
  it('replaces the status with a warning question and steps Open All / Close All aside', () => {
    lead(FINANCE, {
      asking: true,
      children: (
        <>
          <button type="button">Discard</button>
          <button type="button">Keep</button>
        </>
      ),
    })
    expect(screen.getByText('Discard v4? Changes since v3 are lost.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open All' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Close All' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Keep' })).toBeInTheDocument()
  })

  it('shows the frozen fact and the folds when nothing is being asked', async () => {
    const onAll = vi.fn()
    lead(FINANCE, { onAll })
    expect(screen.getByText('v3 is approved · approving puts v4 in effect')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Open All' }))
    expect(onAll).toHaveBeenCalledWith(true)
  })
})

describe('holds name themselves on the switch (mock hold())', () => {
  it('titles the greyed Draft | In effect switch "Save or cancel the edit first." while a card is edited', () => {
    lead({ ...FINANCE, hold: 'edit' })
    const draft = screen.getByText('Draft v4')
    expect(draft).toHaveAttribute('title', 'Save or cancel the edit first.')
    expect(screen.getByText('v3 in effect')).toHaveAttribute(
      'title',
      'Save or cancel the edit first.'
    )
  })
})

describe('the finance row never draws over the chapter strips (owner 2026-10-14)', () => {
  // At 1100px the switch, Discard Draft… and the folds are wider than the room the strips leave. The row's least width
  // is those controls, never its sentence, so the chapter bar scrolls sideways (its designed fallback) rather than
  // the row spilling left over the Setup chips.
  it('keeps the controls packed to the right with no sentence on the bar, none in a column that may shrink', () => {
    lead(FINANCE, { children: <button type="button">Discard Draft…</button> })
    const row = screen.getByTestId('lead-switch').parentElement as HTMLElement
    expect(row).toHaveClass('grid', 'grid-flow-col', 'justify-end')
    expect(row.className).not.toMatch(/minmax/)
  })

  it('lays the row out with the question in a column that shrinks to nothing first, packed to the right', () => {
    lead(FINANCE, { asking: true, children: <button type="button">Discard</button> })
    const row = screen.getByTestId('lead-switch').parentElement as HTMLElement
    expect(row).toHaveClass(
      'grid',
      'grid-flow-col',
      'grid-cols-[auto_minmax(0,max-content)]',
      'justify-end'
    )
  })
})

describe("a hold's words read whole on the bar (owner 2026-12-24)", () => {
  // One line of them was cut to "Save or cance…" at 1280 and at 1440: the bar has about 88px left beside the controls.
  it.each(['edit', 'approve'] as const)('on two short lines, never cut (%s)', (hold) => {
    lead({ ...FINANCE, hold })
    const words = within(screen.getByTestId('bar')).getByText(/first\.$/)
    expect(words).toHaveClass('whitespace-normal', 'shrink-0', 'leading-[13px]')
    expect(words).not.toHaveClass('truncate')
  })

  it('keeps every control, and lets only Open All / Close All step aside when the chips leave no room', () => {
    lead({ ...FINANCE, hold: 'edit' }, { children: <button type="button">Discard Draft…</button> })
    const controls = screen.getByTestId('lead-switch').parentElement as HTMLElement
    expect(within(controls).getByRole('button', { name: 'Discard Draft…' })).toBeInTheDocument()
    expect(within(controls).queryByRole('button', { name: 'Open All' })).toBeNull()
    // A row one line high: what wraps past it is not drawn.
    const row = controls.parentElement as HTMLElement
    expect(row).toHaveClass('flex', 'flex-wrap', 'h-[26px]', 'overflow-clip', 'justify-end')
    expect(within(row).getByRole('button', { name: 'Open All' })).toBeInTheDocument()
    expect(within(row).getByRole('button', { name: 'Close All' })).toBeInTheDocument()
  })
})
