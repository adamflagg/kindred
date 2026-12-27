import { render } from '@testing-library/react'
import { AlertCircle, AlertTriangle, Home, Loader2, RefreshCw, RotateCcw } from 'lucide-react'
import type { ComponentProps, ReactElement } from 'react'
import { describe, expect, it } from 'vitest'
import { normalisedHtml } from './capture/renderSnapshot'
import { CAPTURED_FAMILIES } from './registry'
import { EmptyPanel, ErrorPanel, LoadingBlock, Spinner, SpinnerRing, StateLine } from './States'
import {
  EMPTY_PANEL,
  ERROR_PANEL,
  LOADING_BLOCK,
  SPINNER_RING,
  SPINNER_SIZE,
  SPINNER_TONE,
  STATE_LINE,
  type EmptyPanelVariant,
  type ErrorPanelVariant,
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
      'SummerSetupPage',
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
    for (const v of Object.values(STATE_LINE)) expect(v ?? '').toMatch(/^[^${}]*$/)
    for (const look of [...Object.values(EMPTY_PANEL), ...Object.values(ERROR_PANEL)]) {
      const parts: Array<{ className?: string | undefined } | undefined> = [
        'title' in look ? look.title : undefined,
        'detail' in look ? look.detail : undefined,
        'note' in look ? look.note : undefined,
      ]
      for (const v of [
        look.outer,
        'inner' in look ? look.inner : '',
        'iconTile' in look ? look.iconTile : '',
        'icon' in look ? look.icon : '',
        'body' in look ? look.body : '',
        ...parts.map((p) => p?.className ?? ''),
      ])
        expect(v).toMatch(/^[^${}]*$/)
    }
  })

  // Source-level: a runtime value cannot show whether it was assembled from a shared fragment. A
  // fragment shared across different looks hides ratchet debt (index R6), so each line and panel
  // look is written out whole, once per variant.
  it('writes every line and panel look out whole, never from shared fragments', () => {
    const [source] = Object.values(
      import.meta.glob<string>('./stateStyles.ts', {
        query: '?raw',
        import: 'default',
        eager: true,
      })
    )
    if (source === undefined) throw new Error('stateStyles.ts source not found')
    const tail = source.slice(source.indexOf('export const STATE_LINE'))
    expect(tail).not.toContain('${')
    expect(tail.match(/^const \w+/gm) ?? []).toEqual([])
    expect(tail.match(/^\s*\w+: [A-Z][A-Z0-9_]*,?$/gm) ?? []).toEqual([])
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

// Raw markup of the first site of each EmptyPanel variant (table E), with fictional words.
const TILE_ICON = 'text-muted-foreground h-8 w-8'
const WEEKENDS_TILE = 'bg-muted/50 mb-4 flex h-16 w-16 items-center justify-center rounded-2xl'
const CAMPER_DETAIL_ACTION = <button type="button">Clear all filters</button>

const TODAY_EMPTY: Record<EmptyPanelVariant, ReactElement> = {
  weekends: (
    <div className="dark:bg-card flex flex-col items-center justify-center rounded-xl border border-dashed border-stone-300 bg-white px-8 py-16 text-center dark:border-stone-600">
      <div className={WEEKENDS_TILE}>
        <Home className={TILE_ICON} />
      </div>
      <h2 className="font-display mb-2 text-xl font-semibold">Nothing here</h2>
      <p className="text-muted-foreground max-w-sm text-sm">Some detail</p>
    </div>
  ),
  sessions: (
    <div className="card-lodge flex flex-col items-center justify-center border-dashed px-8 py-16 text-center">
      <div className={WEEKENDS_TILE}>
        <Home className={TILE_ICON} />
      </div>
      <h2 className="font-display mb-2 text-xl font-semibold">Nothing here</h2>
      <p className="text-muted-foreground max-w-sm">Some detail</p>
    </div>
  ),
  geo: (
    <div className="card-lodge p-8 text-center">
      <Home className="text-muted-foreground mx-auto mb-4 h-12 w-12" />
      <h2 className="text-foreground mb-2 text-lg font-semibold">Nothing here</h2>
      <p className="text-muted-foreground">Some detail</p>
      <p className="text-muted-foreground mt-2 text-sm">A note</p>
    </div>
  ),
  roster: (
    <div className="dark:bg-card rounded-xl border border-dashed border-stone-300 bg-white p-8 text-center dark:border-stone-600">
      <p className="text-foreground text-sm font-medium">Nothing here</p>
      <p className="text-muted-foreground mt-1 text-sm">Some detail</p>
    </div>
  ),
  campers: (
    <div className="px-6 py-16 text-center">
      <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-stone-100 dark:bg-stone-800">
        <Home className="h-8 w-8 text-stone-400 dark:text-stone-500" />
      </div>
      <h3 className="mb-1 text-lg font-semibold text-stone-700 dark:text-stone-200">
        Nothing here
      </h3>
      <p className="mb-4 text-stone-500 dark:text-stone-400">Some detail</p>
      {CAMPER_DETAIL_ACTION}
    </div>
  ),
  campersAlt: (
    <div className="px-6 py-16 text-center">
      <div className="dark:bg-muted mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-stone-100">
        <Home className="dark:text-muted-foreground h-8 w-8 text-stone-400" />
      </div>
      <h3 className="dark:text-foreground mb-1 text-lg font-semibold text-stone-700">
        Nothing here
      </h3>
      <p className="dark:text-muted-foreground mb-4 text-stone-500">Some detail</p>
      {CAMPER_DETAIL_ACTION}
    </div>
  ),
  bunkGraph: (
    <div className="px-4 text-center text-gray-500">
      <Home className="mx-auto mb-4 h-12 w-12 text-gray-400" />
      <h3 className="mb-2 text-lg font-medium">Nothing here</h3>
      <p className="text-sm">Some detail</p>
    </div>
  ),
  scenarios: (
    <div className="py-8 text-center">
      <Home className="text-muted-foreground mx-auto mb-3 h-12 w-12" />
      <p className="text-muted-foreground">Nothing here</p>
      <p className="text-muted-foreground mt-1 text-sm">Some detail</p>
    </div>
  ),
  groups: (
    <div className="p-6 text-center">
      <Home className="text-muted-foreground mx-auto mb-4 h-12 w-12" />
      <p className="text-muted-foreground mb-4">Nothing here</p>
      <p className="text-muted-foreground text-sm">Some detail</p>
    </div>
  ),
  config: (
    <div className="text-muted-foreground py-12 text-center">
      <Home className="mx-auto mb-3 h-10 w-10 opacity-50" />
      <p className="text-base">Nothing here</p>
    </div>
  ),
  bunks: (
    <div className="bg-card border-border rounded-xl border p-8 text-center">
      <Home className="text-muted-foreground/30 mx-auto mb-3 h-12 w-12" />
      <p className="text-muted-foreground font-medium">Nothing here</p>
    </div>
  ),
  sheets: (
    <div className="bg-card border-border rounded-lg border p-6 text-center">
      <Home className="text-muted-foreground mx-auto mb-2 h-8 w-8" />
      <p className="text-muted-foreground mb-3 text-sm">Nothing here</p>
      <button type="button">Create Workbooks</button>
    </div>
  ),
  users: (
    <div className="text-muted-foreground bg-card border-border rounded-xl border p-8 text-center text-sm">
      Nothing here
    </div>
  ),
  solverRuns: (
    <div className="rounded-xl border border-gray-200 bg-white p-10 text-center text-sm text-gray-500">
      Nothing here
    </div>
  ),
  season: (
    <div className="card-lodge px-6 py-8 text-center">
      <p className="text-foreground text-base font-semibold">Nothing here</p>
      <p className="text-muted-foreground mt-1 text-sm">Some detail</p>
    </div>
  ),
  geoDashed: (
    <div className="flex items-center justify-center rounded-lg border border-dashed border-stone-300 bg-stone-50/50 px-4 py-8 dark:border-stone-600 dark:bg-stone-900/20">
      <span className="text-sm text-stone-500 dark:text-stone-400">Nothing here</span>
    </div>
  ),
  debug: (
    <div className="card-lodge bg-parchment-100/30 dark:bg-bark-900/20 flex h-64 items-center justify-center">
      <div className="text-muted-foreground flex flex-col items-center gap-4">
        <div className="bg-bark-100 dark:bg-bark-800 flex h-14 w-14 items-center justify-center rounded-2xl">
          <Home className="text-bark-400 h-7 w-7" />
        </div>
        <div className="text-center">
          <span className="text-foreground text-sm font-semibold">Nothing here</span>
          <p className="mt-1 text-xs">Some detail</p>
        </div>
      </div>
    </div>
  ),
  debugList: (
    <div className="card-lodge bg-parchment-100/30 dark:bg-bark-900/20 flex h-48 flex-col items-center justify-center gap-3">
      <Home className="text-bark-400 h-8 w-8" />
      <p className="text-muted-foreground text-sm">Nothing here</p>
    </div>
  ),
  velocity: (
    <div className="card-lodge p-4">
      <p className="text-muted-foreground text-sm">Nothing here</p>
    </div>
  ),
  journey: (
    <div className="py-4 text-center">
      <Home className="text-muted-foreground/50 mx-auto mb-2 h-8 w-8" />
      <p className="text-muted-foreground text-sm">Nothing here</p>
    </div>
  ),
  allClear: (
    <div className="px-5 py-6 text-center">
      <div className="bg-forest-500/10 mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl">
        <Home className="text-forest-500 h-6 w-6" />
      </div>
      <p className="text-muted-foreground text-sm">Nothing here</p>
    </div>
  ),
  geoCompare: (
    <div className="text-muted-foreground border-border border-t p-6 text-center text-sm">
      Nothing here
    </div>
  ),
  compareHeld: (
    <p className="bg-card border-border text-muted-foreground rounded-xl border border-dashed px-4 py-3.5 text-[13.5px] leading-normal print:hidden">
      Nothing here
    </p>
  ),
  seasonNone: (
    <div className="card-lodge text-muted-foreground space-y-2 px-3 py-2 text-sm">
      <p>Nothing here</p>
      <button type="button">Start</button>
    </div>
  ),
  seasonMissing: (
    <div className="card-lodge text-muted-foreground space-y-1 p-4 px-3 py-2 text-sm">
      <p>Nothing here</p>
      <a href="/x">Go</a>
    </div>
  ),
  pipeline: (
    <div className="card-lodge flex flex-col items-center justify-center gap-4 p-12">
      <Home className="text-muted-foreground h-12 w-12" />
      <p className="text-muted-foreground text-sm">Nothing here</p>
    </div>
  ),
  debugDetail: (
    <div className="card-lodge bg-parchment-100/30 dark:bg-bark-900/20 flex h-96 items-center justify-center">
      <div className="text-muted-foreground flex flex-col items-center gap-4">
        <div className="bg-bark-100 dark:bg-bark-800 flex h-16 w-16 items-center justify-center rounded-2xl">
          <Home className="text-bark-400 h-8 w-8" />
        </div>
        <span className="text-foreground text-sm font-semibold">Nothing here</span>
      </div>
    </div>
  ),
  debugRuns: (
    <div className="card-lodge bg-parchment-100/30 dark:bg-bark-900/20 p-4 text-center">
      <p className="text-muted-foreground text-sm">Nothing here</p>
    </div>
  ),
  intents: (
    <div className="text-muted-foreground dark:bg-bark-800/50 rounded-lg bg-white/50 p-3 text-sm italic">
      Nothing here
    </div>
  ),
  compare: (
    <div className="card-lodge p-12 text-center">
      <div className="bg-forest-100 dark:bg-forest-900/30 mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-full">
        <Home className="text-forest-500 h-10 w-10" />
      </div>
      <h2 className="font-display text-foreground mb-3 text-2xl font-bold">Nothing here</h2>
      <p className="text-muted-foreground mx-auto max-w-md">Some detail</p>
    </div>
  ),
  camper: (
    <div className="card-lodge p-6">
      <div className="text-muted-foreground text-center">Nothing here</div>
    </div>
  ),
  held: (
    <div className="border-border bg-card text-muted-foreground rounded-xl border border-dashed px-4 py-3.5 text-[13.5px] leading-normal">
      Nothing here
    </div>
  ),
}

const EMPTY_PROPS: Partial<Record<EmptyPanelVariant, Partial<ComponentProps<typeof EmptyPanel>>>> =
  {
    weekends: { detail: 'Some detail' },
    sessions: { detail: 'Some detail' },
    geo: { detail: 'Some detail', note: 'A note' },
    roster: { detail: 'Some detail' },
    campers: { detail: 'Some detail', action: CAMPER_DETAIL_ACTION },
    campersAlt: { detail: 'Some detail', action: CAMPER_DETAIL_ACTION },
    bunkGraph: { detail: 'Some detail' },
    scenarios: { detail: 'Some detail' },
    groups: { detail: 'Some detail' },
    sheets: { action: <button type="button">Create Workbooks</button> },
    season: { detail: 'Some detail' },
    debug: { detail: 'Some detail' },
    seasonNone: { action: <button type="button">Start</button> },
    seasonMissing: { action: <a href="/x">Go</a> },
    compare: { detail: 'Some detail' },
  }

describe('EmptyPanel', () => {
  it.each(Object.keys(TODAY_EMPTY) as EmptyPanelVariant[])(
    "%s equals today's markup",
    (variant) => {
      expect(
        html(
          <EmptyPanel
            variant={variant}
            icon={'icon' in EMPTY_PANEL[variant] ? Home : undefined}
            title="Nothing here"
            {...EMPTY_PROPS[variant]}
          />
        )
      ).toBe(html(TODAY_EMPTY[variant]))
    }
  )

  it('covers every variant', () => {
    expect(Object.keys(TODAY_EMPTY).sort()).toEqual(Object.keys(EMPTY_PANEL).sort())
    expect(Object.keys(EMPTY_PANEL)).toHaveLength(32)
  })

  it('held takes placement through className', () => {
    expect(
      html(<EmptyPanel variant="held" title="Nothing here" className="mx-auto my-6 max-w-5xl" />)
    ).toBe(
      html(
        <div className="border-border bg-card text-muted-foreground mx-auto my-6 max-w-5xl rounded-xl border border-dashed px-4 py-3.5 text-[13.5px] leading-normal">
          Nothing here
        </div>
      )
    )
  })

  it('no detail renders no detail element', () => {
    const { container } = render(<EmptyPanel variant="roster" title="Nothing here" />)
    expect(container.querySelectorAll('p')).toHaveLength(1)
  })

  it('action renders last', () => {
    const { container } = render(
      <EmptyPanel
        variant="campers"
        icon={Home}
        title="T"
        detail="D"
        action={<button type="button">Go</button>}
      />
    )
    expect(container.firstElementChild?.lastElementChild?.tagName).toBe('BUTTON')
  })

  it('note renders after detail', () => {
    const { container } = render(
      <EmptyPanel variant="geo" icon={Home} title="T" detail="D" note="N" />
    )
    const ps = Array.from(container.querySelectorAll('p')).map((p) => p.textContent)
    expect(ps).toEqual(['D', 'N'])
  })
})

// Raw markup of the first site of each ErrorPanel variant (table E), with fictional words.
const RED_BOX = 'rounded-xl border border-red-200 bg-red-50'
const T = 'Failed to load'
const D = 'Some detail'
const RETRY = <button type="button">Try again</button>

const TODAY_ERROR: Record<ErrorPanelVariant, ReactElement> = {
  config: (
    <div className={`${RED_BOX} p-4 text-center sm:p-6 dark:border-red-800 dark:bg-red-950/30`}>
      <AlertCircle className="mx-auto mb-2 h-6 w-6 text-red-500 sm:h-8 sm:w-8 dark:text-red-400" />
      <p className="text-sm text-red-700 dark:text-red-300">{T}</p>
    </div>
  ),
  centerIcon: (
    <div className="flex items-center justify-center py-8 text-red-600 dark:text-red-400">
      <AlertCircle className="mr-2 h-5 w-5" />
      <span className="text-sm">{T}</span>
    </div>
  ),
  debug: (
    <div className="card-lodge bg-parchment-100/30 dark:bg-bark-900/20 flex h-48 flex-col items-center justify-center gap-3">
      <AlertCircle className="h-8 w-8 text-red-500" />
      <p className="text-sm text-red-700 dark:text-red-300">{T}</p>
    </div>
  ),
  sheets: (
    <div className="rounded-lg border border-red-200 bg-red-50 p-3 dark:border-red-800 dark:bg-red-950/30">
      <div className="flex items-center gap-2">
        <AlertCircle className="h-4 w-4 flex-shrink-0 text-red-600 dark:text-red-400" />
        <p className="text-sm text-red-600 dark:text-red-400">{T}</p>
      </div>
    </div>
  ),
  login: (
    <div className={`${RED_BOX} p-5 dark:border-red-800/50 dark:bg-red-900/20`}>
      <div className="flex gap-3">
        <AlertCircle className="mt-0.5 h-5 w-5 flex-shrink-0 text-red-600 dark:text-red-400" />
        <div className="flex-1">
          <h3 className="mb-1 font-semibold text-red-800 dark:text-red-200">{T}</h3>
          <p className="mb-4 text-sm text-red-700 dark:text-red-300">{D}</p>
          {RETRY}
        </div>
      </div>
    </div>
  ),
  manage: (
    <div className={`${RED_BOX} p-4 sm:p-6 dark:border-red-800 dark:bg-red-950/30`}>
      <div className="flex items-start gap-3">
        <AlertCircle className="mt-0.5 h-5 w-5 flex-shrink-0 text-red-600 dark:text-red-400" />
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-sm font-bold text-red-800 sm:text-base dark:text-red-200">
            {T}
          </h3>
          <p className="mt-1 text-sm text-red-600 dark:text-red-400">{D}</p>
          {RETRY}
        </div>
      </div>
    </div>
  ),
  boundary: (
    <div className="w-full max-w-md rounded-lg bg-red-50 p-6 dark:bg-red-900/20">
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-6 w-6 flex-shrink-0 text-red-600 dark:text-red-400" />
        <div className="flex-1">
          <h2 className="mb-2 text-lg font-semibold text-red-800 dark:text-red-200">{T}</h2>
          <p className="mb-4 text-sm text-red-700 dark:text-red-300">{D}</p>
          {RETRY}
        </div>
      </div>
    </div>
  ),
  update: (
    <div className="w-full max-w-md rounded-lg bg-blue-50 p-6 dark:bg-blue-900/20">
      <div className="flex items-start gap-3">
        <RefreshCw className="mt-0.5 h-6 w-6 flex-shrink-0 text-blue-600 dark:text-blue-400" />
        <div className="flex-1">
          <h2 className="mb-2 text-lg font-semibold text-blue-800 dark:text-blue-200">{T}</h2>
          <p className="mb-4 text-sm text-blue-700 dark:text-blue-300">{D}</p>
          {RETRY}
        </div>
      </div>
    </div>
  ),
  lodge: (
    <div className="card-lodge border-destructive/50 bg-destructive/5 p-6">
      <p className="text-destructive text-sm font-medium">{T}</p>
    </div>
  ),
  groups: (
    <div className="p-6 text-center" data-panel-error="true">
      <AlertTriangle className="text-destructive mx-auto mb-4 h-12 w-12" />
      <p className="text-destructive mb-2 font-medium">{T}</p>
      <p className="text-muted-foreground text-sm">{D}</p>
    </div>
  ),
  alert: (
    <div
      className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
      role="alert"
    >
      <AlertCircle className="h-4 w-4" />
      {T}
    </div>
  ),
  solverRuns: (
    <div className="flex items-center justify-center rounded-xl border border-red-200 bg-red-50 py-12 text-red-700">
      <AlertCircle className="mr-2 h-6 w-6" />
      {T}
    </div>
  ),
  summary: (
    <div className="text-destructive flex items-center gap-2 py-2 text-sm">
      <AlertCircle className="h-4 w-4 flex-shrink-0" />
      {T}
    </div>
  ),
  geoDashed: (
    <div className="flex items-center justify-center rounded-lg border border-dashed border-red-300 bg-red-50/50 px-4 py-8 dark:border-red-800 dark:bg-red-950/20">
      <span className="text-sm text-red-500 dark:text-red-400">{T}</span>
    </div>
  ),
  popout: (
    <div className="p-6">
      <h1 className="text-lg font-semibold text-red-700">{T}</h1>
      <p className="mt-1 text-sm text-stone-600">{D}</p>
    </div>
  ),
  popoutPlain: (
    <div className="p-6">
      <h1 className="text-lg font-semibold">{T}</h1>
      <p className="text-sm text-stone-600">{D}</p>
    </div>
  ),
  camperDetail: (
    <div className="m-4 rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-800">
      <p>{T}</p>
      {RETRY}
    </div>
  ),
  camperDetailDocked: (
    <div className="fixed inset-y-0 right-0 z-50 m-4 max-w-md rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-800">
      <p>{T}</p>
      {RETRY}
    </div>
  ),
  parentInput: (
    <div
      data-testid="original-bunk-data-error"
      role="alert"
      className="rounded-r-lg border-l-2 border-red-400 bg-red-50/60 px-3 py-2 text-sm text-red-900 dark:border-red-500/60 dark:bg-red-900/20 dark:text-red-200"
    >
      {T}
    </div>
  ),
}

const NEEDS_DETAIL: ErrorPanelVariant[] = [
  'login',
  'manage',
  'boundary',
  'update',
  'groups',
  'popout',
  'popoutPlain',
]
const NEEDS_ACTION: ErrorPanelVariant[] = [
  'login',
  'manage',
  'boundary',
  'update',
  'camperDetail',
  'camperDetailDocked',
]
const ERROR_PROPS: Partial<Record<ErrorPanelVariant, Partial<ComponentProps<typeof ErrorPanel>>>> =
  {
    alert: { role: 'alert' },
    parentInput: { role: 'alert', data: { testid: 'original-bunk-data-error' } },
    groups: { data: { 'panel-error': true } },
  }

describe('ErrorPanel', () => {
  it.each(Object.keys(TODAY_ERROR) as ErrorPanelVariant[])(
    "%s equals today's markup",
    (variant) => {
      expect(
        html(
          <ErrorPanel
            variant={variant}
            title={T}
            detail={NEEDS_DETAIL.includes(variant) ? D : undefined}
            action={NEEDS_ACTION.includes(variant) ? RETRY : undefined}
            {...ERROR_PROPS[variant]}
          />
        )
      ).toBe(html(TODAY_ERROR[variant]))
    }
  )

  it('covers every variant', () => {
    expect(Object.keys(TODAY_ERROR).sort()).toEqual(Object.keys(ERROR_PANEL).sort())
    expect(Object.keys(ERROR_PANEL)).toHaveLength(19)
  })

  it('role="alert" renders the role attribute', () => {
    const { container } = render(<ErrorPanel variant="alert" title={T} role="alert" />)
    expect(container.firstElementChild?.getAttribute('role')).toBe('alert')
  })

  it('data renders data-<key> attributes', () => {
    const { container } = render(
      <ErrorPanel variant="groups" title={T} data={{ 'panel-error': true }} />
    )
    expect(container.firstElementChild?.getAttribute('data-panel-error')).toBe('true')
  })

  it('action renders inside body', () => {
    const { container } = render(
      <ErrorPanel variant="boundary" title={T} detail={D} action={RETRY} />
    )
    const body = container.querySelector('.flex-1')
    expect(body?.lastElementChild?.tagName).toBe('BUTTON')
  })
})

describe('family state', () => {
  it('is a captured family', () => {
    expect(CAPTURED_FAMILIES).toContain('state')
  })
})
