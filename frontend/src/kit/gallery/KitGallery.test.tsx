import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { KitEntry } from '../registry/types'
import { KitGallery } from './KitGallery'

function boom(): never {
  throw new Error('boom')
}

const REGISTRY: KitEntry[] = [
  {
    id: 'chip.a',
    family: 'chip',
    export: 'ChipA',
    variant: 'solid',
    status: 'final',
    origin: [],
    nearest: [],
    note: 'first note',
    specimen: () => <span>Fictional specimen</span>,
  },
  {
    id: 'tile.b',
    family: 'tile',
    export: 'TileB',
    status: 'provisional',
    origin: ['frontend/src/components/A.tsx'],
    nearest: ['chip.a'],
    note: 'second note',
    specimen: () => <span>Second specimen</span>,
  },
  {
    id: 'chip.c',
    family: 'chip',
    export: 'ChipC',
    status: 'provisional',
    origin: [],
    nearest: [],
    note: 'broken',
    specimen: () => boom(),
  },
]

describe('KitGallery', () => {
  it('groups entries under their family, in KIT_FAMILIES order', () => {
    const { container } = render(<KitGallery registry={REGISTRY} />)
    const heads = [...container.querySelectorAll('section[id^="family-"] > h2')].map(
      (h) => h.textContent
    )
    expect(heads).toEqual(['tile', 'chip'])
  })

  it('renders each specimen once light and once inside .dark', () => {
    render(<KitGallery registry={REGISTRY} />)
    const found = screen.getAllByText('Fictional specimen')
    expect(found).toHaveLength(2)
    expect(found.filter((n) => n.closest('.dark') !== null)).toHaveLength(1)
  })

  it('shows status, export, variant, note, nearest and origin', () => {
    const { container } = render(<KitGallery registry={REGISTRY} />)
    const a = container.querySelector('#entry-chip\\.a') as HTMLElement
    expect(a.textContent).toContain('chip.a')
    expect(a.textContent).toContain('final')
    expect(a.textContent).toContain('ChipA')
    expect(a.textContent).toContain('solid')
    expect(a.textContent).toContain('first note')
    const b = container.querySelector('#entry-tile\\.b') as HTMLElement
    expect(b.textContent).toContain('provisional')
    expect(b.textContent).toContain('frontend/src/components/A.tsx')
    expect(b.querySelector('a[href="#entry-chip.a"]')).not.toBeNull()
  })

  it('shows a readout under each cell', () => {
    const { container } = render(<KitGallery registry={REGISTRY} />)
    expect(container.querySelectorAll('#entry-chip\\.a [data-readout]')).toHaveLength(2)
  })

  it('keeps the page when a specimen throws', () => {
    render(<KitGallery registry={REGISTRY} />)
    expect(screen.getAllByText('specimen failed: boom').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Fictional specimen')).toHaveLength(2)
  })

  it('marks its root for the build check', () => {
    const { container } = render(<KitGallery registry={REGISTRY} />)
    expect(container.querySelector('main[data-kit-gallery]')).not.toBeNull()
  })

  it('toggles dark on the page for portalled pieces', () => {
    render(<KitGallery registry={REGISTRY} />)
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Page theme' }))
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Page theme' }))
    expect(document.documentElement.classList.contains('dark')).toBe(false)
  })

  it('re-resolves the semantic colour tokens on every cell, so the dark cell does not inherit the light values', () => {
    const { container } = render(<KitGallery registry={REGISTRY} />)
    const cells = [
      ...container.querySelectorAll('#entry-chip\\.a .dark, #entry-chip\\.a [style*="translateZ"]'),
    ]
    expect(cells.length).toBeGreaterThanOrEqual(2)
    for (const cell of cells) {
      const style = (cell as HTMLElement).style
      expect(style.getPropertyValue('--color-background')).toBe(
        'oklch(from hsl(var(--background)) l c h)'
      )
      expect(style.getPropertyValue('--color-card-foreground')).toBe(
        'oklch(from hsl(var(--card-foreground)) l c h)'
      )
    }
  })
})
