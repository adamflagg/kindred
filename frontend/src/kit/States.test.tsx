import { render } from '@testing-library/react'
import { Loader2, RefreshCw, RotateCcw } from 'lucide-react'
import type { ReactElement } from 'react'
import { describe, expect, it } from 'vitest'
import { normalisedHtml } from './capture/renderSnapshot'
import { LoadingBlock, Spinner, SpinnerRing, StateLine } from './States'
import {
  LOADING_BLOCK,
  SPINNER_RING,
  SPINNER_SIZE,
  SPINNER_TONE,
  type LoadingBlockVariant,
  type SpinnerRingVariant,
  type SpinnerSize,
  type StateLineTone,
} from './stateStyles'

function html(ui: ReactElement): string {
  const { container, unmount } = render(ui)
  const out = normalisedHtml(container)
  unmount()
  return out
}

describe('Spinner', () => {
  it('draws Loader2 with tone, size and animate-spin', () => {
    expect(html(<Spinner size="8" tone="primary" />)).toBe(
      html(<Loader2 className="text-primary h-8 w-8 animate-spin" />)
    )
    const { container } = render(<Spinner size="8" tone="primary" />)
    const cls = container.querySelector('svg')?.getAttribute('class') ?? ''
    for (const c of ['text-primary', 'h-8', 'w-8', 'animate-spin']) expect(cls).toContain(c)
  })

  const CASES: Array<[string, ReactElement, ReactElement]> = [
    [
      'AppLayout',
      <Spinner size="4" className="flex-shrink-0" />,
      <Loader2 className="h-4 w-4 flex-shrink-0 animate-spin" />,
    ],
    [
      'LoginPage',
      <Spinner size="10" tone="primary" className="relative" />,
      <Loader2 className="text-primary relative h-10 w-10 animate-spin" />,
    ],
    [
      'FeedbackModal',
      <Spinner size="4" className="mr-2" />,
      <Loader2 className="mr-2 h-4 w-4 animate-spin" />,
    ],
    [
      'YearSelector',
      <Spinner size="4" tone="primary" />,
      <Loader2 className="text-primary h-4 w-4 animate-spin" />,
    ],
    [
      'CsvPipelineIndicator',
      <Spinner size="3" tone="blue" />,
      <Loader2 className="h-3 w-3 animate-spin text-blue-600" />,
    ],
    [
      'ParseAnalysisList',
      <Spinner size="4" tone="forest" />,
      <Loader2 className="text-forest-600 h-4 w-4 animate-spin" />,
    ],
    [
      'PromptEditorTab',
      <Spinner size="4" tone="muted" />,
      <Loader2 className="text-muted-foreground h-4 w-4 animate-spin" />,
    ],
    [
      'RequestContext',
      <Spinner icon="rotate" size="3" spinning />,
      <RotateCcw className="h-3 w-3 animate-spin" />,
    ],
    [
      'SheetsTab busy',
      <Spinner icon="refresh" size="6" tone="primary" />,
      <RefreshCw className="text-primary h-6 w-6 animate-spin" />,
    ],
    [
      'ConfigTab',
      <Spinner icon="refresh" size="4" />,
      <RefreshCw className="h-4 w-4 animate-spin" />,
    ],
    [
      'SyncTab forest',
      <Spinner size="3.5" tone="forestPaired" />,
      <Loader2 className="text-forest-600 dark:text-forest-400 h-3.5 w-3.5 animate-spin" />,
    ],
    [
      'ConfigInputs',
      <Spinner size="4" tone="sky" />,
      <Loader2 className="h-4 w-4 animate-spin text-sky-600" />,
    ],
    ['AddCoordsPanel', <Spinner size="3" />, <Loader2 className="h-3 w-3 animate-spin" />],
    ['SyncTab five', <Spinner size="5" />, <Loader2 className="h-5 w-5 animate-spin" />],
    [
      'RefreshHousingButton',
      <Spinner size="3" className="flex-shrink-0" />,
      <Loader2 className="h-3 w-3 flex-shrink-0 animate-spin" />,
    ],
    [
      'FullPageSpinner',
      <Spinner size="12" tone="primary" />,
      <Loader2 className="text-primary h-12 w-12 animate-spin" />,
    ],
    [
      'SolverRuns',
      <Spinner size="6" tone="primary" className="mr-2" />,
      <Loader2 className="text-primary mr-2 h-6 w-6 animate-spin" />,
    ],
    [
      'RightPanelContainer',
      <Spinner size="8" tone="primary" className="mx-auto mb-4" />,
      <Loader2 className="text-primary mx-auto mb-4 h-8 w-8 animate-spin" />,
    ],
  ]
  it.each(CASES)('equals the raw mark it replaces: %s', (_name, kit, raw) => {
    expect(html(kit)).toBe(html(raw))
  })

  it('spinning={false} drops animate-spin', () => {
    expect(html(<Spinner icon="refresh" size="3.5" spinning={false} />)).toBe(
      html(<RefreshCw className={`h-3.5 w-3.5 ${''}`} />)
    )
    expect(html(<Spinner icon="rotate" size="3" spinning={false} />)).not.toContain('animate-spin')
  })
})

