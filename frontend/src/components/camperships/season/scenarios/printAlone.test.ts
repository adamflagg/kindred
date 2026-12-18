/**
 * Compare prints alone (§S5 H; V F4): the app's own chrome (the nav, the Season bar, the cache line; the version is in the nav's user menu) stays off the paper while a compare is on screen, and only then, so every other page prints as it did.
 * Source-level: jsdom has no print media and no :has(), so the rule and its two ends are pinned by their literals.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const src = (path: string) => readFileSync(resolve(__dirname, '../../../../', path), 'utf-8')

describe('Compare prints alone (V F4)', () => {
  it('hides the app chrome in print only while a compare marks the page', () => {
    expect(src('index.css').replace(/\s+/g, ' ')).toContain(
      '@media print { body:has([data-print-alone]) [data-app-chrome] { display: none !important; } }'
    )
  })

  it('marks the nav (the version lives in its user menu), the Season bar and the cache line as app chrome', () => {
    // The nav and the cache line are marked in the layout; the Season bar is the kit's
    // SubBar, which marks itself.
    const layout = src('layouts/AppLayout.tsx')
    expect(layout.match(/data-app-chrome/g)).toHaveLength(2)
    expect(layout).toContain('<SubBar')
    const subBar = src('kit/AppNav.tsx').split('export function SubBar(')[1]?.split('\nexport ')[0]
    expect(subBar?.match(/data-app-chrome/g)).toHaveLength(1)
  })

  it('marks the compare as the page that prints alone', () => {
    expect(src('components/camperships/season/scenarios/CompareTable.tsx')).toContain(
      'data-print-alone'
    )
  })
})
