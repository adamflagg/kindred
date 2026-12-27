import { describe, expect, it } from 'vitest'
import { weakInk } from './weakInk'

function box(html: string): Element {
  const root = document.createElement('div')
  root.innerHTML = html
  return root
}

describe('weakInk', () => {
  it.each([
    ['a 600 on a tint', '<p class="text-amber-600">8 over</p>', '8 over: text-amber-600'],
    ['a thinned ink', '<p class="text-red-800/80">23 calls</p>', '23 calls: text-red-800/80'],
    ['a grey 500', '<p class="text-stone-500">Summary</p>', 'Summary: text-stone-500'],
    ['10px words', '<p class="text-[10px]">beds</p>', 'beds: text-[10px]'],
    ['faded words', '<p class="opacity-70">(Draft)</p>', '(Draft): opacity-70'],
    [
      'any other ink thinned',
      '<p class="text-foreground"><b class="text-primary/50">8</b></p>',
      '8: text-primary/50',
    ],
    ['an ink it inherits', '<p class="text-orange-500"><b>8</b></p>', '8: text-orange-500'],
  ])('finds %s', (_, html, line) => {
    expect(weakInk(box(html))).toEqual([line])
  })

  it('leaves strong ink, icons, chips and dark-only inks alone', () => {
    expect(
      weakInk(
        box(`<p class="text-foreground dark:text-amber-400">63%</p><p class="text-muted-foreground">of 65</p>
          <p class="text-amber-600"><b class="text-foreground">8</b></p><svg class="text-amber-500"></svg>
          <span class="inline-block truncate rounded-full text-amber-600">Violated</span>
          <p class="text-amber-600"><b class="text-primary text-sm">8</b></p><span class="text-red-800">Note</span>`)
      )
    ).toEqual([])
  })
})
