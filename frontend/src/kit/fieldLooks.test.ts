import { describe, expect, it } from 'vitest'

import { KIT_FIELD_LOOKS, KIT_FIELD_MARKS, type FieldLook, type FieldMark } from './fieldLooks'

// Every face is today's class string, verbatim, minus placement (R2). Written from the call sites, not from the module.
const LOOKS: Record<FieldLook, string> = {
  adminMuted:
    'bg-muted/30 dark:bg-muted/50 border-border focus:border-forest-500 focus:ring-forest-500 rounded-lg border px-3 py-2 text-sm focus:ring-1 focus:outline-none',
  adminCell:
    'bg-muted/30 dark:bg-muted/50 border-border rounded border px-2 py-1 text-center text-sm disabled:opacity-60',
  configText:
    'border-border bg-background text-foreground focus:border-forest-500 focus:ring-forest-500 rounded-lg border px-3 py-1.5 font-mono text-sm focus:ring-1 focus:outline-none',
  configNumber:
    'border-border bg-background text-foreground focus:border-forest-500 focus:ring-forest-500 rounded-lg border px-2 py-1.5 text-center font-mono text-sm focus:ring-1 focus:outline-none',
  geoDialog:
    'bg-muted/50 border-border focus:ring-forest-500 rounded-lg border px-3 py-2 text-sm focus:ring-2 focus:outline-none',
  geoDialogSearch:
    'bg-muted/50 border-border focus:ring-forest-500 rounded-lg border py-2 pr-4 pl-10 text-sm focus:ring-2 focus:outline-none',
  bare: 'bg-transparent py-1 text-sm focus:outline-none',
  stepper:
    '[appearance:textfield] bg-transparent text-center font-semibold tabular-nums outline-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none',
  lodging:
    'border-border bg-background focus:ring-primary/50 rounded-md border px-2 py-1.5 text-sm focus:ring-2 focus:outline-none',
  process:
    'border-border bg-background text-foreground placeholder:text-muted-foreground focus:ring-primary/30 focus:border-primary rounded-lg border px-4 py-2.5 focus:ring-2 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50',
  permissionNote: 'border-primary bg-background rounded-md border px-2 py-1 text-[13px]',
  drawer: 'border-border bg-background rounded-md border px-2 py-1 text-sm',
  lodgeIcon: 'input-lodge pl-11',
  lodgeArea: 'input-lodge min-h-[80px] resize-none',
  targetSearch:
    'bg-background focus:ring-primary rounded border py-1.5 pr-3 pl-8 text-sm focus:ring-1 focus:outline-none',
  feedback:
    'border-border bg-background text-foreground placeholder:text-muted-foreground focus:border-primary focus:ring-primary rounded-xl border px-3 py-2 text-sm focus:ring-1 focus:outline-none',
  file: 'text-foreground file:bg-muted file:text-foreground file:border-border text-sm file:mr-3 file:rounded-lg file:border file:px-3 file:py-1.5 file:text-sm file:font-medium',
  graphSearch:
    'border-input focus:ring-ring rounded border px-2 py-1.5 text-sm focus:ring-2 focus:outline-none',
  groupName:
    'bg-background focus:ring-primary/50 rounded-lg border px-3 py-1.5 text-sm focus:ring-2 focus:outline-none',
  scenario:
    'bg-background border-input focus:ring-primary rounded-lg border px-4 py-2 focus:ring-2 focus:outline-none',
  notePlan:
    'min-h-16 resize-y rounded-lg border px-2.5 py-1.5 text-sm leading-snug text-stone-900 focus:border-yellow-500 focus:outline-none border-dashed border-yellow-400 bg-yellow-50',
  traceSearch:
    'border-bark-300 bg-parchment-50 dark:border-bark-600 dark:bg-bark-800 rounded-lg border py-2 pr-3 pl-9 text-sm focus:ring-2 focus:ring-amber-500/50 focus:outline-none',
  traceArea:
    'border-bark-300 bg-parchment-50 dark:border-bark-600 dark:bg-bark-800 rounded-lg border px-3 py-2 text-sm focus:ring-2 focus:ring-amber-500/50 focus:outline-none',
  traceNumber:
    'border-bark-300 bg-parchment-50 dark:border-bark-600 dark:bg-bark-800 rounded-lg border px-3 py-1.5 text-sm focus:ring-2 focus:ring-amber-500/50 focus:outline-none',
  batchNumber:
    'border-bark-300 bg-parchment-50 text-foreground dark:border-bark-600 dark:bg-bark-800 rounded-md border px-2 py-1 text-xs focus:ring-1 focus:ring-amber-500/50 focus:outline-none',
  sweep: 'rounded-lg border border-gray-200 px-2 py-1 text-sm',
  sweepWide: 'rounded-lg border border-gray-200 px-3 py-1.5 text-sm',
  weekendInline:
    'border-border bg-background text-foreground placeholder:text-muted-foreground/60 focus:border-primary/50 focus:ring-primary/10 rounded-md border px-1.5 py-1 text-sm focus:ring-2 focus:outline-none',
  reason:
    'rounded-[7px] border border-forest-700/55 bg-white px-[9px] py-1 text-[13px] font-normal focus:border-forest-700 focus:ring-[3px] focus:ring-forest-700/20 focus:outline-none dark:border-forest-500 dark:bg-card',
  jump: 'border-border bg-card focus:ring-primary/50 rounded-lg border py-1 pr-7 pl-8 text-xs focus:ring-2 focus:outline-none disabled:opacity-60',
  splitUnderline:
    'border-border text-foreground h-6 border-0 border-b border-dashed bg-transparent px-0.5 text-right tabular-nums focus:border-primary focus:outline-none',
  lodgingMono:
    'border-border bg-background focus:ring-primary/50 rounded-md border px-2 py-1.5 text-sm focus:ring-2 focus:outline-none font-mono',
  drawerMono:
    'border-border bg-background rounded-md border px-2 py-1 text-sm disabled:bg-muted disabled:text-muted-foreground font-mono',
  scenarioArea:
    'bg-background border-input focus:ring-primary rounded-lg border px-4 py-2 focus:ring-2 focus:outline-none resize-none',
  noteSaved:
    'min-h-16 resize-y rounded-lg border px-2.5 py-1.5 text-sm leading-snug text-stone-900 focus:border-yellow-500 focus:outline-none border-yellow-200 bg-yellow-100',
  weekendInlineNormal:
    'border-border bg-background text-foreground placeholder:text-muted-foreground/60 focus:border-primary/50 focus:ring-primary/10 rounded-md border px-1.5 py-1 text-sm focus:ring-2 focus:outline-none font-normal',
  weekendInlineFlag:
    'border-border bg-background text-foreground placeholder:text-muted-foreground/60 focus:border-primary/50 focus:ring-primary/10 rounded-md border px-1.5 py-1 text-sm focus:ring-2 focus:outline-none aria-[invalid=true]:border-amber-500',
  sandbox:
    'bg-card border-border text-foreground box-border h-6 rounded-lg border px-1.5 text-right text-[12.5px] leading-[18px] tabular-nums shadow-[0_1px_2px_hsl(var(--shadow-color)/0.07)] hover:border-[color-mix(in_oklab,var(--color-primary)_50%,var(--color-border))] focus-visible:border-[color-mix(in_oklab,var(--color-primary)_50%,var(--color-border))] focus-visible:ring-2 focus-visible:ring-primary/20 focus-visible:outline-none disabled:cursor-not-allowed disabled:bg-[color-mix(in_oklab,var(--color-muted)_70%,var(--color-card))] disabled:text-muted-foreground disabled:shadow-none disabled:hover:border-border',
}

