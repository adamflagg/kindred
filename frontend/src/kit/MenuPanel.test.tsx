import { render } from '@testing-library/react'
import { createRef } from 'react'
import { describe, expect, it } from 'vitest'

import { MenuPanel, type MenuPanelVariant } from './MenuPanel'
import { MENU_CARD, MENU_FRAME } from './menuStyles'
import { entries } from './registry/overlays'

/** Where each menu hangs, and how wide it is. Its card is the one of every menu. */
const MENUS: Array<[MenuPanelVariant, string]> = [
  ['nav-left', 'animate-scale-in absolute top-full left-0 z-50 mt-2 w-52'],
  ['nav-right', 'animate-scale-in absolute top-full right-0 z-50 mt-2 w-64'],
  [
    'view-as',
    'animate-scale-in absolute top-full right-0 z-50 mt-2 flex max-h-[calc(100vh-5rem)] w-72 flex-col',
  ],
  [
    'view-as-low',
    'animate-scale-in absolute top-full right-0 z-50 mt-[4.6rem] flex max-h-[calc(100vh-5rem)] w-72 flex-col',
  ],
  ['graph-display', 'absolute right-0 z-30 mt-1 w-56'],
  ['graph-export', 'absolute right-0 z-30 mt-1 w-44'],
  ['context-submenu', 'animate-scale-in absolute left-full ml-1 min-w-[160px]'],
]

/** Panels that hold settings, a form or a status, not a menu's rows: left as they are. */
const OTHERS: Array<[MenuPanelVariant, string]> = [
  [
    'csv-pipeline',
    'absolute top-full right-0 z-50 mt-1 w-72 rounded-xl border border-border bg-card p-3 shadow-lodge',
  ],
  [
    'solver-columns',
    'absolute top-[calc(100%+6px)] right-0 z-20 w-[620px] rounded-xl border border-border bg-card text-foreground p-3 shadow-lodge-lg',
  ],
  [
    'hub-tip',
    'card-lodge shadow-lodge-lg animate-fade-in absolute bottom-full left-0 mb-2 w-64 p-3 text-sm',
  ],
  ['scenario-editor', 'absolute top-full z-30 mt-1 shadow-lg rounded-[10px] left-0'],
]

describe('MenuPanel', () => {
  it.each(MENUS)('%s is the one menu card, in its own place', (variant, place) => {
    const { container } = render(<MenuPanel variant={variant}>Emma Johnson</MenuPanel>)
    const root = container.firstElementChild as HTMLElement
    expect(root.className).toBe(`${MENU_CARD} ${place}`)
    expect(root.textContent).toBe('Emma Johnson')
  })

  it("the graph's filter is the same card with no room inside: its lines run from side to side", () => {
    const { container } = render(<MenuPanel variant="graph-filter">x</MenuPanel>)
    expect((container.firstElementChild as HTMLElement).className).toBe(
      `${MENU_FRAME} absolute top-full right-0 z-30 mt-1 w-80 overflow-hidden`
    )
  })

  it.each(OTHERS)('%s is not a menu and keeps its look', (variant, classes) => {
    const { container } = render(<MenuPanel variant={variant}>x</MenuPanel>)
    expect((container.firstElementChild as HTMLElement).className).toBe(classes)
  })

  it('context-submenu flies out to the left on request', () => {
    const { container } = render(
      <MenuPanel variant="context-submenu" align="right">
        x
      </MenuPanel>
    )
    expect((container.firstElementChild as HTMLElement).className).toBe(
      `${MENU_CARD} animate-scale-in absolute right-full mr-1 min-w-[160px]`
    )
  })

  it('scenario-editor drops the card chrome', () => {
    const { container } = render(
      <MenuPanel variant="scenario-editor" align="right">
        x
      </MenuPanel>
    )
    const cls = (container.firstElementChild as HTMLElement).className
    expect(cls).toBe('absolute top-full z-30 mt-1 shadow-lg rounded-[10px] right-0')
    expect(cls).not.toContain('bg-card')
  })

  it('ref, role, aria-label, data-testid and style pass through', () => {
    const ref = createRef<HTMLDivElement>()
    const { container } = render(
      <MenuPanel
        variant="graph-filter"
        ref={ref}
        role="dialog"
        aria-label="Graph filter"
        data-testid="t"
        style={{ width: '320px' }}
      >
        x
      </MenuPanel>
    )
    const root = container.firstElementChild as HTMLElement
    expect(ref.current).toBe(root)
    expect(root.getAttribute('role')).toBe('dialog')
    expect(root.getAttribute('aria-label')).toBe('Graph filter')
    expect(root.getAttribute('data-testid')).toBe('t')
    expect(root.style.width).toBe('320px')
  })

  it('every menu is final in the registry; what is not a menu still waits', () => {
    const final: readonly MenuPanelVariant[] = [...MENUS.map(([v]) => v), 'graph-filter']
    const waiting = OTHERS.map(([v]) => v)
    const mine = entries.filter((e) => e.export === 'MenuPanel')
    const of = (status: string) => mine.filter((e) => e.status === status).map((e) => e.variant)
    expect(of('final').sort()).toEqual([...final].sort())
    expect(of('provisional').sort()).toEqual([...waiting].sort())
  })
})
