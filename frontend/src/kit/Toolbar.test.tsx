/**
 * The one-row toolbar (design-language §5–6; kit .cf-bar / CF.bar / CF.fchip): lead and filters on
 * the left; status, search, actions and Download CSV on the right, on ONE row that never wraps. A
 * filter that came from a link is a removable chip in that row, not a sentence row above the table.
 */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { FilterChip, Toolbar, ToolbarLabel, ToolbarLead, ToolbarStatus } from './Toolbar'
import { KIT_FIELD_LABEL, KIT_FLABEL, KIT_TOOLBAR_LEAD, KIT_TOOLBAR_STATUS } from './tokens'

describe('Toolbar', () => {
  it('lays lead, left, status and right on one row that never wraps, the right group pushed to the edge', () => {
    render(
      <Toolbar
        lead={<span>13 lines open</span>}
        left={<span>filters</span>}
        status="3 checked · 1 hidden by the filters"
        right={<button type="button">Download CSV</button>}
      />
    )
    const bar = screen.getByTestId('aid-toolbar')
    expect(bar).toHaveClass('flex', 'flex-nowrap', 'items-center')
    expect(bar).not.toHaveClass('flex-wrap')
    const right = screen.getByRole('button', { name: 'Download CSV' }).parentElement
    expect(right).toHaveClass('ml-auto')
    const order = Array.from(bar.querySelectorAll('span,button')).map((e) => e.textContent)
    expect(order.indexOf('13 lines open')).toBeLessThan(order.indexOf('filters'))
  })

  it('truncates the status slot and carries its words in the title', () => {
    render(<Toolbar status="✓ 2 rounds marked Posted · $1,280" />)
    const status = screen.getByText('✓ 2 rounds marked Posted · $1,280')
    expect(status).toHaveClass('truncate')
    expect(status).toHaveAttribute('title', '✓ 2 rounds marked Posted · $1,280')
  })

  it('can carry the status’s full words in a title of its own, the slot showing the short ones', () => {
    render(
      <Toolbar
        status="⚠ Can't show Jun 3: pick a day before today"
        statusTitle="The server shows a dated column only for a day already past."
        statusWarn
      />
    )
    expect(screen.getByText("⚠ Can't show Jun 3: pick a day before today")).toHaveAttribute(
      'title',
      'The server shows a dated column only for a day already past.'
    )
  })

  it('labels a filter in the 12.5px muted label', () => {
    render(
      <ToolbarLabel text="Program">
        <span>picker</span>
      </ToolbarLabel>
    )
    const label = screen.getByText('Program')
    expect(label.closest('label')).toHaveClass('text-[12.5px]', 'text-muted-foreground')
  })
})

describe('FilterChip', () => {
  it('reads one line with its sentence as the title, and ✕ clears it', async () => {
    const onClear = vi.fn()
    render(
      <FilterChip title="Showing live requests only (from the Today link)" onClear={onClear}>
        Live only
      </FilterChip>
    )
    const chip = screen.getByText('Live only').closest('span[title]')
    expect(chip).toHaveAttribute('title', 'Showing live requests only (from the Today link)')
    expect(chip).toHaveClass('whitespace-nowrap', 'h-[22px]')
    await userEvent.click(screen.getByRole('button', { name: 'Clear Live only' }))
    expect(onClear).toHaveBeenCalledTimes(1)
  })

  it('wears amber for a filter that failed', () => {
    render(
      <FilterChip title="That household is not on this page" warn onClear={vi.fn()}>
        Household not found
      </FilterChip>
    )
    expect(screen.getByText('Household not found').closest('span[title]')?.className).toContain(
      'amber'
    )
  })
})

describe('Toolbar status', () => {
  it('reads muted, and amber when it is a refusal', () => {
    const { rerender } = render(<Toolbar status="Copied" />)
    expect(screen.getByText('Copied').className).toContain('text-muted-foreground')
    rerender(<Toolbar status="Not from this season" statusWarn />)
    const warn = screen.getByText('Not from this season')
    expect(warn.className).toContain('text-amber-700')
    expect(warn.className).not.toContain('text-muted-foreground')
  })
})

describe('ToolbarLabel plain', () => {
  it("is a span, so a segmented well keeps its buttons' own names", () => {
    render(
      <ToolbarLabel text="Round" plain>
        <button type="button">R1</button>
      </ToolbarLabel>
    )
    expect(screen.getByRole('button', { name: 'R1' })).toBeInTheDocument()
    expect(screen.getByText('Round').closest('label')).toBeNull()
  })
})

