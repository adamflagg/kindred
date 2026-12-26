import { describe, expect, it } from 'vitest'

import { KIT_CAPTION_LOOKS, KIT_FORM_SECTION, type CaptionLook } from './captionLooks'

// Every face is today's class string, verbatim, minus placement (R2). Written from the call sites, not from the module.
const LOOKS: Record<CaptionLook, string> = {
  column: 'flex flex-col gap-[3px] text-xs font-medium',
  kv: 'flex min-h-7 items-center gap-2.5 border-b border-b-[color-mix(in_oklab,var(--color-border)_75%,var(--color-card))] py-0.5 text-[13px] last:border-b-0 dark:border-b-[color-mix(in_oklab,var(--color-border)_80%,var(--color-card))]',
}

describe('KIT_CAPTION_LOOKS', () => {
  it.each(Object.entries(LOOKS))(
    "each caption look is today's label face, verbatim (%s)",
    (key, face) => {
      expect(KIT_CAPTION_LOOKS[key as CaptionLook]).toBe(face)
    }
  )

  it('has only the two arrangements left: every other caption is the kit label (#3799)', () => {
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
