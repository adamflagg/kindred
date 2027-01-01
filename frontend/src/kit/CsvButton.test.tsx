/**
 * CsvButton and CopyButton (design-language §4; kit .cf-csv / .cf-split / CF.csv / CF.copy):
 * Download CSV is small, 26px at 12.5px on card white, the same on every page; Copy is the same
 * button. With a menu (Requests › Needs an offer › R1, the March File) it is a split button whose
 * caret part is 22px, not 50px.
 */
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { CopyButton, CsvButton } from './CsvButton'
import { MENU_CARD, menuItemClass } from './menuStyles'
import { KIT_BTN_CSV, KIT_BTN_CSV_ON_WHITE, KIT_GLYPH_BTN } from './tokens'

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

  it("its menu is every menu's card and rows", async () => {
    render(<CsvButton onDownload={vi.fn()} menu={<span>March File</span>} />)
    await userEvent.click(screen.getByRole('button', { name: 'More downloads' }))
    const menu = screen.getByTestId('csv-menu')
    expect(menu).toHaveClass(...MENU_CARD.split(' '))
    const row = within(menu).getByRole('button', { name: /This list, as filtered/ })
    expect(row).toHaveClass(...menuItemClass('item').split(' '))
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
  it('ghostIcon draws only the icon', () => {
    render(<CsvButton look="ghostIcon" title="Export bunk to CSV" onDownload={vi.fn()} />)
    const button = screen.getByRole('button')
    expect(button.className).toBe(KIT_GLYPH_BTN)
    expect(button.hasAttribute('type')).toBe(false)
    expect(button.textContent).toBe('')
    expect(button.querySelector('svg')).toHaveClass('h-4', 'w-4')
  })

  it('the kit look takes a footnote mark, and placement on the row', () => {
    render(<CsvButton note={2} className="ml-auto" disabled onDownload={vi.fn()} />)
    const button = screen.getByRole('button', { name: /Download CSV/ })
    expect(button.className).toBe(`${KIT_BTN_CSV} ml-auto`)
    expect(button).toBeDisabled()
    expect(button.querySelector('sup')).toHaveTextContent('2')
  })

  it('is green on a white surface, and changes nothing but colour', () => {
    render(<CsvButton onWhite onDownload={vi.fn()} />)
    expect(screen.getByRole('button').className).toBe(KIT_BTN_CSV_ON_WHITE)
    const shape = (s: string) =>
      s.split(' ').filter((c) => !/(^|:)(bg|border|text|shadow)-(?!\[12)/.test(c) || c === 'border')
    expect(shape(KIT_BTN_CSV_ON_WHITE)).toEqual(shape(KIT_BTN_CSV))
  })

  it('the kit look is unchanged', () => {
    render(<CsvButton onDownload={vi.fn()} />)
    expect(screen.getByRole('button')).toHaveAttribute('type', 'button')
  })
})

const SOURCES = import.meta.glob<string>(['../**/*.tsx', '!../**/*.test.tsx', '!./**'], {
  query: '?raw',
  import: 'default',
  eager: true,
})

describe('every page draws the one Download CSV button', () => {
  it.each(['metrics/DrillDownModal.tsx', 'camperships/household/HouseholdTabs.tsx'])(
    '%s stands on white, so its button is green',
    (file) => {
      const source = SOURCES[`../components/${file}`] ?? ''
      const buttons = source.match(/<CsvButton\b/g) ?? []
      expect(buttons.length).toBeGreaterThan(0)
      expect(source.match(/<CsvButton\s+onWhite\b/g)).toHaveLength(buttons.length)
    }
  )

  it('only the cabin card, which has room for an icon alone, asks for another look', () => {
    const withLook = Object.entries(SOURCES)
      .filter(([, source]) => /<CsvButton\b[^>]*?\blook=/.test(source))
      .map(([file]) => file)
    expect(withLook).toEqual(['../components/BunkCard.tsx'])
  })
})
