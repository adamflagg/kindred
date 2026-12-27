import { describe, expect, it } from 'vitest'
import { BUTTON_LOOK, type ButtonLook } from './buttonLooks'

/**
 * What C2's one button set (#3803) left as it was: the two headers (the Summer board's with its season bar, and
 * the Sync page's), and the names, fold-out headings and one-offs. Each literal is the captured string, verbatim.
 */
const PINNED: ReadonlyArray<readonly [ButtonLook, string]> = [
  ['lodgePrimary', 'btn-primary'],
  ['lodgePrimaryNav', 'btn-primary nav-btn-icon-only px-4 py-2'],
  [
    'lodgeSplitMain',
    'btn-primary border-primary-foreground/20 flex items-center gap-1.5 rounded-none rounded-l-xl border-r px-3 py-2 text-sm disabled:cursor-not-allowed',
  ],
  [
    'lodgeSplitCaret',
    'btn-primary hover:bg-primary/80 flex items-center gap-1 rounded-none rounded-r-xl px-2 py-2 disabled:cursor-not-allowed',
  ],
  ['lodgeSecondary', 'btn-secondary'],
  ['lodgeSecondaryNav', 'btn-secondary nav-btn-icon-only px-4 py-2'],
  ['lodgeSecondaryIcon', 'btn-secondary flex items-center gap-1.5 px-3 py-2 text-sm'],
  [
    'lodgeSecondaryIconMuted',
    'btn-secondary flex items-center gap-1.5 px-3 py-2 text-sm text-muted-foreground',
  ],
  [
    'lodgeSecondaryIconDim',
    'btn-secondary flex items-center gap-1.5 disabled:cursor-not-allowed disabled:opacity-50',
  ],
  ['lodgeGhostSm', 'btn-ghost text-sm'],
  ['lodgeGhostIcon', 'btn-ghost p-2'],
  ['lodgeGhostIconMuted', 'btn-ghost text-muted-foreground hover:text-foreground p-1.5'],
  [
    'lodgeAccentIcon',
    'btn-accent flex items-center gap-1.5 transition-all disabled:cursor-not-allowed disabled:opacity-50 sm:gap-2',
  ],
  [
    'loginHero',
    'bg-primary text-primary-foreground shadow-lodge-md hover:shadow-lodge-lg flex items-center justify-center gap-2 rounded-xl px-5 py-3.5 font-semibold transition-all duration-200 hover:-translate-y-0.5 active:translate-y-0',
  ],
  [
    'hubActive',
    'shadow-lodge-lg flex items-center gap-2 rounded-xl px-4 py-2.5 transition-all hover:shadow-lodge-xl hover:scale-[1.02] active:scale-[0.98] bg-primary text-primary-foreground',
  ],
  [
    'hubIdle',
    'shadow-lodge-lg flex items-center gap-2 rounded-xl px-4 py-2.5 transition-all hover:shadow-lodge-xl hover:scale-[1.02] active:scale-[0.98] bg-muted/80 text-muted-foreground hover:bg-muted border-border border backdrop-blur-sm',
  ],
  ['foldHeadBaseline', 'flex items-baseline gap-0 text-left'],
  ['labelFold', 'text-foreground text-[13.5px] leading-normal font-semibold hover:underline'],
  ['groupHeadingFold', 'text-foreground text-[13.5px] leading-normal font-bold cursor-pointer'],
  ['pointer', 'cursor-pointer'],
  ['smallNoteFull', 'text-muted-foreground text-xs cursor-pointer text-left whitespace-normal'],
  ['smallNoteCut', 'text-muted-foreground text-xs cursor-pointer text-left truncate'],
  ['amberGlyph', 'cursor-pointer text-amber-600 dark:text-amber-400'],
  [
    'reportTitleFold',
    'font-bold font-sans text-[13.5px] leading-normal tracking-[inherit] text-foreground whitespace-nowrap hover:underline',
  ],
  ['labelLink', 'text-left hover:underline'],
  ['pointerBlock', 'block cursor-pointer text-left'],
  ['inkLinkSm', 'text-foreground text-left text-sm leading-tight font-semibold hover:underline'],
  ['primaryLinkXsCancellationVelocity', 'text-primary hover:text-primary/80 text-xs underline'],
  ['graphZoom', 'bg-card/95 shadow-lodge-sm touch-manipulation rounded-xl p-2 backdrop-blur-sm'],
  [
    'graphZoomSmHidden',
    'bg-card/95 shadow-lodge-sm touch-manipulation rounded-xl p-2 backdrop-blur-sm sm:hidden',
  ],
  ['plainIconXxs', 'rounded p-0.5 hover:bg-gray-200'],
  [
    'plainTextXs',
    'flex items-center gap-1.5 rounded px-2 py-1 text-xs whitespace-nowrap hover:bg-gray-100',
  ],
  [
    'solidTextSm',
    'text-primary-foreground inline-flex items-center gap-2 rounded-lg px-4 py-1.5 text-sm transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50',
  ],
  ['foldRowIconXs', 'hover:bg-muted/50 flex items-center gap-3 rounded p-1 text-left'],
  ['stoneNameRed', 'cursor-pointer font-medium text-stone-900 hover:text-red-700'],
  [
    'detailsFoldRow',
    'text-muted-foreground hover:text-foreground hover:bg-muted/30 flex items-center justify-between px-5 py-3 text-sm transition-colors',
  ],
  [
    'nameLinkCut',
    'hover:text-primary cursor-pointer truncate text-left font-medium transition-colors hover:underline',
  ],
  [
    'onHeroWhite',
    'text-forest-800 dark:text-forest-900 hover:bg-forest-50 inline-flex items-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-semibold shadow-lg ring-1 ring-white/20 transition-all hover:shadow-xl dark:bg-amber-100 dark:ring-amber-200/50 dark:hover:bg-amber-50',
  ],
  [
    'dottedNameLink',
    'text-left underline decoration-stone-400 decoration-dotted underline-offset-2 hover:decoration-stone-700 focus:decoration-stone-700 focus:outline-none',
  ],
  [
    'amberIconXxs',
    'rounded p-0.5 text-amber-600 opacity-0 transition-all group-hover:opacity-100 hover:bg-amber-200 dark:text-amber-400 dark:hover:bg-amber-800',
  ],
  [
    'mutedSoftSm',
    'bg-muted/50 hover:bg-muted text-muted-foreground hover:text-foreground flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm transition-colors',
  ],
  ['inkLink', 'text-foreground font-semibold underline-offset-2 hover:underline'],
  [
    'mutedSoftUnitAreaGroup',
    'hover:bg-muted/40 focus-visible:ring-forest-500 bg-muted/20 flex items-center gap-2 px-1 py-2 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none',
  ],
  [
    'holdersCount',
    'group text-primary hover:bg-primary/9 aria-expanded:bg-primary/14 inline-flex items-center gap-0.5 rounded-md py-px pr-1 pl-[5px] text-[12.5px] leading-[18px] font-semibold whitespace-nowrap tabular-nums',
  ],
  ['primaryLinkRolesMatrix', 'hover:text-primary font-semibold hover:underline'],
  ['primaryLinkSm', 'hover:text-primary text-sm font-semibold hover:underline'],
  ['primaryLinkXxsRolesMatrix', 'hover:text-primary font-mono text-[11px] hover:underline'],
  ['inkSemibold', 'text-foreground text-left font-semibold'],
  [
    'inkTextParseAnalysisGrouped',
    'text-foreground cursor-pointer truncate text-left font-semibold',
  ],
  ['foldRowXs', 'flex items-center gap-1 py-1 text-left'],
]

describe('BUTTON_LOOK (the two headers and the leftovers)', () => {
  it.each(PINNED)('%s is the captured string verbatim', (key, literal) => {
    expect(BUTTON_LOOK[key]).toBe(literal)
  })

  it('every key is pinned', () => {
    expect(Object.keys(BUTTON_LOOK).sort()).toEqual(PINNED.map(([k]) => k).sort())
  })
})
