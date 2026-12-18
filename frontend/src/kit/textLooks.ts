/**
 * Captured module text-role tokens (kit capture C1, plan 12): provisional, moved verbatim from lodgingStyles,
 * users/styles and auditStyles. Copy, never tidy. C2 applies the type scale.
 */
const VALUE_WRAP = '[overflow-wrap:anywhere] break-words'
const OLD_VALUE = 'rounded bg-red-100 px-1.5 py-px dark:bg-red-900/35'
const NEW_VALUE = 'rounded bg-emerald-100 px-1.5 py-px dark:bg-emerald-900/35'

export const TEXT_LOOK = {
  amberNote: 'text-xs text-amber-700 dark:text-amber-400',
  groupHeading: 'text-muted-foreground text-xs font-semibold tracking-wide uppercase',
  okText: 'text-emerald-600 dark:text-emerald-400',
  warnText: 'text-rose-700 dark:text-rose-300',
  drawerSectionHead:
    'text-muted-foreground mb-2 text-[11px] font-semibold !tracking-[0.06em] uppercase',
  sectionCount: 'ml-1 font-medium opacity-70',
  monoNote: 'text-muted-foreground font-mono text-xs',
  oldValue: OLD_VALUE,
  newValue: NEW_VALUE,
  oldValueBlock: `${OLD_VALUE} block max-h-[60vh] overflow-auto p-3 font-mono text-xs whitespace-pre-wrap ${VALUE_WRAP}`,
  newValueBlock: `${NEW_VALUE} block max-h-[60vh] overflow-auto p-3 font-mono text-xs whitespace-pre-wrap ${VALUE_WRAP}`,
  valueWrap: VALUE_WRAP,
  valueClamp: 'line-clamp-3',
} as const satisfies Record<string, string>

export type TextLook = keyof typeof TEXT_LOOK
