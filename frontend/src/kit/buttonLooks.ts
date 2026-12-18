/**
 * Captured button faces (kit capture C1, plan 12): provisional, each exactly as one call site drew it.
 * Copy, never tidy: token order, duplicates and missing dark: partners are the point. C2 merges them.
 * A key holds the look; placement utilities (margins, w-full, flex-1, ...) stay at the call site.
 */

// Module-token bases, kept private: they exist only to compose the keys below in their source token order.
const ACTION_LINK = 'text-xs font-medium hover:underline'
const SMALL_BTN =
  'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12.5px] font-semibold disabled:cursor-default disabled:opacity-45'
const HH_BUTTON_SHAPE =
  'inline-flex items-center gap-1.5 whitespace-nowrap rounded-[7px] border px-2.5 py-[3px] text-[12.5px] leading-[1.5] font-semibold disabled:cursor-not-allowed disabled:opacity-50'

const SOLID_SM = `${SMALL_BTN} bg-primary text-primary-foreground`
const QUIET_SM = `${SMALL_BTN} text-muted-foreground enabled:hover:bg-muted enabled:hover:text-foreground`
const OUTLINE_MD =
  'border-border text-muted-foreground hover:text-foreground hover:bg-muted/50 inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold transition-colors disabled:opacity-50'
const SECONDARY_ICON = 'btn-secondary flex items-center gap-1.5 px-3 py-2 text-sm'
const ROUNDED_ICON =
  'btn-primary flex items-center gap-2 !rounded-xl disabled:cursor-not-allowed disabled:opacity-50'

