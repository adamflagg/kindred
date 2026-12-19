import { describe, expect, it } from 'vitest'
import { BUTTON_LOOK, type ButtonLook } from './buttonLooks'

/** Each literal is the call-site string at the capture base, verbatim (module tokens composed). Never tidy. */
const PINNED: ReadonlyArray<readonly [ButtonLook, string]> = [
  ['lodgePrimary', 'btn-primary'],
  ['lodgePrimarySm', 'btn-primary text-sm'],
  ['lodgePrimaryIcon', 'btn-primary flex items-center gap-2'],
  ['lodgePrimaryDim', 'btn-primary disabled:cursor-not-allowed disabled:opacity-50'],
  ['lodgePrimaryBlock', 'btn-primary flex items-center justify-center gap-2 py-3'],
  ['lodgePrimaryTouch', 'btn-primary flex touch-manipulation items-center gap-2 px-3 py-2 text-sm'],
  ['lodgePrimaryCentered', 'btn-primary flex items-center justify-center gap-1.5 py-2 text-sm'],
  ['lodgePrimaryLg', 'btn-primary px-4 py-3 font-semibold'],
  ['lodgePrimaryMd', 'btn-primary px-4 py-2 text-sm'],
  ['lodgePrimaryNav', 'btn-primary nav-btn-icon-only px-4 py-2'],
  ['lodgePrimary13', 'btn-primary gap-1.5 rounded-[10px] px-3.5 py-[7px] text-[13px]'],
  ['lodgePrimaryCompact', 'btn-primary !rounded-[.6rem] !px-3 !py-1 !text-[12.5px]'],
  [
    'lodgePrimaryRounded',
    'btn-primary !rounded-xl disabled:cursor-not-allowed disabled:opacity-50',
  ],
  [
    'lodgePrimaryRoundedLg',
    'btn-primary !rounded-xl !px-5 !py-2.5 disabled:cursor-not-allowed disabled:opacity-50',
  ],
  [
    'lodgePrimaryRoundedIcon',
    'btn-primary flex items-center gap-2 !rounded-xl disabled:cursor-not-allowed disabled:opacity-50',
  ],
  [
    'lodgePrimaryRoundedIconSaved',
    'btn-primary flex items-center gap-2 !rounded-xl disabled:cursor-not-allowed disabled:opacity-50 !bg-forest-600 !border-forest-600',
  ],
  [
    'lodgeSplitMain',
    'btn-primary border-primary-foreground/20 flex items-center gap-1.5 rounded-none rounded-l-xl border-r px-3 py-2 text-sm disabled:cursor-not-allowed',
  ],
  [
    'lodgeSplitCaret',
    'btn-primary hover:bg-primary/80 flex items-center gap-1 rounded-none rounded-r-xl px-2 py-2 disabled:cursor-not-allowed',
  ],
  ['lodgeSecondary', 'btn-secondary'],
  ['lodgeSecondaryDim', 'btn-secondary disabled:cursor-not-allowed disabled:opacity-50'],
  ['lodgeSecondaryCompact', 'btn-secondary px-3 py-1.5'],
  ['lodgeSecondaryNav', 'btn-secondary nav-btn-icon-only px-4 py-2'],
  ['lodgeSecondaryMd', 'btn-secondary px-4 py-2 text-sm'],
  ['lodgeSecondaryIcon', 'btn-secondary flex items-center gap-1.5 px-3 py-2 text-sm'],
  [
    'lodgeSecondaryIconMuted',
    'btn-secondary flex items-center gap-1.5 px-3 py-2 text-sm text-muted-foreground',
  ],
  [
    'lodgeSecondaryIconDim',
    'btn-secondary flex items-center gap-1.5 disabled:cursor-not-allowed disabled:opacity-50',
  ],
  [
    'lodgeSecondaryTouch',
    'btn-secondary flex touch-manipulation items-center gap-1.5 px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50',
  ],
  [
    'lodgeSecondaryCentered',
    'btn-secondary flex items-center justify-center gap-1.5 py-2 text-center text-sm',
  ],
  ['lodgeGhost', 'btn-ghost'],
  ['lodgeGhostSm', 'btn-ghost text-sm'],
  ['lodgeGhostTall', 'btn-ghost py-2.5'],
  ['lodgeGhostPy2', 'btn-ghost py-2'],
  ['lodgeGhostPy2Sm', 'btn-ghost py-2 text-sm'],
  ['lodgeGhostPad', 'btn-ghost px-4 py-2'],
  ['lodgeGhostMd', 'btn-ghost px-4 py-2 text-sm'],
  ['lodgeGhostIcon', 'btn-ghost p-2'],
  ['lodgeGhostIconXs', 'btn-ghost p-1'],
  ['lodgeGhostIconMuted', 'btn-ghost text-muted-foreground hover:text-foreground p-1.5'],
  ['lodgeGhostIconText', 'btn-ghost flex items-center gap-1.5 px-2 py-1.5 text-sm'],
  ['lodgeGhostCompact', 'btn-ghost !px-2.5 !py-1 !text-[12.5px]'],
  [
    'lodgeAccentIcon',
    'btn-accent flex items-center gap-1.5 transition-all disabled:cursor-not-allowed disabled:opacity-50 sm:gap-2',
  ],
  [
    'solidMd',
    'bg-primary text-primary-foreground shadow-lodge-sm inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-opacity disabled:opacity-50',
  ],
  [
    'outlineMd',
    'border-border text-muted-foreground hover:text-foreground hover:bg-muted/50 inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold transition-colors disabled:opacity-50',
  ],
  [
    'outlineMdTight',
    'border-border text-muted-foreground hover:text-foreground hover:bg-muted/50 inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold transition-colors disabled:opacity-50 px-2.5 py-1',
  ],
  ['actionLink', 'text-xs font-medium hover:underline'],
  ['actionLinkPrimary', 'text-primary text-xs font-medium hover:underline'],
  [
    'actionLinkMuted',
    'text-muted-foreground hover:text-foreground text-xs font-medium hover:underline',
  ],
  ['actionLinkForest', 'text-forest-700 dark:text-forest-300 text-xs font-medium hover:underline'],
  [
    'actionLinkIconPrimary',
    'text-xs font-medium hover:underline inline-flex items-center gap-1.5 disabled:opacity-50 text-primary',
  ],
  [
    'actionLinkIconAmber',
    'text-xs font-medium hover:underline inline-flex items-center gap-1.5 disabled:opacity-50 text-amber-700 dark:text-amber-400',
  ],
  [
    'solidSm',
    'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12.5px] font-semibold disabled:cursor-default disabled:opacity-45 bg-primary text-primary-foreground',
  ],
  [
    'quietSm',
    'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12.5px] font-semibold disabled:cursor-default disabled:opacity-45 text-muted-foreground enabled:hover:bg-muted enabled:hover:text-foreground',
  ],
  [
    'quietSm13',
    'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12.5px] font-semibold disabled:cursor-default disabled:opacity-45 text-muted-foreground enabled:hover:bg-muted enabled:hover:text-foreground !text-[13px]',
  ],
  [
    'dangerSm',
    'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12.5px] font-semibold disabled:cursor-default disabled:opacity-45 bg-primary text-primary-foreground !bg-rose-700 !text-white dark:!bg-rose-300 dark:!text-rose-950',
  ],
  ['linkXs', 'text-primary text-xs hover:underline'],
  [
    'hhButton',
    'inline-flex items-center gap-1.5 whitespace-nowrap rounded-[7px] border px-2.5 py-[3px] text-[12.5px] leading-[1.5] font-semibold disabled:cursor-not-allowed disabled:opacity-50 bg-card border-border text-forest-700 hover:bg-muted dark:text-forest-300',
  ],
  [
    'hhButtonPrimary',
    'inline-flex items-center gap-1.5 whitespace-nowrap rounded-[7px] border px-2.5 py-[3px] text-[12.5px] leading-[1.5] font-semibold disabled:cursor-not-allowed disabled:opacity-50 border-forest-700 bg-forest-700 text-white hover:bg-forest-800 dark:border-forest-500 dark:bg-forest-500 dark:hover:bg-forest-600',
  ],
  [
    'candidateSolidXs',
    'bg-primary text-primary-foreground shadow-lodge-sm inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition-opacity disabled:opacity-50',
  ],
  [
    'candidateOutlineXs',
    'border-border text-muted-foreground hover:text-foreground hover:bg-muted/50 inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50',
  ],
  [
    'mutedPill',
    'bg-muted/50 text-muted-foreground hover:bg-muted flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-all',
  ],
  [
    'solidCsv',
    'bg-primary text-primary-foreground hover:bg-primary/90 flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50',
  ],
  [
    'loginHero',
    'bg-primary text-primary-foreground shadow-lodge-md hover:shadow-lodge-lg flex items-center justify-center gap-2 rounded-xl px-5 py-3.5 font-semibold transition-all duration-200 hover:-translate-y-0.5 active:translate-y-0',
  ],
  ['retryRed', 'rounded bg-red-600 px-3 py-1 text-white'],
  ['forestXs', 'bg-forest-500 rounded px-2 py-1 text-xs text-white'],
  ['redIcon', 'rounded-lg bg-red-500 p-2 text-white shadow-sm transition-colors hover:bg-red-600'],
  ['redMd', 'rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700'],
  [
    'redMdRounded',
    'rounded-md bg-red-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-red-700',
  ],
  [
    'blueMdIcon',
    'flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700',
  ],
  [
    'solidMdBase',
    'bg-primary hover:bg-primary/90 text-primary-foreground rounded-lg px-4 py-2 font-medium transition-colors disabled:opacity-50',
  ],
  [
    'solidMdShadow',
    'bg-primary text-primary-foreground shadow-lodge-sm rounded-lg px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50',
  ],
  [
    'hubActive',
    'shadow-lodge-lg flex items-center gap-2 rounded-xl px-4 py-2.5 transition-all hover:shadow-lodge-xl hover:scale-[1.02] active:scale-[0.98] bg-primary text-primary-foreground',
  ],
  [
    'hubIdle',
    'shadow-lodge-lg flex items-center gap-2 rounded-xl px-4 py-2.5 transition-all hover:shadow-lodge-xl hover:scale-[1.02] active:scale-[0.98] bg-muted/80 text-muted-foreground hover:bg-muted border-border border backdrop-blur-sm',
  ],
  [
    'approveMd',
    'bg-forest-600 hover:bg-forest-700 dark:bg-forest-700 dark:hover:bg-forest-600 rounded-lg px-4 py-2 text-sm font-medium text-white transition-colors',
  ],
  [
    'rejectMd',
    'rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-red-700 dark:bg-red-700 dark:hover:bg-red-600',
  ],
  [
    'solidMdIcon',
    'bg-primary text-primary-foreground hover:bg-primary/90 flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors',
  ],
  [
    'solidMdIconDim',
    'bg-primary text-primary-foreground hover:bg-primary/90 flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors disabled:opacity-50',
  ],
  [
    'amberMd',
    'rounded-lg bg-amber-500 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-amber-600',
  ],
  [
    'forestTouch',
    'bg-forest-600 hover:bg-forest-700 flex min-h-[44px] touch-manipulation items-center gap-2 rounded-xl px-4 py-2 font-medium text-white shadow-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50',
  ],
  [
    'solidTouch',
    'bg-primary text-primary-foreground hover:bg-primary/90 flex min-h-[44px] touch-manipulation items-center gap-2 rounded-xl px-4 py-2 font-medium shadow-sm transition-colors',
  ],
  [
    'solidBar',
    'bg-primary text-primary-foreground hover:bg-primary/90 inline-flex items-center gap-2 rounded-lg px-4 py-1.5 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50',
  ],
  ['solidXsBold', 'bg-primary text-primary-foreground rounded-lg px-3 py-1.5 text-xs font-bold'],
  [
    'solidMdPlain',
    'bg-primary text-primary-foreground hover:bg-primary/90 rounded-lg px-4 py-2 text-sm transition-colors',
  ],
  [
    'solidSmPlain',
    'bg-primary text-primary-foreground hover:bg-primary/90 rounded-lg px-3 py-1.5 text-sm transition-colors',
  ],
  [
    'emeraldSm',
    'rounded bg-emerald-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-800 disabled:opacity-60',
  ],
  [
    'amber600Md',
    'rounded-lg bg-amber-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-amber-700',
  ],
  [
    'amber600MdIconDim',
    'flex items-center gap-2 rounded-lg bg-amber-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50',
  ],
  [
    'amberXs',
    'rounded-md bg-amber-500 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-600',
  ],
  [
    'forestSave',
    'bg-forest-600 hover:bg-forest-700 flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white transition-colors',
  ],
  [
    'forestSaveDim',
    'bg-forest-600 hover:bg-forest-700 flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold text-white transition-colors disabled:opacity-50',
  ],
  [
    'forestSaveLg',
    'bg-forest-600 hover:bg-forest-700 flex items-center gap-2 rounded-xl px-6 py-3 text-base font-semibold text-white shadow-lg transition-colors',
  ],
  [
    'forestXsIcon',
    'bg-forest-600 hover:bg-forest-700 flex items-center gap-1 rounded px-2.5 py-1 text-xs text-white disabled:opacity-50',
  ],
  [
    'solidXsIcon',
    'bg-primary hover:bg-primary/90 text-primary-foreground flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50',
  ],
  [
    'solidXs',
    'bg-primary hover:bg-primary/90 text-primary-foreground rounded-md px-3 py-1.5 text-xs font-medium',
  ],
  [
    'tealBlock',
    'flex items-center justify-center gap-2 rounded-lg bg-teal-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-50',
  ],
  [
    'solidXxs',
    'bg-primary text-primary-foreground rounded-md px-2 py-0.5 text-xs font-medium disabled:opacity-40',
  ],
  [
    'solidSmDim40',
    'bg-primary text-primary-foreground rounded-md px-3 py-1.5 text-sm font-medium disabled:opacity-40',
  ],
  [
    'outcomeGoodMd',
    'rounded-xl px-4 py-2 text-sm font-medium transition-all bg-forest-500 hover:bg-forest-600 shadow-forest-500/20 text-white shadow-lg',
  ],
  [
    'outcomeNeutralMd',
    'rounded-xl px-4 py-2 text-sm font-medium transition-all bg-muted hover:bg-muted/80 text-foreground',
  ],
  [
    'graphLabelsOn',
    'xs:flex flex hidden min-h-[44px] items-center justify-center rounded-xl p-2.5 transition-colors sm:p-2 bg-primary text-primary-foreground',
  ],
  [
    'graphLabelsOff',
    'xs:flex flex hidden min-h-[44px] items-center justify-center rounded-xl p-2.5 transition-colors sm:p-2 bg-muted hover:bg-muted/80',
  ],
  [
    'graphHelpOn',
    'hidden min-h-[44px] items-center justify-center rounded-xl p-2.5 transition-colors sm:flex sm:p-2 bg-primary text-primary-foreground',
  ],
  [
    'graphHelpOff',
    'hidden min-h-[44px] items-center justify-center rounded-xl p-2.5 transition-colors sm:flex sm:p-2 bg-muted hover:bg-muted/80',
  ],
  [
    'graphExpandOn',
    'flex min-h-[44px] touch-manipulation items-center justify-center rounded-xl p-2.5 transition-colors sm:p-2 bg-primary text-primary-foreground',
  ],
  [
    'graphExpandOff',
    'flex min-h-[44px] touch-manipulation items-center justify-center rounded-xl p-2.5 transition-colors sm:p-2 bg-secondary text-secondary-foreground hover:bg-secondary/80',
  ],
  [
    'graphFilterOn',
    'flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-sm font-medium transition-colors sm:px-3 sm:py-2 bg-primary text-primary-foreground',
  ],
  [
    'graphFilterOff',
    'flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-sm font-medium transition-colors sm:px-3 sm:py-2 bg-muted hover:bg-muted/80',
  ],
  [
    'plainOutlineSmGroupConflict',
    'hover:bg-muted rounded-lg border px-4 py-2 text-sm transition-colors',
  ],
  [
    'plainOutlineSmLockGroupAction',
    'hover:bg-muted rounded-lg border px-3 py-1.5 text-sm transition-colors',
  ],
  [
    'hhLink',
    'text-forest-700 dark:text-forest-300 border-forest-700 dark:border-forest-300 cursor-pointer border-b border-dotted text-[12.5px] font-semibold whitespace-nowrap',
  ],
  ['hhToggle', 'text-forest-700 dark:text-forest-300 cursor-pointer text-[12.5px] font-semibold'],
  [
    'hhNoteDotted',
    'text-muted-foreground text-[12.5px] cursor-pointer border-b border-dotted border-current',
  ],
  [
    'hhClear',
    'text-forest-700 dark:text-forest-300 cursor-pointer text-[12.5px] font-semibold hover:underline',
  ],
  [
    'hhDetailsDim',
    'inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-[7px] border border-border bg-card px-2 py-px text-xs leading-[1.5] font-semibold text-forest-700 hover:bg-muted dark:text-forest-300 disabled:hover:bg-card disabled:cursor-not-allowed disabled:opacity-45',
  ],
  ['linkCellFold', 'text-primary font-medium hover:underline text-sm flex pl-4 text-left'],
  ['foldHeadBaseline', 'flex items-baseline gap-0 text-left'],
  ['labelFold', 'text-foreground text-[13.5px] leading-normal font-semibold hover:underline'],
  ['groupHeadingFold', 'text-foreground text-[13.5px] leading-normal font-bold cursor-pointer'],
  ['mutedTextXsStatusSlot', 'text-muted-foreground hover:text-foreground cursor-pointer text-xs'],
  ['linkSmPointer', 'text-primary font-medium hover:underline text-xs cursor-pointer'],
  ['pointer', 'cursor-pointer'],
  ['semibold', 'font-semibold'],
  [
    'kitBtnSmDim',
    'inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-[7px] border border-border bg-card px-2 py-px text-xs leading-[1.5] font-semibold text-forest-700 hover:bg-muted dark:text-forest-300 disabled:cursor-not-allowed disabled:opacity-45',
  ],
  ['smallNoteFull', 'text-muted-foreground text-xs cursor-pointer text-left whitespace-normal'],
  ['smallNoteCut', 'text-muted-foreground text-xs cursor-pointer text-left truncate'],
  ['amberGlyph', 'cursor-pointer text-amber-600 dark:text-amber-400'],
  ['smallPointer', 'text-muted-foreground text-xs cursor-pointer'],
  ['linkSmNormal', 'text-primary font-medium hover:underline text-xs font-normal'],
  [
    'mutedTextXsScenarioControls',
    'text-muted-foreground hover:text-foreground cursor-pointer px-1 text-xs',
  ],
  [
    'reportTitleFold',
    'font-bold !font-sans !text-[13.5px] !leading-normal !tracking-[inherit] text-foreground whitespace-nowrap hover:underline',
  ],
  ['labelLink', 'text-left hover:underline'],
  [
    'mutedIconXsCompareYear',
    'text-muted-foreground hover:text-foreground hover:bg-muted/50 rounded p-1 transition-colors',
  ],
  [
    'compareTrigger',
    'text-muted-foreground hover:text-foreground hover:bg-muted/50 disabled:hover:text-muted-foreground flex items-center gap-1.5 rounded-lg border border-dashed border-current/20 px-3 py-1.5 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent',
  ],
  [
    'mutedIconMdDrillDown',
    'text-muted-foreground hover:text-foreground hover:bg-muted rounded-md p-2',
  ],
  ['primaryLinkSeasonEmptyState', 'text-primary cursor-pointer hover:underline'],
  ['pointerBlock', 'block cursor-pointer text-left'],
  ['primaryTextSm', 'text-primary hover:text-primary/80 text-sm transition-colors'],
  [
    'mutedTextSmAddHouseholdPicker',
    'text-muted-foreground hover:text-foreground flex items-center gap-1 text-sm disabled:cursor-not-allowed disabled:opacity-50',
  ],
  [
    'plainOutlineSmAddToGroupPicker',
    'hover:bg-muted inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50',
  ],
  ['primaryLinkAssignFamily', 'text-primary font-medium hover:underline disabled:opacity-50'],
  [
    'plainOutlineXs',
    'border-border hover:bg-muted rounded-lg border px-2.5 py-1 text-xs transition-colors',
  ],
  [
    'forestLinkXsHouseholdJourney',
    'text-forest-700 hover:text-forest-900 dark:text-forest-300 dark:hover:text-forest-100 rounded px-1.5 py-0.5 text-xs font-semibold underline-offset-2 transition-colors hover:underline',
  ],
  [
    'mutedOutlineXsLodgingUnit',
    'border-border text-muted-foreground hover:text-foreground hover:border-foreground/30 inline-flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-xs font-medium disabled:opacity-40',
  ],
  [
    'mutedOutlineXsLodgingUnit2',
    'border-border text-muted-foreground hover:text-foreground hover:border-foreground/30 inline-flex cursor-grab items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-xs font-medium active:cursor-grabbing disabled:opacity-40',
  ],
  [
    'mutedLinkXxs',
    'text-muted-foreground hover:text-foreground text-[11px] font-semibold underline-offset-2 hover:underline',
  ],
  [
    'primaryLinkXsMapUnitPopover',
    'text-foreground hover:text-primary text-right text-xs font-semibold underline-offset-2 hover:underline',
  ],
  [
    'mutedLinkXsScenarioCompare',
    'text-muted-foreground hover:text-foreground text-xs font-semibold underline-offset-2 hover:underline',
  ],
  [
    'plainOutlineXsWeekendFriendGroups',
    'hover:bg-muted rounded-lg border px-2 py-1 text-xs transition-colors',
  ],
  [
    'dangerOutlineXs',
    'text-destructive hover:bg-muted inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs transition-colors disabled:opacity-50',
  ],
  [
    'plainIconXsWeekendFriendGroups',
    'hover:bg-muted rounded p-1 disabled:cursor-not-allowed disabled:opacity-50',
  ],
  [
    'mutedTextXsWriteIn',
    'text-muted-foreground hover:text-foreground rounded-md px-1.5 py-0.5 text-xs',
  ],
  ['inkLinkSm', 'text-foreground text-left text-sm leading-tight font-semibold hover:underline'],
  [
    'mutedOutlineXxs',
    'text-muted-foreground hover:text-foreground hover:border-foreground/30 border-border flex h-[18px] w-[18px] items-center justify-center rounded-full border text-[11px] leading-none disabled:opacity-40',
  ],
  [
    'mutedTextSmWeekendRoster',
    'text-muted-foreground hover:text-foreground flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium',
  ],
  [
    'linkSmPointerNowrap',
    'text-primary font-medium hover:underline text-xs cursor-pointer whitespace-nowrap',
  ],
  ['primaryLinkXsCancellationVelocity', 'text-primary hover:text-primary/80 text-xs underline'],
  [
    'forestIconSm',
    'hover:bg-forest-100 dark:hover:bg-forest-900/30 text-forest-600 dark:text-forest-400 touch-manipulation rounded-lg p-1.5 transition-colors',
  ],
  [
    'dangerIconSm',
    'hover:bg-destructive/10 text-destructive touch-manipulation rounded-lg p-1.5 transition-colors',
  ],
  [
    'onForestIconMd',
    'text-forest-200 rounded-lg p-2 transition-colors hover:bg-white/10 hover:text-white',
  ],
  [
    'forestText',
    'text-forest-600 hover:text-forest-700 dark:text-forest-400 dark:hover:text-forest-300 font-medium',
  ],
  [
    'campMinderIcon',
    'hover:text-forest-600 dark:hover:text-forest-400 hover:bg-forest-100 dark:hover:bg-forest-900/40 rounded-lg p-2 text-stone-400 transition-all duration-150 dark:text-stone-500',
  ],
  [
    'graphHeadIcon',
    'hover:bg-forest-50/50 dark:hover:bg-forest-950/30 active:bg-forest-100 dark:active:bg-forest-900/40 touch-manipulation rounded-xl p-2.5 transition-colors sm:p-2',
  ],
  ['graphZoom', 'bg-card/95 shadow-lodge-sm touch-manipulation rounded-xl p-2 backdrop-blur-sm'],
  [
    'graphZoomSmHidden',
    'bg-card/95 shadow-lodge-sm touch-manipulation rounded-xl p-2 backdrop-blur-sm sm:hidden',
  ],
  [
    'plainOutlineSm',
    'border-border hover:bg-muted/50 rounded-lg border px-4 py-2 text-sm font-medium',
  ],
  [
    'mutedOutlineSm',
    'text-muted-foreground hover:text-foreground hover:bg-accent inline-flex items-center gap-1 rounded-md border px-3 py-1.5 text-sm font-medium transition-colors',
  ],
  [
    'mutedTextXs',
    'text-muted-foreground hover:bg-muted/50 hover:text-foreground flex items-center gap-1.5 rounded px-1 py-0.5 text-left text-xs transition-colors',
  ],
  ['onDarkIconSm', 'rounded-lg p-1.5 transition-colors hover:bg-white/10'],
  ['onDarkIconMd', 'rounded-xl p-2 transition-colors hover:bg-white/10'],
  [
    'forestOutlineXs',
    'bg-forest-50 text-forest-600 border-forest-300/40 hover:bg-forest-100 dark:bg-forest-900/30 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition',
  ],
  ['plainIconXxs', 'rounded p-0.5 hover:bg-gray-200'],
  [
    'plainTextXs',
    'flex items-center gap-1.5 rounded px-2 py-1 text-xs whitespace-nowrap hover:bg-gray-100',
  ],
  ['plainIconXs', 'hover:bg-muted rounded p-1 transition-colors'],
  [
    'solidTextSm',
    'text-primary-foreground inline-flex items-center gap-2 rounded-lg px-4 py-1.5 text-sm transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50',
  ],
  ['mutedTextSm', 'text-muted-foreground hover:text-foreground flex items-center gap-1 text-sm'],
  ['foldRowIconXs', 'hover:bg-muted/50 flex items-center gap-3 rounded p-1 text-left'],
  ['quietIconXs', 'hover:bg-muted rounded p-1'],
  ['plainIconMd', 'hover:bg-muted rounded-md p-2 transition-colors'],
  [
    'plainOutlineSmMergeRequests',
    'border-border hover:bg-muted rounded-lg border px-4 py-2 text-sm font-medium transition-colors',
  ],
  ['mutedSoft', 'bg-muted hover:bg-muted/80 rounded-lg px-4 py-2 font-medium transition-colors'],
  ['stoneNameRed', 'cursor-pointer font-medium text-stone-900 hover:text-red-700'],
  [
    'detailsFoldRow',
    'text-muted-foreground hover:text-foreground hover:bg-muted/30 flex items-center justify-between px-5 py-3 text-sm transition-colors',
  ],
  [
    'mutedIconMd',
    'text-muted-foreground hover:text-foreground rounded-lg p-2 transition-colors hover:bg-black/10',
  ],
  [
    'dangerFill',
    'bg-destructive text-destructive-foreground hover:bg-destructive/90 flex min-h-[44px] touch-manipulation items-center gap-2 rounded-xl px-4 py-2 font-medium shadow-sm transition-colors disabled:cursor-not-allowed disabled:opacity-50',
  ],
  [
    'mutedTextSmRequestReview',
    'text-muted-foreground hover:bg-muted rounded-lg px-4 py-2 text-sm font-medium transition-colors',
  ],
  [
    'mutedIconXxs',
    'text-muted-foreground hover:text-foreground hover:bg-muted rounded p-0.5 transition-colors',
  ],
  [
    'nameLinkCut',
    'hover:text-primary cursor-pointer truncate text-left font-medium transition-colors hover:underline',
  ],
  [
    'amberIconSm',
    'rounded-lg p-1.5 text-amber-600 opacity-80 transition-colors hover:bg-amber-100 hover:opacity-100 dark:text-amber-400 dark:hover:bg-amber-900/30',
  ],
  [
    'forestIconSmRequestRowDesktop',
    'hover:bg-forest-100 dark:hover:bg-forest-900/30 text-forest-600 dark:text-forest-400 rounded-lg p-1.5 opacity-80 transition-colors hover:opacity-100',
  ],
  [
    'dangerIconSmRequestRowDesktop',
    'hover:bg-destructive/10 text-destructive rounded-lg p-1.5 opacity-80 transition-colors hover:opacity-100',
  ],
  ['dangerIconMd', 'hover:bg-destructive/10 text-destructive rounded-xl p-2 transition-colors'],
  [
    'dangerFillScenarioManagement',
    'bg-destructive hover:bg-destructive/90 text-destructive-foreground shadow-lodge rounded-xl px-4 py-2.5 font-semibold transition-all disabled:opacity-50',
  ],
  [
    'grayOutlineXs',
    'rounded border border-stone-300 bg-white px-2.5 py-1 font-sans text-xs hover:bg-stone-50',
  ],
  ['plainIconSm', 'hover:bg-muted/80 rounded-lg p-1.5 transition-colors'],
  [
    'forestTintSm',
    'bg-forest-50 dark:bg-forest-900/30 border-forest-200 dark:border-forest-800 hover:bg-forest-100 dark:hover:bg-forest-900/50 inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 transition-colors',
  ],
  [
    'forestTintMd',
    'bg-forest-50 dark:bg-forest-900/30 border-forest-200 dark:border-forest-800 hover:bg-forest-100 dark:hover:bg-forest-900/50 inline-flex items-center justify-center gap-2 rounded-xl border px-4 py-2 transition-colors',
  ],
  [
    'onHeroWhite',
    'text-forest-800 dark:text-forest-900 hover:bg-forest-50 inline-flex items-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-semibold shadow-lg ring-1 ring-white/20 transition-all hover:shadow-xl dark:bg-amber-100 dark:ring-amber-200/50 dark:hover:bg-amber-50',
  ],
  [
    'plainOutlineLg',
    'hover:bg-muted border-border flex min-h-[44px] touch-manipulation items-center justify-center border-x p-2.5 transition-colors sm:p-2',
  ],
  [
    'plainIconLgGraphControls',
    'hover:bg-muted flex min-h-[44px] touch-manipulation items-center justify-center rounded-r-xl p-2.5 transition-colors sm:p-2',
  ],
  [
    'mutedIconLg',
    'bg-muted hover:bg-muted/80 flex min-h-[44px] touch-manipulation items-center justify-center rounded-xl p-2.5 transition-colors sm:p-2',
  ],
  [
    'plainIconLg',
    'hover:bg-muted flex min-h-[44px] touch-manipulation items-center justify-center rounded-l-xl p-2.5 transition-colors sm:p-2',
  ],
  [
    'mutedSoftSmGraphDisplayMenu',
    'bg-muted hover:bg-muted/80 flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-sm transition-colors sm:py-2',
  ],
  [
    'primaryTextXsGraphFilterTree',
    'text-primary hover:text-primary/80 inline-flex items-center gap-1 text-xs font-medium',
  ],
  [
    'dottedNameLink',
    'text-left underline decoration-stone-400 decoration-dotted underline-offset-2 hover:decoration-stone-700 focus:decoration-stone-700 focus:outline-none',
  ],
  ['mutedIconXsSubjectNoteEditor', 'text-muted-foreground hover:bg-muted rounded-lg p-1'],
  [
    'mutedOutlineXs',
    'border-border text-muted-foreground hover:border-foreground/30 hover:text-foreground rounded-full border px-2 py-0.5 text-xs font-medium',
  ],
  ['noteAddLink', 'text-forest-700 text-xs font-medium hover:underline'],
  [
    'dangerFillSm',
    'bg-destructive text-destructive-foreground hover:bg-destructive/90 shadow-lodge rounded-xl px-4 py-2.5 text-sm font-semibold transition-all',
  ],
  [
    'redOutlineSm',
    'flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-5 py-2.5 text-sm font-semibold text-red-600 transition-all hover:border-red-300 hover:bg-red-100 dark:border-red-800/50 dark:bg-red-900/20 dark:text-red-400 dark:hover:border-red-700/50 dark:hover:bg-red-900/30',
  ],
  [
    'redTextSm',
    'flex items-center gap-2 rounded-lg px-4 py-2.5 text-left text-sm text-red-600 transition-colors hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30',
  ],
  [
    'mutedOutlineLg',
    'bg-card text-muted-foreground hover:bg-muted hover:text-foreground border-border flex items-center gap-2 rounded-xl border px-5 py-3 text-base font-semibold shadow-lg transition-colors',
  ],
  [
    'plainOutlineSmProcessRequestOptions',
    'border-border hover:bg-muted rounded-lg border px-4 py-2.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
  ],
  ['primaryTextXs', 'text-primary hover:text-primary/80 text-xs font-medium'],
  [
    'mutedSoftXs',
    'bg-muted/50 dark:bg-muted hover:bg-muted text-muted-foreground hover:text-foreground flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition-colors disabled:opacity-50 sm:text-sm',
  ],
  [
    'tealFillXs',
    'flex items-center justify-center rounded-lg bg-teal-100 px-3 py-2 text-xs font-medium text-teal-700 transition-colors hover:bg-teal-200 disabled:opacity-50 sm:text-sm dark:bg-teal-900/40 dark:text-teal-300 dark:hover:bg-teal-900/60',
  ],
  [
    'amberIconXxs',
    'rounded p-0.5 text-amber-600 opacity-0 transition-all group-hover:opacity-100 hover:bg-amber-200 dark:text-amber-400 dark:hover:bg-amber-800',
  ],
  [
    'mutedSoftSm',
    'bg-muted/50 hover:bg-muted text-muted-foreground hover:text-foreground flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm transition-colors',
  ],
  [
    'forestTextXs',
    'text-forest-700 hover:text-forest-900 dark:text-forest-400 dark:hover:text-forest-200 flex items-center gap-1 text-xs font-medium transition-colors disabled:opacity-50',
  ],
  [
    'forestTextXsAddCoords',
    'text-forest-700 hover:text-forest-900 dark:text-forest-400 dark:hover:text-forest-200 text-xs font-medium transition-colors',
  ],
  [
    'forestIconXs',
    'text-muted-foreground hover:text-forest-700 hover:bg-forest-100 dark:hover:text-forest-400 dark:hover:bg-forest-800 rounded p-1 transition-colors',
  ],
  [
    'forestTextXsCanonicalReference',
    'text-forest-700 hover:bg-forest-100 dark:text-forest-400 dark:hover:bg-forest-800 flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium transition-colors',
  ],
  [
    'redFillXs',
    'flex items-center gap-1 rounded bg-red-50 px-2.5 py-1 text-xs text-red-600 hover:bg-red-100 disabled:opacity-50',
  ],
  [
    'forestTextSm',
    'text-forest-700 hover:text-forest-900 dark:text-forest-400 dark:hover:text-forest-200 flex items-center gap-2 text-sm font-medium transition-colors',
  ],
  [
    'mutedIconXs',
    'text-muted-foreground hover:bg-muted hover:text-foreground rounded-full p-1 transition-colors',
  ],
  ['primaryLinkLodgingAliasForm', 'text-primary font-semibold hover:underline'],
  ['mutedText', 'text-muted-foreground hover:text-foreground'],
  ['inkLink', 'text-foreground font-semibold underline-offset-2 hover:underline'],
  [
    'mutedSoftUnitAreaGroup',
    'hover:bg-muted/40 focus-visible:ring-forest-500 bg-muted/20 flex items-center gap-2 px-1 py-2 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none',
  ],
  [
    'mutedLinkSm',
    'text-muted-foreground hover:text-foreground text-sm font-medium hover:underline',
  ],
  ['primaryLinkUnitCapacityFields', 'text-primary font-medium hover:underline'],
  [
    'holdersCount',
    'group text-primary hover:bg-primary/9 aria-expanded:bg-primary/14 inline-flex items-center gap-0.5 rounded-md py-px pr-1 pl-[5px] text-[12.5px] leading-[18px] font-semibold whitespace-nowrap tabular-nums',
  ],
  ['warnLinkXs', 'inline-flex items-center gap-1 text-xs text-rose-700 dark:text-rose-300'],
  [
    'primaryLinkXxs',
    'text-muted-foreground enabled:hover:text-primary text-[11.5px] font-medium tabular-nums enabled:hover:underline',
  ],
  ['primaryLinkRolesMatrix', 'hover:text-primary font-semibold hover:underline'],
  ['primaryLinkSm', 'hover:text-primary text-sm font-semibold hover:underline'],
  ['primaryLinkXxsRolesMatrix', 'hover:text-primary font-mono text-[11px] hover:underline'],
  ['inkSemibold', 'text-foreground text-left font-semibold'],
  [
    'roseOutlineSm',
    'bg-bark-100 dark:bg-bark-800 text-bark-600 dark:text-bark-300 border-bark-200 dark:border-bark-700 inline-flex items-center gap-2 rounded-xl border-2 px-4 py-2.5 text-sm font-medium transition-all duration-200 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:border-rose-800 dark:hover:bg-rose-900/20 dark:hover:text-rose-400',
  ],
  [
    'inkTextParseAnalysisGrouped',
    'text-foreground cursor-pointer truncate text-left font-semibold',
  ],
  [
    'roseIconSm',
    'text-bark-400 rounded-lg p-1.5 transition-all duration-200 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50 dark:hover:bg-rose-900/20',
  ],
  [
    'forestIconSmParseAnalysisGrouped',
    'text-bark-400 hover:text-forest-600 hover:bg-forest-50 dark:hover:bg-forest-900/20 rounded-lg p-1.5 transition-all duration-200 disabled:opacity-50',
  ],
  ['reparseBusy', 'rounded-lg p-2 transition-all duration-200 bg-forest-100 dark:bg-forest-900/30'],
  [
    'reparseIdle',
    'rounded-lg p-2 transition-all duration-200 bg-bark-100 dark:bg-bark-700 hover:bg-forest-100 dark:hover:bg-forest-900/30 opacity-0 group-hover:opacity-100',
  ],
  [
    'barkIconXs',
    'text-bark-400 hover:text-bark-600 dark:text-bark-500 dark:hover:text-bark-300 rounded p-1 transition-colors',
  ],
  ['amberTextXs', 'text-xs text-amber-600 hover:text-amber-700'],
  [
    'barkTextSm',
    'text-bark-600 hover:text-bark-800 dark:text-bark-400 dark:hover:text-bark-200 rounded-lg px-4 py-2 text-sm font-medium transition-colors',
  ],
  [
    'pinOn',
    'rounded-lg p-2 transition-all duration-200 bg-amber-100 text-amber-700 hover:bg-amber-200 dark:bg-amber-900/40 dark:text-amber-400 dark:hover:bg-amber-900/60 disabled:opacity-50',
  ],
  [
    'pinOff',
    'rounded-lg p-2 transition-all duration-200 bg-bark-100 text-bark-500 hover:bg-bark-200 dark:bg-bark-700 dark:text-bark-400 dark:hover:bg-bark-600 disabled:opacity-50',
  ],
  [
    'blueFillSm',
    'inline-flex items-center gap-1.5 rounded-lg bg-blue-50 px-3 py-1.5 text-sm font-medium text-blue-700 transition-colors hover:bg-blue-100 disabled:opacity-50 dark:bg-blue-900/30 dark:text-blue-300 dark:hover:bg-blue-900/50',
  ],
  [
    'amberFillSm',
    'inline-flex items-center gap-1.5 rounded-lg bg-amber-50 px-3 py-1.5 text-sm font-medium text-amber-700 transition-colors hover:bg-amber-100 disabled:opacity-50 dark:bg-amber-900/30 dark:text-amber-300 dark:hover:bg-amber-900/50',
  ],
  [
    'primaryTextXsRequestContext',
    'text-primary hover:text-primary/80 inline-flex items-center gap-1 text-xs font-medium transition-colors',
  ],
  [
    'amberTextXsRequestContext',
    'inline-flex items-center gap-1 text-xs font-medium text-amber-600 transition-colors hover:text-amber-700 disabled:opacity-50 dark:text-amber-400 dark:hover:text-amber-300',
  ],
  [
    'mutedTextXsRequestContext',
    'text-muted-foreground hover:bg-muted rounded-md px-3 py-1.5 text-xs font-medium',
  ],
  ['foldRowXs', 'flex items-center gap-1 py-1 text-left'],
  [
    'mutedOutlineSmPipelineDebug',
    'text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 rounded-lg border border-transparent px-3 py-1.5 text-sm transition-colors hover:border-gray-200 dark:hover:border-gray-700',
  ],
  [
    'mutedTextSmPipelineDebug',
    'text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm transition-colors',
  ],
  [
    'grayOutlineXsDrillDownDrawer',
    'inline-flex items-center gap-1 rounded border border-gray-200 px-2 py-1 text-xs font-medium text-gray-600 hover:border-gray-300 hover:bg-gray-50 hover:text-gray-800',
  ],
  ['grayTextDrillDownDrawer', 'text-gray-400 hover:text-gray-600'],
  [
    'grayOutlineXsPinnedComparison',
    'inline-flex items-center gap-1 rounded border border-gray-200 px-2.5 py-1 text-xs font-medium text-gray-700 hover:border-gray-300 hover:bg-gray-50 hover:text-gray-900',
  ],
  [
    'grayOutlineXsSolverFilters',
    'rounded border border-gray-200 bg-white px-2.5 py-1.5 text-xs text-gray-700 hover:text-gray-900',
  ],
  ['grayFillXs', 'rounded bg-gray-100 px-2 py-1 text-xs hover:bg-gray-200'],
  ['grayIconSquare', 'inline-flex h-7 w-7 items-center justify-center rounded hover:bg-gray-100'],
  ['grayTextSolverRuns', 'font-medium text-gray-700 hover:text-gray-900'],
  [
    'redOutlineXs',
    'rounded border border-red-200 bg-red-50 px-3 py-1 text-xs text-red-700 hover:bg-red-100',
  ],
  [
    'amberOutlineSm',
    'rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-sm font-medium text-amber-900',
  ],
  [
    'grayOutlineSm',
    'rounded-lg border border-dashed border-gray-300 px-2.5 py-1 text-sm text-gray-500 hover:border-gray-400',
  ],
  [
    'forestFillSmSweep',
    'from-forest-500 to-forest-700 rounded-lg bg-gradient-to-br px-4 py-2 text-sm font-semibold text-white shadow-md disabled:cursor-not-allowed disabled:opacity-50',
  ],
]

describe('BUTTON_LOOK (named vocabularies and bespoke filled faces)', () => {
  it.each(PINNED)('%s is the captured string verbatim', (key, literal) => {
    expect(BUTTON_LOOK[key]).toBe(literal)
  })

  it('every key is pinned', () => {
    expect(Object.keys(BUTTON_LOOK).sort()).toEqual(PINNED.map(([k]) => k).sort())
  })
})