describe('SpinnerRing', () => {
  const RAW: Array<[SpinnerRingVariant, SpinnerSize | undefined, string]> = [
    ['muted', '5', 'border-muted border-t-primary h-5 w-5 animate-spin rounded-full border-2'],
    ['mutedHeavy', '8', 'border-muted border-t-primary h-8 w-8 animate-spin rounded-full border-4'],
    [
      'stone',
      '8',
      'border-t-forest-600 dark:border-t-forest-400 h-8 w-8 animate-spin rounded-full border-4 border-stone-200 dark:border-stone-700',
    ],
    [
      'stoneLight',
      '6',
      'border-t-forest-600 dark:border-t-forest-400 h-6 w-6 animate-spin rounded-full border-3 border-stone-200 dark:border-stone-700',
    ],
    ['bottom', '12', 'border-primary h-12 w-12 animate-spin rounded-full border-b-2'],
    [
      'onPrimary',
      '4',
      'border-primary-foreground h-4 w-4 animate-spin rounded-full border-2 border-t-transparent',
    ],
    ['lodge', '8', 'spinner-lodge h-8 w-8'],
    ['lodge', undefined, 'spinner-lodge'],
  ]
  it.each(RAW)('%s %s equals the raw ring', (variant, size, cls) => {
    expect(html(<SpinnerRing variant={variant} size={size} />)).toBe(html(<div className={cls} />))
  })

  it('lodge className is appended', () => {
    expect(html(<SpinnerRing variant="lodge" className="relative" />)).toBe(
      html(<div className="spinner-lodge relative" />)
    )
  })
})

describe('stateStyles', () => {
  it('holds only literal class strings', () => {
    for (const map of [SPINNER_SIZE, SPINNER_TONE, SPINNER_RING])
      for (const v of Object.values(map)) expect(v).toMatch(/^[^${}]*$/)
    for (const look of Object.values(LOADING_BLOCK))
      for (const v of [look.outer, 'inner' in look ? look.inner : ''])
        expect(v).toMatch(/^[^${}]*$/)
  })
})

const RING_STONE =
  'border-t-forest-600 dark:border-t-forest-400 h-8 w-8 animate-spin rounded-full border-4 border-stone-200 dark:border-stone-700'
const DEBUG_OUTER =
  'card-lodge bg-parchment-100/30 dark:bg-bark-900/20 flex items-center justify-center'

