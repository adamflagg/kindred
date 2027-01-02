import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { fireEvent, render, screen } from '@testing-library/react'
import { Bug, GraduationCap, MapPin, User } from 'lucide-react'
import { createRef } from 'react'
import { describe, expect, it, vi } from 'vitest'

import ts from '../test/typescriptApi'
import {
  Card,
  CardHead,
  FoldSection,
  ListCard,
  ListFold,
  MovePill,
  PanelBand,
  PanelFold,
  type CardPad,
  type CardSurface,
} from './CardSurface'
import { KIT_BAND_STOP, KIT_BAND_WARN, KIT_CARD_HEADING, KIT_PAPER, KIT_SMALL } from './tokens'

function root(container: HTMLElement): HTMLElement {
  return container.firstElementChild as HTMLElement
}

const SURFACES: ReadonlyArray<readonly [CardSurface, string]> = [
  ['box', 'card-box'],
  ['paper', `card-box ${KIT_PAPER}`],
  ['household', 'card-box px-3 py-2.5 text-[13px] leading-normal'],
  [
    'sandbox',
    'bg-card border-border shadow-lodge-sm rounded-[10px] border px-3 pt-[7px] pb-2.5 text-[13.5px] leading-normal',
  ],
]

const PADS: ReadonlyArray<readonly [CardPad, string]> = [
  ['2', 'p-2'],
  ['3', 'p-3'],
  ['4', 'p-4'],
  ['4-5', 'p-4 sm:p-5'],
  ['4-6', 'p-4 sm:p-6'],
  ['5-6', 'p-5 lg:p-6'],
  ['6', 'p-6'],
  ['8-10', 'p-8 sm:p-10'],
]

describe('Card', () => {
  it.each(SURFACES)('surface %s draws its class string', (surface, classes) => {
    const { container } = render(<Card surface={surface}>x</Card>)
    expect(root(container).getAttribute('class')).toBe(classes)
  })

  it('never lights up: no look but the clickable tile carries a hover', () => {
    for (const [surface] of SURFACES) {
      const { container } = render(<Card surface={surface}>x</Card>)
      expect(root(container).getAttribute('class')).not.toContain('hover:')
    }
  })

  it('renders as an aside', () => {
    const { container } = render(<Card as="aside">x</Card>)
    expect(root(container).tagName).toBe('ASIDE')
  })

  it.each(PADS)('pad %s draws its padding', (pad, classes) => {
    const { container } = render(<Card pad={pad}>x</Card>)
    expect(root(container).getAttribute('class')).toBe(`card-box ${classes}`)
  })

  it('tint adds its classes, rose with the important borders', () => {
    const parchment = render(<Card tint="parchment">x</Card>)
    expect(root(parchment.container).getAttribute('class')).toBe(
      'card-box bg-parchment-100/30 dark:bg-bark-900/20'
    )
    const rose = render(<Card tint="rose">x</Card>)
    expect(root(rose.container).getAttribute('class')).toBe(
      'card-box !border-rose-200 bg-rose-50 dark:!border-rose-800 dark:bg-rose-950/30'
    )
  })

  it('glow adds glow-card and data-glow-card=""', () => {
    const { container } = render(<Card glow>x</Card>)
    expect(root(container).getAttribute('class')).toBe('card-box glow-card duration-300 ease-out')
    expect(root(container).getAttribute('data-glow-card')).toBe('')
  })

  it('appends className last', () => {
    const { container } = render(
      <Card pad="4" className="overflow-hidden">
        x
      </Card>
    )
    expect(root(container).getAttribute('class')).toBe('card-box p-4 overflow-hidden')
  })

  it('as section renders a section, as article an article', () => {
    expect(root(render(<Card as="section">x</Card>).container).tagName).toBe('SECTION')
    expect(root(render(<Card as="article">x</Card>).container).tagName).toBe('ARTICLE')
    expect(root(render(<Card>x</Card>).container).tagName).toBe('DIV')
  })

  it('forwards ref, style, testId and tour', () => {
    const ref = createRef<HTMLElement>()
    const { container } = render(
      <Card ref={ref} style={{ opacity: 0.5 }} testId="the-card" tour="the-tour">
        x
      </Card>
    )
    expect(ref.current).toBe(root(container))
    expect(root(container).style.opacity).toBe('0.5')
    expect(root(container).getAttribute('data-testid')).toBe('the-card')
    expect(root(container).getAttribute('data-tour')).toBe('the-tour')
  })

  it('spreads data attributes verbatim', () => {
    const { container } = render(<Card data={{ 'data-card': 'sandbox-income' }}>x</Card>)
    expect(root(container).getAttribute('data-card')).toBe('sandbox-income')
  })

  it('adds no attributes it was not given', () => {
    const { container } = render(<Card>x</Card>)
    expect([...root(container).attributes].map((a) => a.name)).toEqual(['class'])
  })
})

