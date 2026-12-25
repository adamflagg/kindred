import { describe, expect, it } from 'vitest'

import { KIT_FIELD_LOOKS, KIT_FIELD_MARKS, type FieldLook, type FieldMark } from './fieldLooks'

// Every face is today's class string, verbatim, minus placement (R2). Written from the call sites, not from the module.
const LOOKS: Record<FieldLook, string> = {
  // 13.5px since #3799: it types inside KIT_FIELD_FRAME, beside the 13.5px fields.
  bare: 'bg-transparent py-1 text-[13.5px] focus:outline-none',
  stepper:
    '[appearance:textfield] bg-transparent text-center font-semibold tabular-nums outline-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none',
  file: 'text-foreground file:bg-muted file:text-foreground file:border-border text-sm file:mr-3 file:rounded-lg file:border file:px-3 file:py-1.5 file:text-sm file:font-medium',
  notePlan:
    'min-h-16 resize-y rounded-lg border px-2.5 py-1.5 text-sm leading-snug text-stone-900 focus:border-yellow-500 focus:outline-none border-dashed border-yellow-400 bg-yellow-50',
  splitUnderline:
    'border-border text-foreground h-6 border-0 border-b border-dashed bg-transparent px-0.5 text-right tabular-nums focus:border-primary focus:outline-none',
  noteSaved:
    'min-h-16 resize-y rounded-lg border px-2.5 py-1.5 text-sm leading-snug text-stone-900 focus:border-yellow-500 focus:outline-none border-yellow-200 bg-yellow-100',
  sandbox:
    'bg-card border-border text-foreground box-border h-6 rounded-lg border px-1.5 text-right text-[12.5px] leading-[18px] tabular-nums shadow-[0_1px_2px_hsl(var(--shadow-color)/0.07)] hover:border-[color-mix(in_oklab,var(--color-primary)_50%,var(--color-border))] focus-visible:border-[color-mix(in_oklab,var(--color-primary)_50%,var(--color-border))] focus-visible:ring-2 focus-visible:ring-primary/20 focus-visible:outline-none disabled:cursor-not-allowed disabled:bg-[color-mix(in_oklab,var(--color-muted)_70%,var(--color-card))] disabled:text-muted-foreground disabled:shadow-none disabled:hover:border-border',
}

const MARKS: Record<FieldMark, string> = {
  blocked:
    'border-red-600 bg-red-50 hover:border-red-600 focus-visible:border-red-600 dark:border-red-400 dark:bg-red-950/40 dark:hover:border-red-400 dark:focus-visible:border-red-400',
  invalid:
    'border-red-600 hover:border-red-600 focus-visible:border-red-600 dark:border-red-400 dark:hover:border-red-400 dark:focus-visible:border-red-400',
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

  it('has only the one-offs left: every other look is the kit field (#3799)', () => {
    expect(Object.keys(KIT_FIELD_LOOKS).sort()).toEqual(Object.keys(LOOKS).sort())
  })

  it('derived looks are their base plus one add-on', () => {
    expect(KIT_FIELD_LOOKS.noteSaved.startsWith(NOTE_BASE)).toBe(true)
    expect(KIT_FIELD_LOOKS.notePlan.startsWith(NOTE_BASE)).toBe(true)
  })
})

describe('KIT_FIELD_MARKS', () => {
  // The two red marks also hold their border under KIT_FIELD's green hover and focus border (#3799): staff see the red
  // while they type, as they did before.
  it.each(Object.entries(MARKS))('each mark is its state add-on, verbatim: %s', (key, mark) => {
    expect(KIT_FIELD_MARKS[key as FieldMark]).toBe(mark)
  })

  it('has exactly the captured marks', () => {
    expect(Object.keys(KIT_FIELD_MARKS).sort()).toEqual(Object.keys(MARKS).sort())
  })
})