describe('LoadingBlock', () => {
  const W = 'Loading cabins…'
  const RAW: Record<LoadingBlockVariant, ReactElement> = {
    page: (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="text-primary h-8 w-8 animate-spin" />
        <span className="text-muted-foreground ml-2">{W}</span>
      </div>
    ),
    pageMuted: (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="text-muted-foreground h-6 w-6 animate-spin" />
        <span className="text-muted-foreground ml-2">{W}</span>
      </div>
    ),
    cell: (
      <div className="flex items-center justify-center">
        <Loader2 className="text-primary h-6 w-6 animate-spin" />
        <span className="text-muted-foreground ml-2">{W}</span>
      </div>
    ),
    card: (
      <div className="text-muted-foreground flex items-center justify-center gap-2 py-8 text-sm">
        <Loader2 className="text-primary h-5 w-5 animate-spin" />
        {W}
      </div>
    ),
    modal: (
      <div className="text-muted-foreground flex items-center justify-center gap-2 py-12">
        <Loader2 className="h-4 w-4 animate-spin" />
        {W}
      </div>
    ),
    admin: (
      <div className="flex items-center justify-center py-8">
        <Loader2 className="text-muted-foreground h-5 w-5 animate-spin" />
        <span className="text-muted-foreground ml-2 text-sm">{W}</span>
      </div>
    ),
    panel: (
      <div className="flex items-center justify-center py-4">
        <div className="border-muted border-t-primary h-5 w-5 animate-spin rounded-full border-2" />
        <span className="text-muted-foreground ml-2 text-sm">{W}</span>
      </div>
    ),
    sessions: (
      <div className="flex h-64 items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div className="spinner-lodge h-10 w-10" />
          <p className="text-muted-foreground text-sm font-medium">{W}</p>
        </div>
      </div>
    ),
    campers: (
      <div className="flex h-64 items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className={RING_STONE} />
          <p className="text-sm text-stone-500 dark:text-stone-400">{W}</p>
        </div>
      </div>
    ),
    campersAlt: (
      <div className="flex h-64 items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className={RING_STONE} />
          <p className="dark:text-muted-foreground text-sm text-stone-500">{W}</p>
        </div>
      </div>
    ),
    debug: (
      <div className={`${DEBUG_OUTER} h-64`}>
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="text-forest-600 h-6 w-6 animate-spin" />
          <span className="text-muted-foreground text-sm">{W}</span>
        </div>
      </div>
    ),
    debugTall: (
      <div className={`${DEBUG_OUTER} h-96`}>
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="text-forest-600 h-8 w-8 animate-spin" />
          <span className="text-muted-foreground text-sm">{W}</span>
        </div>
      </div>
    ),
    debugOverlay: (
      <div className="bg-parchment-100/50 dark:bg-bark-900/30 absolute inset-0 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="text-forest-600 h-8 w-8 animate-spin" />
          <span className="text-muted-foreground text-sm">{W}</span>
        </div>
      </div>
    ),
    overlay: (
      <div className="bg-card/80 absolute inset-0 z-10 flex items-center justify-center backdrop-blur-sm">
        <div className="flex flex-col items-center gap-3">
          <div className="spinner-lodge h-8 w-8" />
          <div className="text-muted-foreground text-sm">{W}</div>
        </div>
      </div>
    ),
    amber: (
      <div className="flex items-center gap-2 py-2 text-sm text-amber-600">
        <Loader2 className="h-4 w-4 animate-spin" />
        {W}
      </div>
    ),
    amberPaired: (
      <div className="flex items-center gap-2 text-sm text-amber-600 dark:text-amber-400">
        <Loader2 className="h-4 w-4 animate-spin" />
        {W}
      </div>
    ),
    inline: (
      <div className="text-muted-foreground flex items-center gap-2 text-sm">
        <Loader2 className="h-4 w-4 animate-spin" />
        {W}
      </div>
    ),
    inlineSpan: (
      <div className="text-muted-foreground flex items-center gap-2">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span className="text-sm">{W}</span>
      </div>
    ),
    summary: (
      <div className="flex items-center gap-2 py-4 text-sm">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span className="text-muted-foreground">{W}</span>
      </div>
    ),
    xs: (
      <span className="text-muted-foreground mt-0.5 inline-flex items-center gap-1 text-xs">
        <Loader2 className="h-3 w-3 animate-spin" />
        {W}
      </span>
    ),
    solverRuns: (
      <div className="text-muted-foreground flex items-center justify-center rounded-xl border border-gray-200 bg-white py-12">
        <Loader2 className="text-primary mr-2 h-6 w-6 animate-spin" />
        {W}
      </div>
    ),
    lodgeCard: (
      <div className="card-lodge flex min-h-[300px] items-center justify-center p-8">
        <div className="spinner-lodge"></div>
      </div>
    ),
    parentInput: (
      <div className="text-muted-foreground flex items-center gap-2 px-3 py-2 text-sm italic">
        <div className="spinner-lodge h-4 w-4" />
        <span>{W}</span>
      </div>
    ),
    floating: (
      <div className="animate-fade-in fixed right-6 bottom-24 z-50">
        <div className="card-lodge shadow-lodge-lg flex items-center gap-3 px-4 py-2.5">
          <div className="spinner-lodge h-4 w-4" />
          <span className="text-foreground text-sm font-medium">{W}</span>
        </div>
      </div>
    ),
    veil: (
      <div className="bg-background/80 absolute inset-0 flex items-center justify-center rounded-xl">
        <Loader2 className="text-primary h-4 w-4 animate-spin" />
      </div>
    ),
  }
  const NO_WORDS: LoadingBlockVariant[] = ['lodgeCard', 'veil']

  it('has one test case per look', () => {
    expect(Object.keys(RAW).sort()).toEqual(Object.keys(LOADING_BLOCK).sort())
  })

  it.each(Object.keys(RAW) as LoadingBlockVariant[])("%s equals today's markup", (variant) => {
    const ui = NO_WORDS.includes(variant) ? (
      <LoadingBlock variant={variant} />
    ) : (
      <LoadingBlock variant={variant}>{W}</LoadingBlock>
    )
    expect(html(ui)).toBe(html(RAW[variant]))
  })

  it('page with no children renders no span', () => {
    expect(html(<LoadingBlock variant="page" />)).toBe(
      html(
        <div className="flex items-center justify-center py-12">
          <Loader2 className="text-primary h-8 w-8 animate-spin" />
        </div>
      )
    )
  })

  it('testId lands as data-testid', () => {
    const { container } = render(
      <LoadingBlock variant="xs" testId="postcheck-refreshing">
        Updating…
      </LoadingBlock>
    )
    expect(container.firstElementChild?.getAttribute('data-testid')).toBe('postcheck-refreshing')
  })

  it('className is appended to outer', () => {
    expect(
      html(
        <LoadingBlock variant="panel" className="mt-2">
          {W}
        </LoadingBlock>
      )
    ).toBe(
      html(
        <div className="mt-2 flex items-center justify-center py-4">
          <div className="border-muted border-t-primary h-5 w-5 animate-spin rounded-full border-2" />
          <span className="text-muted-foreground ml-2 text-sm">{W}</span>
        </div>
      )
    )
  })
})