export const BUTTON_LOOK = {
  lodgePrimary: 'btn-primary',
  lodgePrimarySm: 'btn-primary text-sm',
  lodgePrimaryIcon: 'btn-primary flex items-center gap-2',
  lodgePrimaryDim: 'btn-primary disabled:cursor-not-allowed disabled:opacity-50',
  lodgePrimaryBlock: 'btn-primary flex items-center justify-center gap-2 py-3',
  lodgePrimaryTouch: 'btn-primary flex touch-manipulation items-center gap-2 px-3 py-2 text-sm',
  lodgePrimaryCentered: 'btn-primary flex items-center justify-center gap-1.5 py-2 text-sm',
  lodgePrimaryLg: 'btn-primary px-4 py-3 font-semibold',
  lodgePrimaryMd: 'btn-primary px-4 py-2 text-sm',
  lodgePrimaryNav: 'btn-primary nav-btn-icon-only px-4 py-2',
  lodgePrimary13: 'btn-primary gap-1.5 rounded-[10px] px-3.5 py-[7px] text-[13px]',
  lodgePrimaryCompact: 'btn-primary !rounded-[.6rem] !px-3 !py-1 !text-[12.5px]',
  lodgePrimaryRounded: 'btn-primary !rounded-xl disabled:cursor-not-allowed disabled:opacity-50',
  lodgePrimaryRoundedLg:
    'btn-primary !rounded-xl !px-5 !py-2.5 disabled:cursor-not-allowed disabled:opacity-50',
  lodgePrimaryRoundedIcon: ROUNDED_ICON,
  lodgePrimaryRoundedIconSaved: `${ROUNDED_ICON} !bg-forest-600 !border-forest-600`,
  lodgeSplitMain:
    'btn-primary border-primary-foreground/20 flex items-center gap-1.5 rounded-none rounded-l-xl border-r px-3 py-2 text-sm disabled:cursor-not-allowed',
  lodgeSplitCaret:
    'btn-primary hover:bg-primary/80 flex items-center gap-1 rounded-none rounded-r-xl px-2 py-2 disabled:cursor-not-allowed',
  lodgeSecondary: 'btn-secondary',
  lodgeSecondaryDim: 'btn-secondary disabled:cursor-not-allowed disabled:opacity-50',
  lodgeSecondaryCompact: 'btn-secondary px-3 py-1.5',
  lodgeSecondaryNav: 'btn-secondary nav-btn-icon-only px-4 py-2',
  lodgeSecondaryMd: 'btn-secondary px-4 py-2 text-sm',
  lodgeSecondaryIcon: SECONDARY_ICON,
  lodgeSecondaryIconMuted: `${SECONDARY_ICON} text-muted-foreground`,
  lodgeSecondaryIconDim:
    'btn-secondary flex items-center gap-1.5 disabled:cursor-not-allowed disabled:opacity-50',
  lodgeSecondaryTouch:
    'btn-secondary flex touch-manipulation items-center gap-1.5 px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50',
  lodgeSecondaryCentered:
    'btn-secondary flex items-center justify-center gap-1.5 py-2 text-center text-sm',
  lodgeGhost: 'btn-ghost',
  lodgeGhostSm: 'btn-ghost text-sm',
  lodgeGhostTall: 'btn-ghost py-2.5',
  lodgeGhostPy2: 'btn-ghost py-2',
  lodgeGhostPy2Sm: 'btn-ghost py-2 text-sm',
  lodgeGhostPad: 'btn-ghost px-4 py-2',
  lodgeGhostMd: 'btn-ghost px-4 py-2 text-sm',
  lodgeGhostIcon: 'btn-ghost p-2',
  lodgeGhostIconXs: 'btn-ghost p-1',
  lodgeGhostIconMuted: 'btn-ghost text-muted-foreground hover:text-foreground p-1.5',
  lodgeGhostIconText: 'btn-ghost flex items-center gap-1.5 px-2 py-1.5 text-sm',
  lodgeGhostOnDark: 'btn-ghost rounded-xl p-2 text-white/70 hover:bg-white/10 hover:text-white',
  lodgeGhostCompact: 'btn-ghost !px-2.5 !py-1 !text-[12.5px]',
  lodgeAccentIcon:
    'btn-accent flex items-center gap-1.5 transition-all disabled:cursor-not-allowed disabled:opacity-50 sm:gap-2',
  solidMd:
    'bg-primary text-primary-foreground shadow-lodge-sm inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-opacity disabled:opacity-50',
  outlineMd: OUTLINE_MD,
  outlineMdTight: `${OUTLINE_MD} px-2.5 py-1`,
  actionLink: ACTION_LINK,
  actionLinkPrimary: `text-primary ${ACTION_LINK}`,
  actionLinkMuted: `text-muted-foreground hover:text-foreground ${ACTION_LINK}`,
  actionLinkForest: `text-forest-700 dark:text-forest-300 ${ACTION_LINK}`,
  actionLinkIconPrimary: `${ACTION_LINK} inline-flex items-center gap-1.5 disabled:opacity-50 text-primary`,
  actionLinkIconAmber: `${ACTION_LINK} inline-flex items-center gap-1.5 disabled:opacity-50 text-amber-700 dark:text-amber-400`,
  solidSm: SOLID_SM,
  quietSm: QUIET_SM,
  quietSm13: `${QUIET_SM} !text-[13px]`,
  dangerSm: `${SOLID_SM} !bg-rose-700 !text-white dark:!bg-rose-300 dark:!text-rose-950`,
  linkXs: 'text-primary text-xs hover:underline',
  hhButton: `${HH_BUTTON_SHAPE} bg-card border-border text-forest-700 hover:bg-muted dark:text-forest-300`,
  hhButtonPrimary: `${HH_BUTTON_SHAPE} border-forest-700 bg-forest-700 text-white hover:bg-forest-800 dark:border-forest-500 dark:bg-forest-500 dark:hover:bg-forest-600`,
  candidateSolidXs:
    'bg-primary text-primary-foreground shadow-lodge-sm inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition-opacity disabled:opacity-50',
  candidateOutlineXs:
    'border-border text-muted-foreground hover:text-foreground hover:bg-muted/50 inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50',
  mutedPill:
    'bg-muted/50 text-muted-foreground hover:bg-muted flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-all',
  solidCsv:
    'bg-primary text-primary-foreground hover:bg-primary/90 flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50',
} as const satisfies Record<string, string>

export type ButtonLook = keyof typeof BUTTON_LOOK
