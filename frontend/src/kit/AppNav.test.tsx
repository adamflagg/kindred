import { act, fireEvent, render, screen } from '@testing-library/react'
import { Eye } from 'lucide-react'
import { startTransition, useState } from 'react'
import { MemoryRouter, useLocation, useNavigate } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  AppBar,
  NAV_MENU_ICON,
  NavIconButton,
  NavLinkItem,
  NavLinkRow,
  NavMenuCheck,
  NavMenuHead,
  NavMenuTrigger,
  PreviewStrip,
  PreviewStripButton,
  StickyNav,
  SubBar,
  SubBarField,
  SubBarGroup,
} from './AppNav'
import { PageTab } from './PageTab'
import { entries } from './registry/chrome'

const set = (s: string) => new Set(s.split(/\s+/).filter(Boolean))
const classSet = (el: Element) =>
  new Set([...set(el.getAttribute('class') ?? '')].filter((c) => !c.startsWith('lucide')))
const expectClasses = (el: Element, expected: string) => expect(classSet(el)).toEqual(set(expected))

describe('AppNav (nav capture)', () => {
  it('AppBar: nav.backdrop-lodge, max-w-7xl container, h-16 row, left and right groups', () => {
    const { container } = render(<AppBar left={<span>L</span>} right={<span>R</span>} />)
    const nav = container.firstElementChild!
    expect(nav.tagName).toBe('NAV')
    expectClasses(nav, 'backdrop-lodge border-border/50 relative border-b')
    const box = nav.firstElementChild!
    expectClasses(box, 'mx-auto max-w-7xl px-4 sm:px-6 lg:px-8')
    const row = box.firstElementChild!
    expectClasses(row, 'flex h-16 justify-between')
    expectClasses(row.children[0]!, 'flex items-center gap-2 sm:gap-4')
    expectClasses(row.children[1]!, 'flex items-center gap-2')
    expect(row.children[0]!.textContent).toBe('L')
    expect(row.children[1]!.textContent).toBe('R')
  })

  it('NavLinkItem: nav-link-lodge, plus active when active', () => {
    render(
      <MemoryRouter>
        <NavLinkItem to="/a" active>
          A
        </NavLinkItem>
        <NavLinkItem to="/b" active={false}>
          B
        </NavLinkItem>
      </MemoryRouter>
    )
    expect(screen.getByText('A').getAttribute('class')).toBe('nav-link-lodge active')
    expect(screen.getByText('B').getAttribute('class')).toBe('nav-link-lodge ')
  })

  it('NavLinkRow: flex gap-1', () => {
    const { container } = render(<NavLinkRow>x</NavLinkRow>)
    expectClasses(container.firstElementChild!, 'flex gap-1')
  })

  it('NavMenuTrigger program and user: classes; chevron rotate-180 only when open; user name block hidden below lg', () => {
    const { container, rerender } = render(
      <NavMenuTrigger variant="program" open={false} onClick={() => {}}>
        <span>Summer</span>
      </NavMenuTrigger>
    )
    const btn = container.querySelector('button')!
    expectClasses(
      btn,
      'inline-flex items-center gap-2 rounded-xl bg-white/10 px-3 py-2 text-sm font-semibold text-white transition-colors hover:bg-white/20'
    )
    expectClasses(btn.querySelector('svg')!, 'h-3 w-3 transition-transform')
    rerender(
      <NavMenuTrigger variant="program" open onClick={() => {}}>
        <span>Summer</span>
      </NavMenuTrigger>
    )
    expect(container.querySelector('svg')!.getAttribute('class')).toContain('rotate-180')

    const u = render(
      <NavMenuTrigger
        variant="user"
        open={false}
        onClick={() => {}}
        avatar={<i data-testid="av" />}
        name="Ada"
        detail="ada@example.test"
      />
    )
    const ub = u.container.querySelector('button')!
    expectClasses(
      ub,
      'flex items-center gap-2 rounded-xl px-2 py-1.5 transition-all hover:bg-white/10'
    )
    expect(ub.children[0]).toBe(screen.getByTestId('av'))
    expectClasses(ub.children[1]!, 'hidden text-left lg:block')
    expectClasses(ub.children[1]!.children[0]!, 'text-sm leading-tight font-semibold text-white')
    expectClasses(ub.children[1]!.children[1]!, 'text-xs leading-tight text-white/70')
    expectClasses(ub.children[2]!, 'h-3 w-3 text-white/70 transition-transform')
  })

  it('NavMenuHead: border-b head row, avatar slot, truncate name and detail', () => {
    const { container } = render(
      <NavMenuHead avatar={<i data-testid="av" />} name="Ada" detail="ada@example.test" />
    )
    const head = container.firstElementChild!
    expectClasses(head, 'border-border mb-2 border-b px-3 py-3')
    const row = head.firstElementChild!
    expectClasses(row, 'flex items-center gap-3')
    expect(row.children[0]).toBe(screen.getByTestId('av'))
    expectClasses(row.children[1]!, 'min-w-0 flex-1')
    expectClasses(row.children[1]!.children[0]!, 'text-foreground truncate font-semibold')
    expectClasses(row.children[1]!.children[1]!, 'text-muted-foreground truncate text-xs')
  })

  it('NAV_MENU_ICON value, NavMenuCheck (Check only when on)', () => {
    expect(NAV_MENU_ICON).toBe('text-muted-foreground h-4 w-4')
    const { container, rerender } = render(<NavMenuCheck on />)
    expectClasses(container.firstElementChild!, 'text-primary w-4 flex-shrink-0')
    expect(container.querySelector('svg')!.getAttribute('class')).toContain('h-4 w-4')
    rerender(<NavMenuCheck on={false} />)
    expect(container.querySelector('svg')).toBeNull()
  })

  it('NavIconButton: h-10 w-10 classes and aria-label', () => {
    render(
      <NavIconButton onClick={() => {}} label="Help menu">
        <i />
      </NavIconButton>
    )
    const b = screen.getByLabelText('Help menu')
    expectClasses(
      b,
      'flex h-10 w-10 items-center justify-center rounded-xl p-0 text-white/70 transition-all hover:bg-white/10 hover:text-white'
    )
  })

  it('SubBar: data-app-chrome root, h-12 row, left gap-4 and right min-w-0 gap-2', () => {
    const { container } = render(<SubBar left={<span>L</span>} right={<span>R</span>} />)
    const root = container.firstElementChild!
    expect(root.hasAttribute('data-app-chrome')).toBe(true)
    expectClasses(root, 'bg-muted/20 border-border/30 border-b')
    const box = root.firstElementChild!
    expectClasses(box, 'mx-auto max-w-7xl px-4 sm:px-6 lg:px-8')
    const row = box.firstElementChild!
    expectClasses(row, 'flex h-12 items-center justify-between')
    expectClasses(row.children[0]!, 'flex items-center gap-4')
    expectClasses(row.children[1]!, 'flex min-w-0 items-center gap-2')
  })

  it('SubBarField: gap-3 with the uppercase label', () => {
    const { container } = render(<SubBarField label="Season">ctl</SubBarField>)
    expectClasses(container.firstElementChild!, 'flex items-center gap-3')
    expectClasses(
      container.firstElementChild!.firstElementChild!,
      'text-muted-foreground text-xs font-semibold tracking-wider uppercase'
    )
  })

  it('SubBarGroup freshness and aid classes', () => {
    const a = render(<SubBarGroup variant="freshness">x</SubBarGroup>)
    expectClasses(
      a.container.firstElementChild!,
      'text-muted-foreground flex items-center gap-3 text-xs'
    )
    const b = render(<SubBarGroup variant="aid">x</SubBarGroup>)
    expectClasses(b.container.firstElementChild!, 'ml-4 flex min-w-0 items-center gap-3.5')
  })

  it('StickyNav: base classes; printHidden adds print:hidden; appChrome adds data-app-chrome', () => {
    const { container, rerender } = render(<StickyNav>x</StickyNav>)
    const el = () => container.firstElementChild!
    expectClasses(el(), 'bg-background/95 sticky top-0 z-10 backdrop-blur-sm')
    expect(el().hasAttribute('data-app-chrome')).toBe(false)
    rerender(
      <StickyNav printHidden appChrome>
        x
      </StickyNav>
    )
    expectClasses(el(), 'bg-background/95 sticky top-0 z-10 backdrop-blur-sm print:hidden')
    expect(el().hasAttribute('data-app-chrome')).toBe(true)
  })

  it('StickyNav: under the app header at the height given, and at the top of the window with none', () => {
    const { container, rerender } = render(<StickyNav>x</StickyNav>)
    const el = () => container.firstElementChild!
    expect(el().hasAttribute('style')).toBe(false)
    rerender(<StickyNav headerHeight={65}>x</StickyNav>)
    expect(el()).toHaveStyle({ top: '65px' })
    // Not on paper: a page printed while scrolled would lose a line of its list under the region.
    expectClasses(el(), 'bg-background/95 sticky top-0 z-10 backdrop-blur-sm print:static')
  })

  describe('StickyNav held under the header', () => {
    let observers: Array<{
      rowAt: (top: number) => void
      rootMargin: string | undefined
      live: boolean
    }>
    beforeEach(() => {
      observers = []
      vi.stubGlobal(
        'IntersectionObserver',
        class {
          readonly own: (typeof observers)[number]
          constructor(callback: (entries: unknown[]) => void, options?: IntersectionObserverInit) {
            this.own = {
              rowAt: (top) => act(() => callback([{ boundingClientRect: { top } }])),
              rootMargin: options?.rootMargin,
              live: false,
            }
            observers.push(this.own)
          }
          observe() {
            this.own.live = true
          }
          disconnect() {
            this.own.live = false
          }
        }
      )
    })
    afterEach(() => vi.unstubAllGlobals())

    const live = () => observers.filter((o) => o.live)
    // The page's own colour and the row's own line, out to both ends of the window: a shadow, so it never adds a
    // sideways scroll. Neither is printed: on paper the row keeps its own place.
    const STRIP =
      'before:bg-background before:shadow-background before:absolute before:inset-0 before:-z-10 before:shadow-[0_0_0_100vmax] before:[clip-path:inset(0_-100vmax)] print:before:hidden'
    const LINE =
      'after:shadow-border/50 after:absolute after:inset-x-0 after:bottom-0 after:h-px after:shadow-[0_0_0_100vmax] after:[clip-path:inset(0_-100vmax)] print:after:hidden'

    it('runs the full width of the window only while it is held', () => {
      const { container } = render(<StickyNav headerHeight={65}>x</StickyNav>)
      const el = container.firstElementChild!
      const atRest = el.className

      live()[0]!.rowAt(65)
      // z-11: above a list's own sticky z-10 head, below the z-20 band whose menus open over it. Only while held: a
      // list's head is drawn a little differently under it, and the top of the page keeps its look.
      expectClasses(el, `${atRest.replace('z-10', 'z-11')} ${STRIP} ${LINE}`)

      live()[0]!.rowAt(200)
      expect(el.className).toBe(atRest)
    })

    it('follows the header as it grows, and watches nothing where no height is given', () => {
      const { rerender } = render(<StickyNav headerHeight={65}>x</StickyNav>)
      expect(live().map((o) => o.rootMargin)).toEqual(['-66px 100% 100% 100%'])
      rerender(<StickyNav headerHeight={94}>x</StickyNav>)
      expect(live().map((o) => o.rootMargin)).toEqual(['-95px 100% 100% 100%'])
      rerender(<StickyNav>x</StickyNav>)
      expect(live()).toEqual([])
    })

    describe('a tab opens at its start', () => {
      // The row's own place is 212.4px down the page, under a 65px header, in a page scrolled to 900. jsdom lays
      // nothing out: a held row reads 65, and its own place only once it is taken out of the held position.
      const HEADER = 65
      const OWN_PLACE = 212.4
      let scrolls: Array<{ to: unknown; open: string | undefined; room: boolean }>
      const room = () => document.querySelector('[data-tab-room]')
      const setScrollY = (y: number) =>
        Object.defineProperty(window, 'scrollY', { value: y, configurable: true })
      beforeEach(() => {
        scrolls = []
        setScrollY(900)
        vi.stubGlobal(
          'scrollTo',
          vi.fn((to: unknown) => {
            scrolls.push({
              to,
              open: screen.getByTestId('content').textContent,
              room: room() !== null,
            })
          })
        )
        vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
          this: Element
        ) {
          const inPlace = (this as HTMLElement).style.position === 'static'
          return { top: inPlace ? OWN_PLACE - window.scrollY : HEADER } as DOMRect
        })
      })
      afterEach(() => {
        vi.restoreAllMocks()
        setScrollY(0)
      })

      function Links({ headerHeight }: { headerHeight?: number }) {
        const { pathname } = useLocation()
        const navigate = useNavigate()
        return (
          <>
            <StickyNav {...(headerHeight === undefined ? {} : { headerHeight })}>
              {['bunks', 'requests'].map((id) => (
                <PageTab key={id} look="pill" to={`/${id}`} active={pathname === `/${id}`}>
                  {id}
                </PageTab>
              ))}
              <button onClick={() => void navigate('/requests')}>8 need a bunk</button>
            </StickyNav>
            <button onClick={() => void navigate(-1)}>back</button>
            <div data-testid="content">{pathname}</div>
          </>
        )
      }
      const links = (headerHeight?: number) =>
        render(
          <MemoryRouter initialEntries={['/bunks']}>
            <Links {...(headerHeight === undefined ? {} : { headerHeight })} />
          </MemoryRouter>
        )
      const tab = (name: string) => screen.getByRole('link', { name })

      it('scrolls to where the row begins to stick, at once, when the new tab is drawn', () => {
        const { container } = links(HEADER)
        live()[0]!.rowAt(HEADER)
        fireEvent.click(tab('requests'))
        // 212.4 less the header, up to the next whole px so that the row is still held there.
        expect(scrolls).toEqual([
          { to: { top: 148, behavior: 'instant' }, open: '/requests', room: true },
        ])
        expect((container.firstElementChild as HTMLElement).style.position).toBe('')
      })

      it('does the same for tabs that are buttons', () => {
        function Buttons() {
          const [view, setView] = useState('housing')
          return (
            <>
              <StickyNav headerHeight={HEADER}>
                {['housing', 'roster'].map((id) => (
                  <PageTab
                    key={id}
                    look="pill"
                    role="tab"
                    active={view === id}
                    onClick={() => startTransition(() => setView(id))}
                  >
                    {id}
                  </PageTab>
                ))}
              </StickyNav>
              <div data-testid="content">{view}</div>
            </>
          )
        }
        render(<Buttons />)
        live()[0]!.rowAt(HEADER)
        fireEvent.click(screen.getByRole('tab', { name: 'roster' }))
        expect(scrolls.map((s) => [s.open, s.to])).toEqual([
          ['roster', { top: 148, behavior: 'instant' }],
        ])
      })

      it('moves nothing while the row is in its own place, on the open tab, or where no height is given', () => {
        const { unmount } = links(HEADER)
        live()[0]!.rowAt(200)
        fireEvent.click(tab('requests'))
        live()[0]!.rowAt(HEADER)
        fireEvent.click(tab('requests'))
        expect(screen.getByTestId('content')).toHaveTextContent('/requests')
        expect(scrolls).toEqual([])
        expect(room()).toBeNull()
        unmount()

        links()
        fireEvent.click(tab('requests'))
        expect(screen.getByTestId('content')).toHaveTextContent('/requests')
        expect(scrolls).toEqual([])
        expect(room()).toBeNull()
      })

      it('leaves Back, a link that is not a tab, and a tab opened in a new window where they land', () => {
        links(HEADER)
        live()[0]!.rowAt(HEADER)
        fireEvent.click(tab('requests'), { ctrlKey: true })
        fireEvent.click(screen.getByText('8 need a bunk'))
        expect(screen.getByTestId('content')).toHaveTextContent('/requests')
        fireEvent.click(screen.getByText('back'))
        expect(screen.getByTestId('content')).toHaveTextContent('/bunks')
        expect(scrolls).toEqual([])
      })

      it('keeps the page long enough for a tab still loading, until the page is back at its top', () => {
        links(HEADER)
        expect(room()).toBeNull()
        live()[0]!.rowAt(HEADER)
        fireEvent.click(tab('requests'))
        // From the held row to the bottom of the window; nothing to see, nothing to click, not on paper.
        expect(room()).toHaveStyle({ height: `${String(window.innerHeight - HEADER)}px` })
        expectClasses(room()!, 'pointer-events-none absolute top-0 left-0 w-px print:hidden')

        setScrollY(40)
        fireEvent.scroll(window)
        expect(room()).not.toBeNull()
        setScrollY(0)
        fireEvent.scroll(window)
        expect(room()).toBeNull()
      })

      it('stays at the start when the tab draws a line late, until the page is scrolled', () => {
        // A browser holds what is in view in place and scrolls the page by the height of what is drawn above it.
        const anchoring = () => document.body.style.getPropertyValue('overflow-anchor')
        const { unmount } = links(HEADER)
        live()[0]!.rowAt(HEADER)
        fireEvent.click(tab('requests'))
        expect(anchoring()).toBe('none')
        // The page's own scroll to the start is not the reader's.
        setScrollY(148)
        fireEvent.scroll(window)
        expect(anchoring()).toBe('none')
        setScrollY(160)
        fireEvent.scroll(window)
        expect(anchoring()).toBe('')

        fireEvent.click(tab('bunks'))
        expect(anchoring()).toBe('none')
        unmount()
        expect(anchoring()).toBe('')
      })
    })
  })

  it('PreviewStrip shell: testId, dark: partners, h-7 container, truncate message, flex-1 spacer then actions', () => {
    const { container } = render(
      <PreviewStrip
        variant="shell"
        icon={Eye}
        message="Viewing"
        actions={<button>Go</button>}
        testId="view-as-strip"
      />
    )
    const root = container.firstElementChild!
    expect(root.getAttribute('data-testid')).toBe('view-as-strip')
    expectClasses(
      root,
      'text-forest-900 border-b border-amber-600 bg-amber-500 text-xs font-semibold dark:border-amber-700 dark:bg-amber-600'
    )
    const row = root.firstElementChild!
    expectClasses(row, 'mx-auto flex h-7 max-w-7xl items-center gap-2 px-4 sm:px-6 lg:px-8')
    expectClasses(row.children[0]!, 'h-3.5 w-3.5 flex-shrink-0')
    expectClasses(row.children[1]!, 'truncate')
    expectClasses(row.children[2]!, 'flex-1')
    expect(row.children[3]!.tagName).toBe('BUTTON')
  })

  it('PreviewStrip popout: one row, font-bold, plain span', () => {
    const { container } = render(<PreviewStrip variant="popout" icon={Eye} message="Previewing" />)
    const root = container.firstElementChild!
    expectClasses(
      root,
      'text-forest-900 flex items-center gap-2 border-b border-amber-600 bg-amber-500 px-3 py-1.5 text-xs font-bold'
    )
    expectClasses(root.children[0]!, 'h-3.5 w-3.5 flex-shrink-0')
    expect(root.children[1]!.tagName).toBe('SPAN')
    expect(root.children[1]!.hasAttribute('class')).toBe(false)
  })

  it('PreviewStripButton classes', () => {
    render(<PreviewStripButton onClick={() => {}}>Switch</PreviewStripButton>)
    expectClasses(
      screen.getByRole('button'),
      'flex items-center gap-1 rounded px-2 py-0.5 hover:bg-amber-400 dark:hover:bg-amber-500'
    )
  })

  it('registry has an entry for all 14 runtime exports', () => {
    const exported = [
      'AppBar',
      'NavLinkRow',
      'NavLinkItem',
      'NavMenuTrigger',
      'NavMenuHead',
      'NAV_MENU_ICON',
      'NavMenuCheck',
      'NavIconButton',
      'SubBar',
      'SubBarField',
      'SubBarGroup',
      'StickyNav',
      'PreviewStrip',
      'PreviewStripButton',
    ]
    const have = new Set(entries.filter((e) => e.family === 'nav').map((e) => e.export))
    for (const name of exported) expect(have.has(name)).toBe(true)
    expect(entries.filter((e) => e.family === 'nav')).toHaveLength(17)
  })
})