const MARKS: Record<FieldMark, string> = {
  blocked: 'border-red-600 bg-red-50 dark:border-red-400 dark:bg-red-950/40',
  invalid: 'border-red-600 dark:border-red-400',
  changed:
    'border-amber-500 dark:border-amber-500 shadow-[0_0_0_2px_color-mix(in_oklab,var(--color-amber-400)_25%,transparent)]',
  readOnly:
    'read-only:bg-stone-100 read-only:text-stone-500 dark:read-only:bg-stone-800 dark:read-only:text-stone-400',
}

const NOTE_BASE =
  'min-h-16 resize-y rounded-lg border px-2.5 py-1.5 text-sm leading-snug text-stone-900 focus:border-yellow-500 focus:outline-none'

describe('KIT_FIELD_LOOKS', () => {
  it.each(Object.entries(LOOKS))("each field look is today's face, verbatim: %s", (key, face) => {
    expect(KIT_FIELD_LOOKS[key as FieldLook]).toBe(face)
  })

  it('has exactly the captured looks', () => {
    expect(Object.keys(KIT_FIELD_LOOKS).sort()).toEqual(Object.keys(LOOKS).sort())
  })

  it('derived looks are their base plus one add-on', () => {
    expect(KIT_FIELD_LOOKS.lodgingMono).toBe(`${KIT_FIELD_LOOKS.lodging} font-mono`)
    expect(KIT_FIELD_LOOKS.scenarioArea).toBe(`${KIT_FIELD_LOOKS.scenario} resize-none`)
    expect(KIT_FIELD_LOOKS.weekendInlineNormal).toBe(`${KIT_FIELD_LOOKS.weekendInline} font-normal`)
    expect(KIT_FIELD_LOOKS.weekendInlineFlag).toBe(
      `${KIT_FIELD_LOOKS.weekendInline} aria-[invalid=true]:border-amber-500`
    )
    expect(KIT_FIELD_LOOKS.drawerMono.startsWith(`${KIT_FIELD_LOOKS.drawer} `)).toBe(true)
    expect(KIT_FIELD_LOOKS.noteSaved.startsWith(NOTE_BASE)).toBe(true)
    expect(KIT_FIELD_LOOKS.notePlan.startsWith(NOTE_BASE)).toBe(true)
  })
})

describe('KIT_FIELD_MARKS', () => {
  it.each(Object.entries(MARKS))("each mark is today's state add-on, verbatim: %s", (key, mark) => {
    expect(KIT_FIELD_MARKS[key as FieldMark]).toBe(mark)
  })

  it('has exactly the captured marks', () => {
    expect(Object.keys(KIT_FIELD_MARKS).sort()).toEqual(Object.keys(MARKS).sort())
  })
})
