import { describe, it, expect } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Users } from 'lucide-react'

import { BUTTON_LOOK } from './buttonLooks'
import { LegendGuideButton, LegendGuideEntry, type LegendGuideSection } from './LegendGuide'
import { KIT_BTN, KIT_GLYPH_BTN } from './tokens'

const SECTIONS: readonly LegendGuideSection[] = [
  {
    icon: <Users className="h-4 w-4" />,
    title: 'Camper Indicators',
    content: (
      <LegendGuideEntry icon={<span>A</span>} title="Alpha mark">
        <p>Alpha body</p>
      </LegendGuideEntry>
    ),
  },
  {
    icon: <Users className="h-4 w-4" />,
    title: 'Cabin Marks',
    content: (
      <LegendGuideEntry icon={<span>B</span>} title="Beta mark">
        <p>Beta body</p>
      </LegendGuideEntry>
    ),
  },
]

describe('LegendGuideButton', () => {
  it('opens the Visual Guide with each section head and content', () => {
    render(<LegendGuideButton sections={SECTIONS} />)
    expect(screen.queryByText('Visual Guide')).not.toBeInTheDocument()
    const trigger = screen.getByTitle('Show visual guide')
    expect(trigger.className).toBe(KIT_GLYPH_BTN)
    fireEvent.click(trigger)

    expect(screen.getByRole('heading', { name: 'Visual Guide' })).toBeInTheDocument()
    const head = screen.getByRole('heading', { name: 'Camper Indicators' })
    expect(head.tagName).toBe('H3')
    expect(head.className).toBe(
      'text-muted-foreground mb-4 flex items-center gap-2 text-sm font-medium tracking-wider uppercase'
    )
    expect(screen.getByRole('heading', { name: 'Cabin Marks' })).toBeInTheDocument()
    expect(screen.getByText('Alpha body')).toBeInTheDocument()
    expect(screen.getByText('Beta body')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Got it' }).className).toBe(KIT_BTN)
  })

  it("keeps the Summer board header's own look there", () => {
    render(<LegendGuideButton sections={SECTIONS} look="boardHeader" />)
    expect(screen.getByTitle('Show visual guide').className).toBe(BUTTON_LOOK.lodgeGhostIcon)
  })

  it('closes on Got it', async () => {
    render(<LegendGuideButton sections={SECTIONS} />)
    fireEvent.click(screen.getByTitle('Show visual guide'))
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }))
    await waitFor(() =>
      expect(screen.queryByRole('heading', { name: 'Visual Guide' })).not.toBeInTheDocument()
    )
  })
})

describe('LegendGuideEntry', () => {
  it('draws the 12-wide icon column and title', () => {
    const { container } = render(
      <LegendGuideEntry icon={<span>I</span>} title="Entry title" iconClass="text-red-500">
        <p>Body</p>
      </LegendGuideEntry>
    )
    const root = container.firstElementChild as HTMLElement
    expect(root.className).toBe('flex items-start gap-4')
    const col = root.firstElementChild as HTMLElement
    expect(col.className).toBe('flex w-12 flex-shrink-0 justify-center text-red-500')
    const title = screen.getByText('Entry title')
    expect(title.tagName).toBe('P')
    expect(title.className).toBe('text-foreground font-medium')
  })

  it('keeps the trailing space when no iconClass is given', () => {
    const { container } = render(
      <LegendGuideEntry icon={<span>I</span>} title="T">
        x
      </LegendGuideEntry>
    )
    expect((container.firstElementChild!.firstElementChild as HTMLElement).className).toBe(
      'flex w-12 flex-shrink-0 justify-center '
    )
  })
})
