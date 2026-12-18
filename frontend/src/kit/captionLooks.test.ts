import { describe, expect, it } from 'vitest'

import { KIT_CAPTION_LOOKS, KIT_FORM_SECTION, type CaptionLook } from './captionLooks'

// Every face is today's class string, verbatim, minus placement (R2). Written from the call sites, not from the module.
const LOOKS: Record<CaptionLook, string> = {
  stack: 'text-foreground block text-sm font-medium',
  stackPlain: 'block text-sm font-medium',
  stackBold: 'block text-sm font-semibold',
  stackXs: 'block text-xs font-medium',
  stackIcon: 'text-foreground flex items-center gap-2 text-sm font-medium',
  inline: 'text-sm font-medium',
  compact: 'text-xs font-medium',
  muted: 'text-muted-foreground text-xs font-medium',
  upper: 'text-xs font-medium tracking-wide text-gray-600 uppercase',
  column: 'flex flex-col gap-[3px] text-xs font-medium',
  lodging: 'text-muted-foreground block text-xs font-medium',
  reason: 'inline-flex items-center gap-2 text-[12.5px] font-semibold whitespace-nowrap',
  set: 'text-foreground inline-flex items-center gap-1 text-[13px] font-semibold whitespace-nowrap',
  kv: 'flex min-h-7 items-center gap-2.5 border-b border-b-[color-mix(in_oklab,var(--color-border)_75%,var(--color-card))] py-0.5 text-[13px] last:border-b-0 dark:border-b-[color-mix(in_oklab,var(--color-border)_80%,var(--color-card))]',
}

describe('KIT_CAPTION_LOOKS', () => {
  it.each(Object.entries(LOOKS))(
    "each caption look is today's label face, verbatim (%s)",
    (key, face) => {
      expect(KIT_CAPTION_LOOKS[key as CaptionLook]).toBe(face)
    }
  )

  it('has no look beyond the fourteen captured', () => {
    expect(Object.keys(KIT_CAPTION_LOOKS).sort()).toEqual(Object.keys(LOOKS).sort())
  })
})

describe('KIT_FORM_SECTION', () => {
  it("is lodging's section heading, verbatim", () => {
    expect(KIT_FORM_SECTION).toBe(
      'border-border/60 text-muted-foreground mt-1 border-t pt-3 text-xs font-semibold tracking-wide uppercase first:mt-0 first:border-t-0 first:pt-0 sm:col-span-2'
    )
  })
})