describe('CardHead', () => {
  it('draws the 9px-top baseline row with KIT_CARD_HEADING', () => {
    const { container } = render(<CardHead title="Recent" meta="last 7 days" right={<b>r</b>} />)
    const row = root(container)
    expect(row.getAttribute('class')).toBe('flex items-baseline gap-2 px-3.5 pt-[9px]')
    expect(row.querySelector('h2')?.getAttribute('class')).toBe(KIT_CARD_HEADING)
    expect(row.querySelector('span')?.getAttribute('class')).toBe(KIT_SMALL)
    expect(row.querySelector('b')?.textContent).toBe('r')
  })

  it('omits the meta span when there is no meta', () => {
    const { container } = render(<CardHead title="Recent" />)
    expect(container.querySelector('span')).toBeNull()
  })
})

describe('FoldSection', () => {
  it('button has no type and no aria-expanded; body only when open', () => {
    const onToggle = vi.fn()
    const closed = render(
      <FoldSection title="Budget" description="d" count={3} open={false} onToggle={onToggle}>
        <i>row</i>
      </FoldSection>
    )
    const button = closed.container.querySelector('button') as HTMLElement
    expect(button.hasAttribute('type')).toBe(false)
    expect(button.hasAttribute('aria-expanded')).toBe(false)
    expect(closed.container.querySelector('i')).toBeNull()
    expect(root(closed.container).getAttribute('class')).toBe('card-box overflow-hidden')
    fireEvent.click(button)
    expect(onToggle).toHaveBeenCalledTimes(1)
    const open = render(
      <FoldSection title="Budget" count={3} open onToggle={onToggle}>
        <i>row</i>
      </FoldSection>
    )
    expect(open.container.querySelector('i')?.parentElement?.getAttribute('class')).toBe(
      'divide-border divide-y'
    )
    expect(open.container.querySelector('p')).toBeNull()
  })
})

describe('PanelBand', () => {
  it('pink and forest gradients; titleTestId lands on the h2', () => {
    const pink = render(<PanelBand tone="pink" icon={<User />} title="Siblings" />)
    expect(root(pink.container).getAttribute('class')).toBe(
      'bg-gradient-to-r from-pink-500 to-rose-500 px-5 py-4'
    )
    const forest = render(
      <PanelBand tone="forest" icon={<User />} title="Journey" titleTestId="t">
        <p>count</p>
      </PanelBand>
    )
    expect(root(forest.container).getAttribute('class')).toBe(
      'from-forest-600 to-forest-700 bg-gradient-to-r px-5 py-4'
    )
    const h2 = forest.container.querySelector('h2')
    expect(h2?.getAttribute('data-testid')).toBe('t')
    expect(h2?.getAttribute('class')).toBe(
      'font-display flex items-center gap-2 text-lg font-bold text-white'
    )
    expect(forest.container.querySelector('p')?.textContent).toBe('count')
    expect(pink.container.querySelector('h2')?.hasAttribute('data-testid')).toBe(false)
  })
})

describe('PanelFold', () => {
  it('with sub wraps title and sub in text-left', () => {
    const { container } = render(
      <PanelFold
        tone="muted"
        chip={{ tint: 'purple', icon: Bug }}
        title="Parsed"
        sub="2 requests"
        open={false}
        onToggle={() => {}}
      />
    )
    const wrap = container.querySelector('h2')?.parentElement
    expect(wrap?.getAttribute('class')).toBe('text-left')
    expect(wrap?.querySelector('p')?.getAttribute('class')).toBe('text-muted-foreground text-xs')
    expect(root(container).hasAttribute('type')).toBe(false)
    expect(root(container).getAttribute('class')).toBe(
      'bg-muted/30 hover:bg-muted/50 flex w-full items-center justify-between px-6 py-4 transition-colors'
    )
  })

  it('without sub puts the h2 straight after the chip', () => {
    const { container } = render(
      <PanelFold
        tone="muted"
        chip={{ tint: 'sky', icon: User }}
        title="Identity"
        open
        onToggle={() => {}}
      />
    )
    expect(container.querySelector('h2')?.parentElement?.getAttribute('class')).toBe(
      'flex items-center gap-3'
    )
    expect(container.querySelector('svg.lucide-chevron-down')).not.toBeNull()
  })

  it('bark tone uses the bark button and chip', () => {
    const { container } = render(
      <PanelFold
        tone="bark"
        chip={{ tint: 'bark', icon: GraduationCap }}
        title="Raw"
        open={false}
        onToggle={() => {}}
      />
    )
    expect(root(container).getAttribute('class')).toBe(
      'bg-bark-50 dark:bg-bark-900/60 hover:bg-bark-100 dark:hover:bg-bark-900/80 flex w-full items-center justify-between px-6 py-4 transition-colors'
    )
    expect(container.querySelector('.bg-bark-100')?.getAttribute('class')).toBe(
      'bg-bark-100 dark:bg-bark-800 rounded-lg p-2'
    )
    expect(container.querySelector('svg.lucide-chevron-right')).not.toBeNull()
  })
})