const TODAY_LINE: Record<StateLineTone, string | undefined> = {
  bare: undefined,
  muted: 'text-muted-foreground',
  mutedSm: 'text-muted-foreground text-sm',
  mutedSmItalic: 'text-muted-foreground text-sm italic',
  mutedXs: 'text-muted-foreground text-xs',
  gray: 'text-gray-500',
  barkSm: 'text-bark-500 dark:text-bark-400 text-sm',
  red500Sm: 'text-sm text-red-500',
  red600SmPaired: 'text-sm text-red-600 dark:text-red-400',
  red700Paired: 'text-red-700 dark:text-red-300',
  destructive: 'text-destructive',
  destructiveSm: 'text-destructive text-sm',
}

describe('StateLine', () => {
  it.each(Object.keys(TODAY_LINE) as StateLineTone[])("%s equals today's line", (tone) => {
    expect(html(<StateLine tone={tone}>Nothing here</StateLine>)).toBe(
      html(<p className={TODAY_LINE[tone]}>Nothing here</p>)
    )
  })

  it('as="li" and as="span" render those tags', () => {
    expect(
      html(
        <StateLine tone="mutedSm" as="li">
          Words
        </StateLine>
      )
    ).toBe(html(<li className="text-muted-foreground text-sm">Words</li>))
    expect(
      html(
        <StateLine tone="muted" as="span">
          Words
        </StateLine>
      )
    ).toBe(html(<span className="text-muted-foreground">Words</span>))
  })

  it('bare renders no class attribute', () => {
    const { container } = render(
      <StateLine tone="bare" as="div">
        Words
      </StateLine>
    )
    expect(container.firstElementChild?.hasAttribute('class')).toBe(false)
  })

  it('className appends', () => {
    expect(
      html(
        <StateLine tone="mutedSm" className="py-12 text-center">
          Words
        </StateLine>
      )
    ).toBe(html(<p className="text-muted-foreground py-12 text-center text-sm">Words</p>))
  })

  it('testId lands as data-testid', () => {
    const { container } = render(
      <StateLine tone="mutedSm" testId="housing-need-loading">
        Words
      </StateLine>
    )
    expect(container.firstElementChild?.getAttribute('data-testid')).toBe('housing-need-loading')
  })
})
