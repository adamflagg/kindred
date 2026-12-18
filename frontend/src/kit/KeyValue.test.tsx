import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { KeyValueBlock, KeyValueGroup, KeyValueList, KeyValueRow } from './KeyValue'

const set = (s: string) => new Set(s.split(/\s+/).filter(Boolean))
const classSet = (el: Element) => set(el.getAttribute('class') ?? '')
const expectClasses = (el: Element, expected: string) => expect(classSet(el)).toEqual(set(expected))

describe('KeyValue', () => {
  it('debug: baseline row, mono value', () => {
    const { container, rerender } = render(
      <KeyValueRow variant="debug" label="Name">
        Emma Johnson
      </KeyValueRow>
    )
    const row = container.firstElementChild!
    expectClasses(row, 'flex items-baseline gap-3 py-1')
    const [label, value] = Array.from(row.children)
    expectClasses(label!, 'text-muted-foreground shrink-0 text-xs font-medium')
    expectClasses(value!, 'text-foreground text-sm')
    rerender(
      <KeyValueRow variant="debug" label="Name" mono>
        1000001
      </KeyValueRow>
    )
    expectClasses(
      container.firstElementChild!.children[1]!,
      'text-foreground text-sm font-mono text-xs'
    )
  })

  it('stacked: label above value; colour, default and warning', () => {
    const { container, rerender } = render(
      <KeyValueRow variant="stacked" label="Target">
        Liam Garcia
      </KeyValueRow>
    )
    const wrapper = container.firstElementChild!
    expect(wrapper.hasAttribute('class')).toBe(false)
    expectClasses(wrapper.children[0]!, 'text-muted-foreground block')
    expectClasses(wrapper.children[1]!, 'font-medium text-foreground')
    rerender(
      <KeyValueRow variant="stacked" label="Target" mono>
        x
      </KeyValueRow>
    )
    expectClasses(container.firstElementChild!.children[1]!, 'font-mono text-foreground')
    rerender(
      <KeyValueRow variant="stacked" label="Target" valueClass="text-green-600 dark:text-green-400">
        x
      </KeyValueRow>
    )
    expectClasses(
      container.firstElementChild!.children[1]!,
      'font-medium text-green-600 dark:text-green-400'
    )
    rerender(
      <KeyValueRow variant="stacked" label="Target" warning>
        x
      </KeyValueRow>
    )
    expectClasses(
      container.firstElementChild!.children[1]!,
      'font-medium text-foreground text-amber-600 italic dark:text-amber-400'
    )
  })

  it('split: dt and dd inside the list; dd class passed through exactly', () => {
    const { container } = render(
      <KeyValueList>
        <KeyValueRow variant="split" label="Area" valueClass="">
          Cedar
        </KeyValueRow>
        <KeyValueRow variant="split" label="Beds" valueClass="font-semibold text-amber-700">
          3 of 4
        </KeyValueRow>
        <KeyValueRow variant="split" label="Sleeps">
          4
        </KeyValueRow>
      </KeyValueList>
    )
    const dl = container.firstElementChild!
    expect(dl.tagName).toBe('DL')
    expectClasses(dl, 'flex flex-col gap-0.5 text-xs')
    const [a, b, c] = Array.from(dl.children)
    expectClasses(a!, 'flex justify-between gap-3')
    expect(a!.children[0]!.tagName).toBe('DT')
    expectClasses(a!.children[0]!, 'text-muted-foreground')
    expect(a!.children[1]!.tagName).toBe('DD')
    expect(a!.children[1]!.getAttribute('class')).toBe('')
    expect(b!.children[1]!.getAttribute('class')).toBe('font-semibold text-amber-700')
    expect(c!.children[1]!.hasAttribute('class')).toBe(false)
  })

  it('group: tracked label over a spaced body', () => {
    const { container } = render(
      <KeyValueGroup label="Input">
        <span>body</span>
      </KeyValueGroup>
    )
    const root = container.firstElementChild!
    expectClasses(root, 'space-y-2')
    expect(root.children[0]!.tagName).toBe('P')
    expectClasses(
      root.children[0]!,
      'text-muted-foreground text-[10px] font-semibold tracking-widest uppercase'
    )
    expect(root.children[0]!.textContent).toBe('Input')
    expectClasses(root.children[1]!, 'space-y-1')
  })

  it('block: label and meta over the muted value box', () => {
    const { container } = render(
      <KeyValueBlock label="Notes" meta={<span>Synced: today</span>}>
        Cabin with Olivia Chen
      </KeyValueBlock>
    )
    expect(container.querySelector('dl')).toBeNull()
    const root = container.firstElementChild!
    expect(root.hasAttribute('class')).toBe(false)
    const [head, dd] = Array.from(root.children)
    expectClasses(head!, 'flex items-center justify-between gap-2')
    expect(head!.children[0]!.tagName).toBe('DT')
    expectClasses(head!.children[0]!, 'text-muted-foreground text-sm font-medium')
    expectClasses(head!.children[1]!, 'text-muted-foreground flex items-center gap-3 text-xs')
    expect(dd!.tagName).toBe('DD')
    expectClasses(dd!, 'bg-muted/50 mt-1 rounded-lg p-3 text-sm whitespace-pre-wrap')
  })
})
