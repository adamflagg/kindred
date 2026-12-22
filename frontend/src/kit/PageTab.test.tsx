import { fireEvent, render, screen } from '@testing-library/react'
import { Info } from 'lucide-react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { KIT_TABBAR } from './tokens'
import { PAGE_TAB_BAR, PAGE_TAB_PART, PageTab, type PageTabLook } from './PageTab'

const tokens = (s: string | null | undefined) => new Set((s ?? '').split(/\s+/).filter(Boolean))
const noop = () => undefined

interface LookRow {
  look: PageTabLook
  base: string
  on: string
  off: string
}

const LOOKS: readonly LookRow[] = [
  {
    look: 'pill',
    base: 'flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-all duration-200',
    on: 'bg-primary text-primary-foreground shadow-lodge-sm',
    off: 'text-muted-foreground hover:text-foreground hover:bg-forest-50/50 dark:hover:bg-forest-800/60',
  },
  {
    look: 'pill-session',
    base: 'flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-all duration-200',
    on: 'bg-primary text-primary-foreground shadow-lodge-sm',
    off: 'text-muted-foreground hover:text-foreground hover:bg-forest-50/50 dark:hover:bg-forest-950/30',
  },
  {
    look: 'sub',
    base: 'flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-all duration-200',
    on: 'bg-primary text-primary-foreground shadow-lodge-sm',
    off: 'text-muted-foreground hover:text-foreground hover:bg-muted dark:hover:bg-muted/80',
  },
  {
    look: 'raised',
    base: 'flex flex-1 items-center justify-center gap-2 rounded-md px-4 py-2.5 text-sm font-semibold transition-colors sm:flex-none sm:px-3.5',
    on: 'bg-card text-forest-800 dark:text-forest-200 shadow-sm',
    off: 'text-muted-foreground hover:text-foreground',
  },
  {
    look: 'on-band',
    base: 'inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold transition-colors',
    on: 'bg-white text-forest-800 shadow-sm',
    off: 'text-forest-200 hover:bg-white/10',
  },
  {
    look: 'on-band-icon',
    base: 'flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-all',
    on: 'text-forest-800 bg-white',
    off: 'text-white/70 hover:bg-white/10 hover:text-white',
  },
  {
    look: 'underline-forest',
    base: 'relative -mb-px inline-flex items-center gap-2 rounded-t-lg border-b-2 px-5 py-3 font-medium transition-all duration-200',
    on: 'border-forest-500 text-forest-700 dark:text-forest-400 bg-forest-50/50 dark:bg-forest-900/20',
    off: 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200',
  },
  {
    look: 'underline-filled',
    base: 'flex items-center gap-2 rounded-t-lg px-4 py-2.5 text-sm font-medium transition-colors',
    on: 'bg-forest-100 text-forest-800 dark:bg-forest-800 dark:text-forest-200 border-forest-500 border-b-2',
    off: 'text-muted-foreground hover:bg-muted hover:text-foreground border-b-2 border-transparent',
  },
  {
    look: 'underline-blue',
    base: 'border-b-2 px-3 py-2 text-sm font-medium transition-colors',
    on: 'border-blue-500 text-blue-700 dark:text-blue-400',
    off: 'text-muted-foreground hover:text-foreground border-transparent',
  },
  {
    look: 'underline-amber',
    base: 'px-4 py-2 text-sm font-medium transition-colors',
    on: 'border-b-2 border-amber-500 text-amber-700 dark:text-amber-400',
    off: 'text-bark-500 hover:text-bark-700 dark:text-bark-400 dark:hover:text-bark-200',
  },
  {
    look: 'fold',
    base: 'inline-flex items-baseline gap-2 whitespace-nowrap rounded-lg border px-2.5 py-[5px] text-[13.5px] font-bold text-foreground cursor-pointer',
    on: 'bg-forest-100 border-forest-700/25 dark:bg-forest-900/40 dark:border-forest-300/30',
    off: 'border-transparent hover:bg-muted/50',
  },
  {
    look: 'jump',
    base: 'inline-flex h-5 items-center gap-1 rounded-md px-2 text-xs leading-4 whitespace-nowrap no-underline',
    on: 'bg-primary text-primary-foreground font-semibold',
    off: 'text-muted-foreground hover:text-foreground font-medium',
  },
  {
    look: 'tint-strip',
    base: 'flex flex-shrink-0 items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold whitespace-nowrap transition-colors',
    on: 'bg-forest-100 dark:bg-forest-900/40 text-forest-800 dark:text-forest-200',
    off: 'bg-muted/50 dark:bg-muted text-muted-foreground hover:bg-muted',
  },
  {
    look: 'tint-side',
    base: 'block w-full rounded-lg px-4 py-3.5 text-left transition-colors',
    on: 'bg-forest-100 dark:bg-forest-900/40 text-forest-800 dark:text-forest-200',
    off: 'text-muted-foreground hover:bg-muted/50 dark:hover:bg-muted',
  },
]

