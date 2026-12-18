import { render } from '@testing-library/react'
import { Loader2, RefreshCw, RotateCcw } from 'lucide-react'
import type { ReactElement } from 'react'
import { describe, expect, it } from 'vitest'
import { normalisedHtml } from './capture/renderSnapshot'
import { Spinner, SpinnerRing } from './States'
import {
  SPINNER_RING,
  SPINNER_SIZE,
  SPINNER_TONE,
  type SpinnerRingVariant,
  type SpinnerSize,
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
  })
})