describe('ListFold', () => {
  it('is one aria-expanded button over its list', () => {
    const onToggle = vi.fn()
    render(
      <ListFold icon={MapPin} title="Saved" count={9} open onToggle={onToggle} testId="s">
        <i>row</i>
      </ListFold>
    )
    expect(screen.getByTestId('s')).toHaveTextContent('Saved9row')
    const button = screen.getByRole('button', { expanded: true })
    fireEvent.click(button)
    expect(onToggle).toHaveBeenCalledTimes(1)
  })

  it('asks for nothing: no alert colour, and room for more rows', () => {
    const { container } = render(
      <ListFold icon={MapPin} title="Saved" count={9} open onToggle={() => {}}>
        <i>row</i>
      </ListFold>
    )
    expect(container.innerHTML).not.toMatch(/red-|amber-/)
    expect(container.querySelector('i')?.parentElement?.className).toContain('max-h-96')
  })

  it('draws no rows while it is shut', () => {
    render(
      <ListFold icon={MapPin} title="Saved" count={9} open={false} onToggle={() => {}}>
        <i>row</i>
      </ListFold>
    )
    expect(screen.queryByText('row')).not.toBeInTheDocument()
  })
})

describe('MovePill', () => {
  it('unchanged draws the muted row with name and grade, no direction', () => {
    const { container } = render(<MovePill tone="unchanged" name="Ava Martinez" grade="5th" />)
    const pill = root(container)
    expect(pill.className).toBe(
      'relative flex items-center gap-2 rounded-lg px-3 py-2 text-sm transition-all bg-muted/50'
    )
    expect(pill.children).toHaveLength(2)
    expect((pill.children[0] as HTMLElement).className).toBe('font-medium')
    expect((pill.children[1] as HTMLElement).className).toBe('text-muted-foreground text-xs')
  })

  it('moved-in rings forest and shows the origin with a left arrow', () => {
    const { container } = render(
      <MovePill tone="moved-in" name="Ava Martinez" grade="5th" direction="G-2" />
    )
    const pill = root(container)
    expect(pill.className).toContain(
      'bg-forest-100 dark:bg-forest-900/30 ring-forest-300 dark:ring-forest-700 ring-1'
    )
    const dir = pill.lastElementChild as HTMLElement
    expect(dir.className).toBe(
      'text-forest-600 dark:text-forest-400 ml-auto flex items-center gap-1 text-xs'
    )
    expect(dir.querySelector('svg')?.getAttribute('class')).toContain('lucide-arrow-left')
    expect(dir.querySelector('span.opacity-80')?.textContent).toBe('G-2')
  })

  it('moved-out dims, strikes the name and shows the destination with a right arrow', () => {
    const { container } = render(
      <MovePill tone="moved-out" name="Ava Martinez" grade="5th" direction="G-4" />
    )
    const pill = root(container)
    expect(pill.className).toContain(
      'bg-red-50 opacity-75 ring-1 ring-red-200 dark:bg-red-900/20 dark:ring-red-800'
    )
    expect((pill.children[0] as HTMLElement).className).toBe('font-medium line-through')
    const dir = pill.lastElementChild as HTMLElement
    expect(dir.className).toBe(
      'ml-auto flex items-center gap-1 text-xs text-red-600 dark:text-red-400'
    )
    expect(dir.querySelector('svg')?.getAttribute('class')).toContain('lucide-arrow-right')
  })

  it('puts the mark first and the trailing slot last; forwards ref, testId and hover handlers', () => {
    const ref = createRef<HTMLDivElement>()
    const enter = vi.fn()
    const leave = vi.fn()
    const { container } = render(
      <MovePill
        tone="unchanged"
        name="Ava Martinez"
        grade="5th"
        ref={ref}
        testId="camper-pill"
        mark={<span data-mark="" />}
        onMouseEnter={enter}
        onMouseLeave={leave}
      >
        <span data-trailing="" />
      </MovePill>
    )
    const pill = root(container)
    expect(ref.current).toBe(pill)
    expect(pill.getAttribute('data-testid')).toBe('camper-pill')
    expect(pill.firstElementChild?.hasAttribute('data-mark')).toBe(true)
    expect(pill.lastElementChild?.hasAttribute('data-trailing')).toBe(true)
    fireEvent.mouseEnter(pill)
    fireEvent.mouseLeave(pill)
    expect(enter).toHaveBeenCalledOnce()
    expect(leave).toHaveBeenCalledOnce()
  })

  it('unchanged shows no direction even when one is given', () => {
    const { container } = render(
      <MovePill tone="unchanged" name="Ava Martinez" grade="5th" direction="G-2" />
    )
    expect(root(container).children).toHaveLength(2)
  })
})