function button(look: PageTabLook, active: boolean) {
  return (
    <PageTab look={look} active={active} onClick={noop} data-testid="tab">
      Overview
    </PageTab>
  )
}

describe('PageTab', () => {
  it('covers every look', () => {
    expect(LOOKS.map((l) => l.look).sort()).toEqual(
      [
        'pill',
        'pill-session',
        'sub',
        'raised',
        'on-band',
        'on-band-icon',
        'underline-forest',
        'underline-filled',
        'underline-blue',
        'underline-amber',
        'fold',
        'jump',
        'tint-strip',
        'tint-side',
      ].sort()
    )
  })

  it.each(LOOKS)("$look draws today's on and off classes", ({ look, base, on, off }) => {
    const { rerender } = render(button(look, true))
    expect(tokens(screen.getByTestId('tab').getAttribute('class'))).toEqual(tokens(`${base} ${on}`))
    rerender(button(look, false))
    expect(tokens(screen.getByTestId('tab').getAttribute('class'))).toEqual(
      tokens(`${base} ${off}`)
    )
  })

  it('a Link tab passes aria-current and adds nothing', () => {
    render(
      <MemoryRouter>
        <PageTab look="pill" to="/x" active aria-current="page">
          Rules
        </PageTab>
      </MemoryRouter>
    )
    const a = screen.getByRole('link')
    expect(a.tagName).toBe('A')
    expect(a.getAttribute('href')).toBe('/x')
    expect(a.getAttribute('aria-current')).toBe('page')
    expect(a.hasAttribute('type')).toBe(false)
  })

  it('a Link tab with no aria-current has none', () => {
    render(
      <MemoryRouter>
        <PageTab look="pill" to="/x" active={false}>
          Rules
        </PageTab>
      </MemoryRouter>
    )
    expect(screen.getByRole('link').hasAttribute('aria-current')).toBe(false)
  })

  it('a route tab lets the router decide', () => {
    const base = LOOKS[0]
    if (!base) throw new Error('no looks')
    const tab = (
      <PageTab look="pill" to="/x/rules" active="route">
        Rules
      </PageTab>
    )
    const { unmount } = render(<MemoryRouter initialEntries={['/x/rules']}>{tab}</MemoryRouter>)
    let a = screen.getByRole('link')
    expect(tokens(a.getAttribute('class'))).toEqual(tokens(`${base.base} ${base.on}`))
    expect(a.getAttribute('aria-current')).toBe('page')
    unmount()
    render(<MemoryRouter initialEntries={['/x/other']}>{tab}</MemoryRouter>)
    a = screen.getByRole('link')
    expect(tokens(a.getAttribute('class'))).toEqual(tokens(`${base.base} ${base.off}`))
    expect(a.hasAttribute('aria-current')).toBe(false)
    expect(a.classList.contains('active')).toBe(false)
  })

  it('a button tab carries only what it is given', () => {
    const onClick = vi.fn()
    const { rerender } = render(
      <PageTab look="underline-blue" active onClick={onClick}>
        Parse
      </PageTab>
    )
    const b = screen.getByRole('button')
    for (const attr of ['type', 'role', 'id', 'aria-selected', 'aria-controls', 'data-active'])
      expect(b.hasAttribute(attr), attr).toBe(false)
    fireEvent.click(b)
    expect(onClick).toHaveBeenCalledTimes(1)
    rerender(
      <PageTab
        look="pill-session"
        active
        onClick={onClick}
        type="button"
        role="tab"
        id="t1"
        aria-selected
        aria-controls="p1"
        data-active="true"
        title="Hello"
        disabled
      >
        Parse
      </PageTab>
    )
    const t = screen.getByRole('tab')
    expect(t.getAttribute('type')).toBe('button')
    expect(t.getAttribute('id')).toBe('t1')
    expect(t.getAttribute('aria-selected')).toBe('true')
    expect(t.getAttribute('aria-controls')).toBe('p1')
    expect(t.getAttribute('data-active')).toBe('true')
    expect(t.getAttribute('title')).toBe('Hello')
    expect((t as HTMLButtonElement).disabled).toBe(true)
  })

  it('pill hides its icon and wraps the label only with an icon', () => {
    const { container, rerender } = render(
      <PageTab look="pill" active onClick={noop} icon={Info}>
        Rules
      </PageTab>
    )
    const svg = container.querySelector('svg')
    expect(svg?.getAttribute('aria-hidden')).toBe('true')
    expect(tokens(svg?.getAttribute('class'))).toEqual(tokens('lucide lucide-info h-4 w-4'))
    expect(container.querySelector('button > span')?.textContent).toBe('Rules')
    rerender(
      <PageTab look="pill" active onClick={noop}>
        Rules
      </PageTab>
    )
    expect(container.querySelector('button > span')).toBeNull()
    expect(container.querySelector('button')?.innerHTML).toBe('Rules')
  })

  it('pill-session and sub wrap the label', () => {
    for (const look of ['pill-session', 'sub'] as const) {
      const { container, unmount } = render(
        <PageTab look={look} active onClick={noop}>
          Rules
        </PageTab>
      )
      expect(container.querySelector('button > span')?.textContent).toBe('Rules')
      unmount()
    }
  })

  it('pill-session icon is 4, sub icon is 3.5', () => {
    const a = render(
      <PageTab look="pill-session" active onClick={noop} icon={Info}>
        Rules
      </PageTab>
    )
    expect(a.container.querySelector('svg')?.getAttribute('class')).toContain('h-4 w-4')
    a.unmount()
    const b = render(
      <PageTab look="sub" active onClick={noop} icon={Info}>
        Rules
      </PageTab>
    )
    expect(b.container.querySelector('svg')?.getAttribute('class')).toContain('h-3.5 w-3.5')
  })

  it('on-band-icon hides the label below sm', () => {
    const { container } = render(
      <PageTab look="on-band-icon" active onClick={noop} icon={Info}>
        Grid
      </PageTab>
    )
    expect(container.querySelector('button > span')?.getAttribute('class')).toBe('hidden sm:inline')
  })

  it('raised keeps eight Manage tabs on one row: small text, a 16 px icon and a bare label', () => {
    const { container } = render(
      <PageTab look="raised" active onClick={noop} icon={Info}>
        Sync
      </PageTab>
    )
    const tab = container.querySelector('button')
    expect(tab).toHaveClass('text-sm', 'sm:px-3.5')
    expect(tab?.className).not.toMatch(/sm:text-|sm:px-5/)
    const icon = container.querySelector('svg')
    expect(icon).toHaveClass('h-4', 'w-4')
    expect(icon?.getAttribute('class')).not.toContain('sm:')
    expect(container.querySelector('button > span')).toBeNull()
  })

  it('count draws per look', () => {
    const pill = render(
      <PageTab look="pill" active onClick={noop} count={2}>
        Rules
      </PageTab>
    )
    expect(pill.container.querySelector('button')?.textContent).toBe('Rules 2')
    expect(pill.container.querySelector('button > span')?.getAttribute('class')).toBe(
      'font-normal opacity-75'
    )
    pill.unmount()
    const band = render(
      <PageTab look="on-band" active onClick={noop} count={5}>
        People
      </PageTab>
    )
    expect(band.container.querySelector('button')?.innerHTML).toBe(
      'People<span class="font-medium tabular-nums opacity-75">5</span>'
    )
    band.unmount()
    const strip = render(
      <PageTab look="tint-strip" active onClick={noop} count={3}>
        Rules
      </PageTab>
    )
    expect(strip.container.querySelector('button')?.innerHTML).toBe(
      'Rules<span class="text-sm opacity-60">(3)</span>'
    )
  })

  it('fold draws its caret', () => {
    const on = render(
      <PageTab look="fold" active onClick={noop}>
        Income
      </PageTab>
    )
    expect(on.container.querySelector('button')?.innerHTML).toBe(
      'Income<span class="text-muted-foreground text-[11px] font-normal">▴</span>'
    )
    on.unmount()
    const off = render(
      <PageTab look="fold" active={false} onClick={noop}>
        Income
      </PageTab>
    )
    expect(off.container.querySelector('span')?.textContent).toBe('▸')
  })

  it('tint-side draws icon, label and meta', () => {
    const { container } = render(
      <PageTab look="tint-side" active onClick={noop} icon={Info} meta="3 rules">
        Awards
      </PageTab>
    )
    const root = container.querySelector('button')
    const wrap = root?.firstElementChild
    expect(wrap?.getAttribute('class')).toBe('flex items-center gap-3')
    expect(wrap?.children[0]?.getAttribute('class')).toContain('h-5 w-5')
    const col = wrap?.children[1]
    expect(col?.getAttribute('class')).toBe('flex-1')
    expect(col?.children[0]?.getAttribute('class')).toBe('text-base font-semibold')
    expect(col?.children[0]?.textContent).toBe('Awards')
    expect(col?.children[1]?.getAttribute('class')).toBe('text-muted-foreground mt-0.5 text-sm')
    expect(col?.children[1]?.textContent).toBe('3 rules')
  })

  it("bars and parts hold today's strings", () => {
    expect(PAGE_TAB_BAR).toEqual({
      row: 'flex flex-wrap items-center gap-1.5',
      'row-top': 'flex flex-wrap gap-1.5',
      'rule-row': `${KIT_TABBAR} flex flex-wrap items-center gap-1`,
      'sub-rule': 'border-border/50 border-b py-2.5',
      'sub-well':
        'bg-muted/50 dark:bg-muted/30 border-border/50 flex w-fit items-center gap-1 rounded-xl border p-1',
      'raised-well':
        'bg-muted/50 dark:bg-muted flex w-full flex-wrap gap-1.5 rounded-lg p-1.5 sm:w-fit',
      'on-band': 'flex flex-wrap gap-1',
      'on-band-well': 'flex items-center gap-2 rounded-xl bg-white/10 p-1',
      'underline-forest-rule': 'border-border/70 mb-5 border-b',
      'underline-forest': 'flex gap-1 text-sm',
      'underline-filled': 'border-border flex items-center gap-1 border-b px-4',
      'underline-blue': 'border-border flex gap-1 border-b',
      'underline-amber': 'border-bark-200 dark:border-bark-700 flex border-b px-6',
      fold: '-mx-1.5 -my-1 flex flex-wrap items-stretch gap-1',
      'jump-bar':
        'bg-background sticky top-[var(--app-chrome-h,0px)] z-10 flex [scrollbar-width:none] flex-nowrap gap-2.5 overflow-x-auto py-[5px]',
      jump: 'border-border flex h-[26px] shrink-0 items-center gap-0.5 rounded-[9px] border bg-[color-mix(in_oklab,var(--color-muted)_55%,transparent)] p-0.5 whitespace-nowrap',
      'tint-strip': '-mx-1 flex scrollbar-none gap-2 overflow-x-auto px-1 pb-2',
      'tint-side': 'sticky top-4 space-y-1.5',
    })
    expect(PAGE_TAB_PART).toEqual({
      foldMeta: 'text-muted-foreground text-xs font-normal',
      foldMetaPills: '[&>span]:text-[11px]',
      jumpLabel: 'text-muted-foreground px-[5px] text-[11.5px] font-bold whitespace-nowrap',
    })
  })
})
