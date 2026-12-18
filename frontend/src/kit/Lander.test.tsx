import { render, screen } from '@testing-library/react'
import { Tent } from 'lucide-react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'

import {
  LanderFigure,
  LanderFigureStrip,
  LanderGroup,
  LanderRow,
  LanderStatusHead,
  type LanderFigureColumn,
  type LanderTone,
} from './Lander'

const set = (s: string) => new Set(s.split(/\s+/).filter(Boolean))
const classSet = (el: Element) => set(el.getAttribute('class') ?? '')
const expectClasses = (el: Element, expected: string) => expect(classSet(el)).toEqual(set(expected))
const expectSuperset = (el: Element, expected: string) => {
  const got = classSet(el)
  for (const c of set(expected)) expect(got.has(c)).toBe(true)
}

const tone: LanderTone = {
  bg: 'bg-forest-50 dark:bg-forest-900/50',
  border: 'border-forest-200 dark:border-forest-700',
  text: 'text-forest-700 dark:text-forest-200',
  iconBg: 'bg-forest-100 dark:bg-forest-700',
}

describe('Lander', () => {
  it('LanderGroup draws the row-group rule', () => {
    const { container } = render(
      <LanderGroup>
        <span>Session 2</span>
      </LanderGroup>
    )
    expectClasses(
      container.firstElementChild!,
      'border-b border-stone-200/80 last:border-b-0 dark:border-stone-700/80'
    )
    expect(screen.getByText('Session 2')).toBeTruthy()
  })

  it('summer head: inline subtitle, count right', () => {
    const { container } = render(
      <LanderStatusHead
        variant="summer"
        tone={tone}
        icon={Tent}
        label="Upcoming"
        subtitle="Ready for bunking"
        count={3}
      />
    )
    const outer = container.firstElementChild!
    expectClasses(
      outer,
      'flex items-center gap-2.5 px-3 py-2 sm:gap-3 sm:px-4 sm:py-2.5 bg-forest-50 dark:bg-forest-900/50 border-b border-forest-200 dark:border-forest-700'
    )
    const iconBox = outer.children[0]!
    expectClasses(iconBox, 'rounded-lg p-1 sm:p-1.5 bg-forest-100 dark:bg-forest-700')
    expectSuperset(
      iconBox.firstElementChild!,
      'h-3.5 w-3.5 sm:h-4 sm:w-4 text-forest-700 dark:text-forest-200'
    )
    const body = outer.children[1]!
    expectClasses(body, 'min-w-0 flex-1')
    expect(Array.from(body.children).map((c) => c.textContent)).toEqual([
      'Upcoming',
      'Ready for bunking',
    ])
    expectClasses(
      body.children[0]!,
      'text-xs font-semibold sm:text-sm text-forest-700 dark:text-forest-200'
    )
    expectClasses(body.children[1]!, 'text-muted-foreground ml-2 hidden text-xs sm:inline')
    const count = outer.children[2]!
    expect(count.textContent).toBe('3')
    expectClasses(
      count,
      'text-xs font-semibold sm:text-sm text-forest-700 dark:text-forest-200 tabular-nums'
    )
  })

  it('weekend head: h2 with the count inside, subtitle below', () => {
    const { container } = render(
      <LanderStatusHead
        variant="weekend"
        tone={tone}
        icon={Tent}
        label="Upcoming"
        subtitle="Ready for bunking"
        count={2}
      />
    )
    const outer = container.firstElementChild!
    expectClasses(
      outer,
      'flex items-center gap-3 border-b px-4 py-2.5 bg-forest-50 dark:bg-forest-900/50 border-forest-200 dark:border-forest-700'
    )
    const iconBox = outer.children[0]!
    expectClasses(
      iconBox,
      'flex h-7 w-7 items-center justify-center rounded-lg bg-forest-100 dark:bg-forest-700'
    )
    expectSuperset(iconBox.firstElementChild!, 'h-4 w-4 text-forest-700 dark:text-forest-200')
    const body = outer.children[1]!
    expectClasses(body, 'min-w-0')
    const h2 = body.querySelector('h2')!
    expectClasses(h2, 'text-sm font-bold text-forest-700 dark:text-forest-200')
    const countSpan = h2.querySelector('span')!
    expect(countSpan.textContent).toBe('2')
    expectClasses(countSpan, 'ml-2 font-semibold tabular-nums opacity-70')
    const p = body.querySelector('p')!
    expect(p.textContent).toBe('Ready for bunking')
    expectClasses(p, 'text-muted-foreground text-xs')
  })

  it('summer row: frame, tile and nudging chevron', () => {
    const { container } = render(
      <MemoryRouter>
        <LanderRow
          variant="summer"
          to="/summer/session/session-2"
          className="hover:bg-forest-50/50 opacity-70"
          tileClass="bg-forest-100 dark:bg-forest-800/60"
          icon={<Tent className="h-4 w-4" />}
        >
          <div>Session 2</div>
        </LanderRow>
      </MemoryRouter>
    )
    const link = container.querySelector('a')!
    expect(link.getAttribute('href')).toBe('/summer/session/session-2')
    expectSuperset(link, 'group block transition-all duration-200 hover:bg-forest-50/50 opacity-70')
    const inner = link.firstElementChild!
    expectClasses(inner, 'flex items-center gap-3 px-3 py-3 sm:gap-4 sm:px-4')
    const tile = inner.firstElementChild!
    expectClasses(
      tile,
      'flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl sm:h-10 sm:w-10 bg-forest-100 dark:bg-forest-800/60'
    )
    expect(screen.getByText('Session 2')).toBeTruthy()
    const chevron = inner.lastElementChild!
    expectSuperset(
      chevron,
      'h-4 w-4 transition-all group-hover:translate-x-0.5 sm:h-5 sm:w-5 text-muted-foreground group-hover:text-primary flex-shrink-0'
    )
  })

  it('weekend row: colour-only chevron', () => {
    const { container } = render(
      <MemoryRouter>
        <LanderRow
          variant="weekend"
          to="/weekend/family-camp-1"
          className=""
          tileClass="bg-stone-100"
          icon={<Tent />}
        >
          <div>Family Camp 1</div>
        </LanderRow>
      </MemoryRouter>
    )
    const link = container.querySelector('a')!
    const chevron = link.firstElementChild!.lastElementChild!
    expectSuperset(chevron, 'h-5 w-5 flex-shrink-0 transition-colors')
    expect(classSet(chevron).has('group-hover:translate-x-0.5')).toBe(false)
  })

  it('figures slot: drawn after the body and before the chevron', () => {
    const { container } = render(
      <MemoryRouter>
        <LanderRow
          variant="summer"
          to="/summer/session/session-2"
          className=""
          tileClass="bg-forest-100"
          icon={<Tent />}
          figures={
            <>
              <LanderFigure column="cabins">
                <span>4</span>
              </LanderFigure>
              <LanderFigure column="badges" />
            </>
          }
        >
          <div>Session 2</div>
        </LanderRow>
      </MemoryRouter>
    )
    const inner = container.querySelector('a')!.firstElementChild!
    const kids = Array.from(inner.children)
    expect(kids).toHaveLength(5)
    expect(kids[1]!.textContent).toBe('Session 2')
    expectClasses(
      kids[2]!,
      'hidden w-[160px] flex-shrink-0 items-center justify-center gap-1.5 text-sm sm:flex'
    )
    expect(kids[2]!.textContent).toBe('4')
    expectClasses(kids[3]!, 'hidden w-[140px] items-center justify-end gap-2 sm:flex')
    expect(kids[3]!.childNodes).toHaveLength(0)
    expect(kids[4]!.tagName.toLowerCase()).toBe('svg')
  })

  // Each column's class string, token for token, as SessionList / WeekendSessionList drew it.
  const COLUMNS: ReadonlyArray<readonly [LanderFigureColumn, string]> = [
    ['campers', 'hidden w-[200px] flex-shrink-0 items-center justify-end gap-3 text-sm sm:flex'],
    [
      'cabins',
      'hidden w-[160px] flex-shrink-0 items-center justify-center gap-1.5 text-sm sm:flex',
    ],
    [
      'newRet',
      'text-muted-foreground hidden w-[140px] flex-shrink-0 items-center justify-start gap-1 text-xs sm:flex',
    ],
    ['pending', 'hidden w-[500px] flex-shrink-0 items-center justify-center sm:flex'],
    ['blank', 'hidden w-[500px] flex-shrink-0 sm:block'],
    ['badges', 'hidden w-[140px] items-center justify-end gap-2 sm:flex'],
    ['placed', 'hidden w-[150px] flex-shrink-0 items-center justify-end gap-1.5 text-sm sm:flex'],
    [
      'spaces',
      'hidden w-[120px] flex-shrink-0 items-center justify-center gap-1.5 text-sm sm:flex',
    ],
    ['needCabin', 'hidden w-[110px] items-center justify-end sm:flex'],
  ]
  it.each(COLUMNS)('figure column %s keeps its class string', (column, classes) => {
    const { container } = render(<LanderFigure column={column} />)
    const el = container.firstElementChild!
    expect(el.tagName.toLowerCase()).toBe('div')
    expectClasses(el, classes)
  })

  it('figure strip: the mobile stats row', () => {
    const { container } = render(
      <LanderFigureStrip>
        <span>3</span>
      </LanderFigureStrip>
    )
    const el = container.firstElementChild!
    expectClasses(el, 'text-muted-foreground mt-1.5 flex items-center gap-3 text-[11px] sm:hidden')
    expect(el.textContent).toBe('3')
  })
})