// Requests' failed link filter keeps its Try Again behaviour inside the chip (design-language §6).
describe('FilterChip with a label action', () => {
  it('makes the label a button that runs the action, and ✕ still clears', async () => {
    const user = userEvent.setup()
    const onLabel = vi.fn()
    const onClear = vi.fn()
    render(
      <FilterChip title="Couldn't read it." warn onClear={onClear} onLabelClick={onLabel}>
        Couldn&apos;t read · Try Again
      </FilterChip>
    )
    await user.click(screen.getByRole('button', { name: "Couldn't read · Try Again" }))
    expect(onLabel).toHaveBeenCalledTimes(1)
    expect(onClear).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: /Clear/ }))
    expect(onClear).toHaveBeenCalledTimes(1)
  })
})

describe('ToolbarStatus', () => {
  it('reads muted with its words as the title', () => {
    render(<ToolbarStatus>Copied</ToolbarStatus>)
    const el = screen.getByText('Copied')
    expect(el.className).toBe(KIT_TOOLBAR_STATUS)
    expect(el).toHaveAttribute('title', 'Copied')
  })

  it('turns amber with tone warn', () => {
    render(<ToolbarStatus tone="warn">Refused</ToolbarStatus>)
    const cls = screen.getByText('Refused').className
    expect(cls).toContain('text-amber-700 dark:text-amber-400')
    expect(cls).not.toContain('text-muted-foreground')
  })

  it.each([
    ['okStrong', 'text-forest-700 dark:text-forest-300 font-semibold'],
    ['warnStrong', 'text-amber-700 dark:text-amber-300 font-semibold'],
  ] as const)("draws the requests slot's %s ink", (tone, ink) => {
    render(<ToolbarStatus tone={tone}>Words</ToolbarStatus>)
    expect(screen.getByText('Words').className).toBe(
      KIT_TOOLBAR_STATUS.replace('text-muted-foreground', ink)
    )
  })

  it('reads whole on two short lines with tone hold, never cut (owner 2026-12-24)', () => {
    render(<ToolbarStatus tone="hold">Save or cancel the edit first.</ToolbarStatus>)
    expect(screen.getByText('Save or cancel the edit first.').className).toBe(
      'w-[84px] shrink-0 text-xs leading-[13px] whitespace-normal text-amber-700 dark:text-amber-400'
    )
  })

  it('takes a title of its own', () => {
    render(<ToolbarStatus title="The long sentence">Short</ToolbarStatus>)
    expect(screen.getByText('Short')).toHaveAttribute('title', 'The long sentence')
  })
})

describe('ToolbarLead', () => {
  it('is the semibold lead with an optional title', () => {
    render(<ToolbarLead>13 lines open</ToolbarLead>)
    const el = screen.getByText('13 lines open')
    expect(el.className).toBe(KIT_TOOLBAR_LEAD)
    expect(el).not.toHaveAttribute('title')
  })

  it('sized adds 12.5/18', () => {
    render(<ToolbarLead variant="sized">5 rules</ToolbarLead>)
    expect(screen.getByText('5 rules').className).toBe(
      `${KIT_TOOLBAR_LEAD} text-[12.5px] leading-[18px]`
    )
  })
})

describe('ToolbarLabel split', () => {
  it('puts the label classes on the inner span', () => {
    render(
      <ToolbarLabel text="Program" variant="split">
        <span>picker</span>
      </ToolbarLabel>
    )
    const inner = screen.getByText('Program')
    expect(inner.className).toBe(KIT_FLABEL)
    expect(inner.parentElement?.className).toBe('inline-flex items-center gap-1.5')
    expect(inner.parentElement?.tagName).toBe('SPAN')
  })
})

describe('ToolbarLabel field', () => {
  it('draws the dark, bold field label beside its control, which keeps its own weight', () => {
    render(
      <ToolbarLabel text="Status" variant="field">
        <span>picker</span>
      </ToolbarLabel>
    )
    const inner = screen.getByText('Status')
    expect(inner.className).toBe(`${KIT_FIELD_LABEL} whitespace-nowrap`)
    expect(inner.parentElement?.className).toBe('inline-flex items-center gap-1.5')
    expect(inner.parentElement?.tagName).toBe('SPAN')
    expect(screen.getByText('picker').closest('.font-semibold')).toBeNull()
  })

  it('gives way when `cuts`, so a long pick is cut before the row runs over', () => {
    render(
      <ToolbarLabel text="Source" variant="field" cuts>
        <span>picker</span>
      </ToolbarLabel>
    )
    expect(screen.getByText('Source').parentElement?.className).toBe(
      'inline-flex min-w-0 items-center gap-1.5'
    )
  })
})
