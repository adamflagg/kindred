/**
 * CsvButton and CopyButton (design-language §4; kit .cf-csv / .cf-split / CF.csv / CF.copy):
 * Download CSV is small, 26px at 12.5px on card white, the same on every page; Copy is the same
 * button. With a menu (Requests › Needs an offer › R1, the March File) it is a split button whose
 * caret part is 22px, not 50px.
 */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { BUTTON_LOOK } from './buttonLooks'
import { CopyButton, CsvButton } from './CsvButton'

describe('CsvButton', () => {
  it('is the small 26px Download CSV button, and downloads on click', async () => {
    const onDownload = vi.fn()
    render(<CsvButton onDownload={onDownload} />)
    const button = screen.getByRole('button', { name: 'Download CSV' })
    expect(button).toHaveClass('h-[26px]', 'text-[12.5px]', 'bg-card')
    expect(button).not.toHaveClass('py-2')
    await userEvent.click(button)
    expect(onDownload).toHaveBeenCalledTimes(1)
  })

  it('splits with a 22px caret when it has a menu; the caret opens the menu', async () => {
    render(<CsvButton onDownload={vi.fn()} menu={<button type="button">March File</button>} />)
    const caret = screen.getByRole('button', { name: 'More downloads' })
    expect(caret).toHaveClass('w-[22px]', 'h-[26px]')
    expect(screen.queryByTestId('csv-menu')).toBeNull()
    await userEvent.click(caret)
    const menu = screen.getByTestId('csv-menu')
    expect(menu).toHaveTextContent('This list, as filtered')
    expect(screen.getByRole('button', { name: 'March File' })).toBeInTheDocument()
  })

  it('closes its menu on Escape and on an outside press', async () => {
    render(
      <div>
        <span>outside</span>
        <CsvButton onDownload={vi.fn()} menu={<span>March File</span>} />
      </div>
    )
    await userEvent.click(screen.getByRole('button', { name: 'More downloads' }))
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByTestId('csv-menu')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'More downloads' }))
    await userEvent.click(screen.getByText('outside'))
    expect(screen.queryByTestId('csv-menu')).toBeNull()
  })
})

describe('CopyButton', () => {
  it('is the same small button', async () => {
    const onCopy = vi.fn()
    render(<CopyButton onCopy={onCopy} />)
    const button = screen.getByRole('button', { name: 'Copy' })
    expect(button).toHaveClass('h-[26px]', 'text-[12.5px]', 'bg-card')
    await userEvent.click(button)
    expect(onCopy).toHaveBeenCalledTimes(1)
  })
})

describe('CopyButton once copied', () => {
  it('reads "✓ Copied" in place at a fixed width, so the row never moves', () => {
    const { rerender } = render(<CopyButton onCopy={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Copy' })).toHaveClass('w-[80px]')
    rerender(<CopyButton onCopy={vi.fn()} copied />)
    const button = screen.getByRole('button', { name: '✓ Copied' })
    expect(button).toHaveClass('w-[80px]')
  })
})

describe('button titles', () => {
  it('carries a title on Copy and on Download CSV when the page says what each takes', () => {
    render(
      <>
        <CopyButton onCopy={vi.fn()} title="Copy the By tier table, to paste into a deck" />
        <CsvButton
          onDownload={vi.fn()}
          title="By tier · CSV, with this view's link on its last line"
        />
      </>
    )
    expect(screen.getByRole('button', { name: 'Copy' })).toHaveAttribute(
      'title',
      'Copy the By tier table, to paste into a deck'
    )
    expect(screen.getByRole('button', { name: 'Download CSV' })).toHaveAttribute(
      'title',
      "By tier · CSV, with this view's link on its last line"
    )
  })

  it('can be off while there is nothing to copy yet', () => {
    render(<CopyButton onCopy={vi.fn()} disabled />)
    expect(screen.getByRole('button', { name: 'Copy' })).toBeDisabled()
  })
})

describe('CsvButton captured looks', () => {
  const tokens = (value: string) => value.split(/\s+/)

  it('ghostLabel draws the ghost Export button with no type attribute', () => {
    render(
      <CsvButton look="ghostLabel" label="Export" title="Export to CSV" onDownload={vi.fn()} />
    )
    const button = screen.getByRole('button')
    expect(tokens(button.className).sort()).toEqual(tokens(BUTTON_LOOK.lodgeGhostIconText).sort())
    expect(button.hasAttribute('type')).toBe(false)
    expect(button).toHaveAttribute('title', 'Export to CSV')
    const label = button.querySelector('span')
    expect(label).toHaveClass('hidden', 'sm:inline')
    expect(label).toHaveTextContent('Export')
  })

  it('ghostIcon draws only the icon', () => {
    render(<CsvButton look="ghostIcon" title="Export bunk to CSV" onDownload={vi.fn()} />)
    const button = screen.getByRole('button')
    expect(button.className).toBe(BUTTON_LOOK.lodgeGhostIcon)
    expect(button.hasAttribute('type')).toBe(false)
    expect(button.textContent).toBe('')
    expect(button.querySelector('svg')).toHaveClass('h-4', 'w-4')
  })

  it('mutedPill adds placement classes', () => {
    render(
      <CsvButton look="mutedPill" label="Export All" className="ml-auto" onDownload={vi.fn()} />
    )
    const button = screen.getByRole('button')
    expect(button.className).toBe(`${BUTTON_LOOK.mutedPill} ml-auto`)
    expect(button.hasAttribute('type')).toBe(false)
    expect(button.querySelector('span')).toHaveTextContent('Export All')
  })

  it('primaryNote carries the note mark and disabled', () => {
    render(<CsvButton look="primaryNote" note={2} disabled onDownload={vi.fn()} />)
    const button = screen.getByRole('button')
    expect(button.className).toBe(BUTTON_LOOK.solidCsv)
    expect(button).toBeDisabled()
    expect(button.hasAttribute('type')).toBe(false)
    const sup = button.querySelector('sup')
    expect(sup).toHaveTextContent('2')
    expect(sup?.className).toBe(
      'static ml-px align-super text-[0.72em] leading-[0] font-medium tabular-nums opacity-75'
    )
  })

  it('hhDownload keeps type="button" and a bare label', () => {
    render(<CsvButton look="hhDownload" label="Download Postings" onDownload={vi.fn()} />)
    const button = screen.getByRole('button')
    expect(button).toHaveAttribute('type', 'button')
    expect(button.className).toBe(BUTTON_LOOK.hhButton)
    expect(button.querySelector('span')).toBeNull()
    expect(button.querySelector('svg')).toHaveClass('h-3.5', 'w-3.5')
    expect(button).toHaveTextContent('Download Postings')
  })

  it('the kit look is unchanged', () => {
    render(<CsvButton onDownload={vi.fn()} />)
    expect(screen.getByRole('button')).toHaveAttribute('type', 'button')
  })
})
