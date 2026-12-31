import { render } from '@testing-library/react'
import { createRef } from 'react'
import { describe, expect, it } from 'vitest'

import { MenuPanel, type MenuPanelVariant } from './MenuPanel'
import { entries } from './registry/overlays'

const PANELS: Array<[MenuPanelVariant, string]> = [
  [
    'nav-left',
    'card-lodge shadow-lodge-lg animate-scale-in absolute top-full left-0 z-50 mt-2 w-52 p-2',
  ],
  [
    'nav-right',
    'card-lodge shadow-lodge-lg animate-scale-in absolute top-full right-0 z-50 mt-2 w-64 p-2',
  ],
  [
    'view-as',
    'card-lodge shadow-lodge-lg animate-scale-in text-foreground absolute top-full right-0 z-50 mt-2 flex max-h-[calc(100vh-5rem)] w-72 flex-col p-2',
  ],
  [
    'view-as-low',
    'card-lodge shadow-lodge-lg animate-scale-in text-foreground absolute top-full right-0 z-50 mt-[4.6rem] flex max-h-[calc(100vh-5rem)] w-72 flex-col p-2',
  ],
  [
    'graph-display',
    'border-border bg-card shadow-lodge-md absolute right-0 z-30 mt-1 w-52 overflow-hidden rounded-xl border p-2',
  ],
  [
    'graph-export',
    'border-border bg-card shadow-lodge-md absolute right-0 z-30 mt-1 w-44 overflow-hidden rounded-xl border',
  ],
  [
    'graph-filter',
    'border-border bg-background absolute top-full right-0 z-30 mt-1 w-80 overflow-hidden rounded-lg border shadow-lg',
  ],
  [
    'csv-pipeline',
    'absolute top-full right-0 z-50 mt-1 w-72 rounded-xl border border-border bg-card p-3 shadow-lodge',
  ],
  [
    'context-submenu',
    'card-lodge shadow-lodge-lg animate-scale-in absolute left-full ml-1 min-w-[160px] p-1',
  ],
  [
    'solver-columns',
    'absolute top-[calc(100%+6px)] right-0 z-20 w-[620px] rounded-xl border border-border bg-card text-foreground p-3 shadow-lodge-lg',
  ],
  [
    'hub-tip',
    'card-lodge shadow-lodge-lg animate-fade-in absolute bottom-full left-0 mb-2 w-64 p-3 text-sm',
  ],
]

describe('MenuPanel', () => {
  it.each(PANELS)("%s carries today's classes", (variant, classes) => {
    const { container } = render(<MenuPanel variant={variant}>Emma Johnson</MenuPanel>)
    const root = container.firstElementChild as HTMLElement
    expect(root.className).toBe(classes)
    expect(root.textContent).toBe('Emma Johnson')
  })

  it('scenario aligns left by default and right on request', () => {
    const base = 'absolute top-full z-30 mt-1 shadow-lg bg-card border-border rounded-lg border p-2'
    const left = render(<MenuPanel variant="scenario">x</MenuPanel>)
    expect((left.container.firstElementChild as HTMLElement).className).toBe(`${base} left-0`)
    const right = render(
      <MenuPanel variant="scenario" align="right">
        x
      </MenuPanel>
    )
    expect((right.container.firstElementChild as HTMLElement).className).toBe(`${base} right-0`)
  })

  it('context-submenu flies out to the left on request', () => {
    const { container } = render(
      <MenuPanel variant="context-submenu" align="right">
        x
      </MenuPanel>
    )
    expect((container.firstElementChild as HTMLElement).className).toBe(
      'card-lodge shadow-lodge-lg animate-scale-in absolute right-full mr-1 min-w-[160px] p-1'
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

  it('every MenuPanel variant has an overlays registry entry', () => {
    const variants = [...PANELS.map((p) => p[0]), 'scenario', 'scenario-editor']
    for (const v of variants) {
      const e = entries.find((x) => x.id === `popover.menu-${v}`)
      expect(e, v).toBeDefined()
      expect(e).toMatchObject({ export: 'MenuPanel', variant: v, status: 'provisional' })
    }
  })
})
