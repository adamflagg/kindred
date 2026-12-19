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
]

describe('BUTTON_LOOK (named vocabularies and bespoke filled faces)', () => {
  it.each(PINNED)('%s is the captured string verbatim', (key, literal) => {
    expect(BUTTON_LOOK[key]).toBe(literal)
  })

  it('every key is pinned', () => {
    expect(Object.keys(BUTTON_LOOK).sort()).toEqual(PINNED.map(([k]) => k).sort())
  })
})
