import { render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { PrintFrame } from './PrintFrame'
import { entries } from './registry/chrome'

describe('PrintFrame (page-head capture)', () => {
  afterEach(() => {
    document.documentElement.classList.remove('dark')
  })

  it('data-print-analytics sheet with a data-print-head line "Kindred · <path>" / "Season <n> · <scope> · Printed <stamp(now)>"', () => {
    const stamp = vi.fn(() => 'STAMP-NOW')
    const { container } = render(
      <PrintFrame path="Analytics › Registration" season={2026} scope="Summer only" stamp={stamp}>
        <p>content</p>
      </PrintFrame>
    )
    const sheet = container.firstElementChild!
    expect(sheet.hasAttribute('data-print-analytics')).toBe(true)
    expect(sheet.getAttribute('class')).toBe('analytics-sheet')
    expect(sheet.children[0]!.getAttribute('class')).toBe('analytics-sheet-head')
    const head = sheet.querySelector('[data-print-head]')!
    expect(head.getAttribute('class')).toBe('analytics-print-head')
    expect(head.textContent).toBe(
      'Kindred · Analytics › RegistrationSeason 2026 · Summer only · Printed STAMP-NOW'
    )
    expect(head.querySelector('strong')!.textContent).toBe('Kindred')
    expect(sheet.children[1]!.getAttribute('class')).toBe('analytics-sheet-body')
    expect(sheet.children[1]!.textContent).toBe('content')
  })

  it('beforeprint removes .dark and rewrites the stamp; afterprint restores .dark', () => {
    const stamp = vi.fn(() => 'FIRST')
    document.documentElement.classList.add('dark')
    const { container } = render(
      <PrintFrame path="p" season={2026} scope="s" stamp={stamp}>
        <p>x</p>
      </PrintFrame>
    )
    stamp.mockReturnValue('AT-PRINT')
    window.dispatchEvent(new Event('beforeprint'))
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(container.querySelector('[data-print-head] span')!.textContent).toBe('AT-PRINT')
    window.dispatchEvent(new Event('afterprint'))
    expect(document.documentElement.classList.contains('dark')).toBe(true)
  })

  it('has a page-head registry entry', () => {
    const e = entries.find((x) => x.export === 'PrintFrame')
    expect(e?.id).toBe('page-head.print-frame')
    expect(e?.family).toBe('page-head')
  })
})