describe('ListCard', () => {
  it('heads a white card with a strip: its title, a grey line, and how many it lists', () => {
    render(
      <ListCard
        tone="stop"
        title="Families to contact"
        note="2 follow-up calls"
        count={2}
        testId="c"
      >
        <p>Katya Popescu</p>
      </ListCard>
    )
    const card = screen.getByTestId('c')
    expect(card).toHaveClass('card-box')
    const heading = screen.getByRole('heading', { name: 'Families to contact' })
    expect(heading).toHaveClass(...KIT_CARD_HEADING.split(' '))
    expect(screen.getByText('2 follow-up calls')).toHaveClass(...KIT_SMALL.split(' '))
    expect(screen.getByText('2')).toHaveClass('bg-red-100')
    // A long note in a narrow window wraps: it never squeezes the count into dots.
    expect(screen.getByText('2')).toHaveClass('flex-none')
    // The words stand on the white card, never on the tint.
    expect(card.firstElementChild).not.toContainElement(screen.getByText('Katya Popescu'))
  })

  it.each([
    ['stop', KIT_BAND_STOP],
    ['warn', KIT_BAND_WARN],
    ['plain', 'bg-muted/60'],
  ] as const)('tints its strip %s', (tone, strip) => {
    render(
      <ListCard tone={tone} title="T" testId="c">
        x
      </ListCard>
    )
    const head = screen.getByTestId('c').firstElementChild!
    expect(head).toHaveClass(...strip.split(' '))
    expect(head.querySelectorAll('.rounded-full')).toHaveLength(0)
  })
})

/** The page boxes, and the pieces that hand their own `className` on to one. */
const BOXES = new Set([
  'Card',
  'ChartFrame',
  'StatTile',
  'MetricCard',
  'ChartCard',
  'ComparisonSummaryTable',
  'HorizontalBarChart',
  'StackedHorizontalBarChart',
  'VerticalBarChart',
  'VerticalGroupedBarChart',
  'VerticalStackedBarChart',
])

/** The page boxes in a source whose own `className` carries a `hover:`. */
function litBoxes(source: string): string[] {
  const lit: string[] = []
  const file = ts.createSourceFile('a.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(file)
      const looks = node.attributes.properties.filter(
        (p) => p.name?.getText(file) === 'className' && /[\s"'`:]hover:/.test(p.getText(file))
      )
      if (BOXES.has(tag) && looks.length > 0) lit.push(tag)
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return lit
}

describe('a box that lights up can be clicked', () => {
  it('no page puts a hover on a box', () => {
    const src = join(dirname(fileURLToPath(import.meta.url)), '..')
    const lit = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.tsx') && !file.endsWith('.test.tsx'))
      .filter((file) => {
        const source = readFileSync(join(src, file), 'utf8')
        return source.includes('hover:') && litBoxes(source).length > 0
      })
    expect(lit).toEqual([])
  })

  it.each([
    ['plain', '<Card className="hover:border-primary/50" />'],
    ['after a > in a prop', "<Card className={clsx(n > 0 && 'hover:border-primary/50')}>x</Card>"],
    ['behind another variant', '<Card className="dark:hover:bg-muted">x</Card>'],
    ['on a chart frame', '<ChartFrame className="hover:bg-muted">x</ChartFrame>'],
    ['on a piece that hands it on', '<ChartCard className="hover:bg-muted">x</ChartCard>'],
  ])('sees a hover %s', (_, source) => {
    expect(litBoxes(source)).toHaveLength(1)
  })

  it('leaves a child its own hover', () => {
    expect(litBoxes('<Card><button className="hover:bg-muted" /></Card>')).toEqual([])
  })
})
