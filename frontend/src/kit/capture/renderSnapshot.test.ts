import { describe, expect, it } from 'vitest'

import { GENERATED_ID, normalisedHtml, normalisedOuterHtml } from './renderSnapshot'

function el(html: string): HTMLElement {
  const d = document.createElement('div')
  d.innerHTML = html
  return d
}

describe('normalisedHtml', () => {
  it('sorts class tokens and drops duplicates', () => {
    expect(normalisedHtml(el('<i class="b a a"></i>'))).toBe(
      normalisedHtml(el('<i class="a b"></i>'))
    )
    expect(normalisedHtml(el('<i class="b a a"></i>'))).toBe('<i class="a b"></i>')
  })

  it('sorts attributes', () => {
    expect(normalisedHtml(el('<a title="t" href="h">x</a>'))).toBe(
      normalisedHtml(el('<a href="h" title="t">x</a>'))
    )
  })

  it('collapses whitespace runs in text to one space, and keeps the space', () => {
    expect(normalisedHtml(el('a   b\n c'))).toBe('a b c')
    expect(normalisedHtml(el('<b>x</b> <i>y</i>'))).toBe('<b>x</b> <i>y</i>')
    expect(normalisedHtml(el('<b>x</b>   \n <i>y</i>'))).toBe('<b>x</b> <i>y</i>')
  })

  it('renumbers generated ids by first appearance and keeps references', () => {
    const a = normalisedHtml(el('<label for="«r0»">l</label><input id="«r0»">'))
    const b = normalisedHtml(el('<label for="_r_5_">l</label><input id="_r_5_">'))
    expect(a).toBe(b)
    expect(a).toContain('for="id-1"')
    expect(a).toContain('id="id-1"')
  })

  it('handles every useId shape, inside longer ids too', () => {
    for (const id of [':r1:', '«r1»', '_r_1_', 'headlessui-listbox-button-_r_2_']) {
      const out = normalisedHtml(el(`<i id="${id}"></i>`))
      expect(out).toMatch(/id="(headlessui-listbox-button-)?id-1"/)
    }
    expect('«r1»'.match(GENERATED_ID)).not.toBeNull()
  })

  it('drops the attributes a plan lists, and no others', () => {
    const out = normalisedHtml(el('<i data-testid="x" data-state="open"></i>'), {
      dropAttributes: ['data-testid'],
    })
    expect(out).toBe('<i data-state="open"></i>')
  })

  it('drops an empty class attribute and comments', () => {
    expect(normalisedHtml(el('<i class=""></i><!-- c -->'))).toBe('<i></i>')
  })

  it('still tells real differences apart', () => {
    const pairs: Array<[string, string]> = [
      ['<i class="px-3"></i>', '<i class="px-4"></i>'],
      ['<span>a</span>', '<div>a</div>'],
      ['<b>Emma</b>', '<b>Liam</b>'],
      ['<b>a</b><i>b</i>', '<i>b</i><b>a</b>'],
    ]
    for (const [x, y] of pairs) expect(normalisedHtml(el(x))).not.toBe(normalisedHtml(el(y)))
  })

  it('does not collapse non-breaking or other unicode spaces', () => {
    expect(normalisedHtml(el('<b>a\u00a0\u00a0b</b>'))).not.toBe(normalisedHtml(el('<b>a b</b>')))
    expect(normalisedHtml(el('<b>a\u00a0b</b>'))).not.toBe(normalisedHtml(el('<b>a b</b>')))
    expect(normalisedHtml(el('<b>a\u202fb</b>'))).not.toBe(normalisedHtml(el('<b>a b</b>')))
    expect(normalisedHtml(el('<b>a  b</b>'))).toBe(normalisedHtml(el('<b>a b</b>')))
  })

  it('keeps whitespace verbatim where it renders', () => {
    expect(normalisedHtml(el('<pre>a  b</pre>'))).not.toBe(normalisedHtml(el('<pre>a b</pre>')))
    expect(normalisedHtml(el('<div class="whitespace-pre-wrap"><span>a  b</span></div>'))).not.toBe(
      normalisedHtml(el('<div class="whitespace-pre-wrap"><span>a b</span></div>'))
    )
  })

  it('records live form state that has no attribute', () => {
    const a = el('<input type="checkbox">')
    const b = el('<input type="checkbox">')
    ;(b.firstElementChild as HTMLInputElement).checked = true
    expect(normalisedHtml(a)).not.toBe(normalisedHtml(b))
  })

  it('serialises the children, not the container', () => {
    const d = el('<span>x</span>')
    d.className = 'b a'
    expect(normalisedHtml(d)).toBe('<span>x</span>')
  })

  it('escapes text and attribute values', () => {
    const d = document.createElement('div')
    d.append('a & <b>')
    d.setAttribute('title', 'q"&')
    expect(normalisedHtml(d)).toBe('a &amp; &lt;b&gt;')
    const i = document.createElement('i')
    i.setAttribute('title', 'q"&')
    expect(normalisedOuterHtml(i)).toBe('<i title="q&quot;&amp;"></i>')
  })
})

describe('normalisedOuterHtml', () => {
  it('includes the element itself', () => {
    const d = el('<div class="b a"><span>x</span></div>').firstElementChild as HTMLElement
    expect(normalisedOuterHtml(d)).toBe('<div class="a b"><span>x</span></div>')
    expect(normalisedHtml(d)).toBe('<span>x</span>')
  })

  it('renumbers ids the same way', () => {
    const d = el('<div id="«r9»"><i for="«r9»"></i></div>').firstElementChild as HTMLElement
    expect(normalisedOuterHtml(d)).toBe('<div id="id-1"><i for="id-1"></i></div>')
  })
})
