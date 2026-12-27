import { fireEvent, render } from '@testing-library/react'
import { Globe } from 'lucide-react'
import { describe, expect, it, vi } from 'vitest'

import { CHIP_SHAPES, CHIP_TONES } from './chipLooks'
import { DisclosureButton, DisclosureDetails, DisclosureSection } from './Disclosure'

const set = (s: string) => new Set(s.split(/\s+/).filter(Boolean))
const classSet = (el: Element) => set(el.getAttribute('class') ?? '')
const expectClasses = (el: Element, expected: string) => expect(classSet(el)).toEqual(set(expected))

describe('Disclosure', () => {
  it('section: closed by default, opens its body on click', () => {
    const { container, getByText, queryByText } = render(
      <DisclosureSection title="Raw">
        <p>body text</p>
      </DisclosureSection>
    )
    expectClasses(container.firstElementChild!, 'border-border border-t')
    const button = container.querySelector('button')!
    expectClasses(
      button,
      'text-muted-foreground hover:text-foreground flex w-full items-center gap-2 py-2 text-left text-sm font-medium'
    )
    expect(container.querySelector('.lucide-chevron-right')).not.toBeNull()
    expectClasses(container.querySelector('svg')!, 'lucide lucide-chevron-right h-3.5 w-3.5')
    expect(queryByText('body text')).toBeNull()
    fireEvent.click(button)
    expect(container.querySelector('.lucide-chevron-down')).not.toBeNull()
    expectClasses(getByText('body text').parentElement!, 'pb-3')
  })

  it('section: defaultOpen starts open', () => {
    const { getByText } = render(
      <DisclosureSection title="Raw" defaultOpen>
        <p>body text</p>
      </DisclosureSection>
    )
    expect(getByText('body text')).toBeTruthy()
  })

  it('accent: draws the badge for note={0}, none for note undefined', () => {
    const { container, rerender } = render(
      <DisclosureButton
        variant="accent"
        open={false}
        onToggle={() => {}}
        title="Notes"
        icon={Globe}
        note={0}
        toneClass="tone-x"
      />
    )
    const button = container.querySelector('button')!
    expectClasses(
      button,
      'flex w-full items-center justify-between rounded-xl p-2.5 transition-all duration-200 hover:scale-[1.01] tone-x'
    )
    const badge = container.querySelector('span.rounded-full')!
    expect(badge.textContent).toBe('0')
    expectClasses(badge, `${CHIP_SHAPES.pill} ${CHIP_TONES['on-tint']}`)
    const caret = container.querySelector('svg:last-child')!
    expectClasses(caret, 'lucide lucide-chevron-down h-4 w-4 transition-transform duration-200')
    rerender(
      <DisclosureButton variant="accent" open onToggle={() => {}} title="Notes" icon={Globe} />
    )
    expect(container.querySelector('span.rounded-full')).toBeNull()
    expect(classSet(container.querySelector('svg:last-child')!).has('rotate-180')).toBe(true)
  })

  const base = { onToggle: () => {}, title: 'Cedar', icon: Globe, note: '3 jobs' }

  it('band: caret first, muted band, prints (note)', () => {
    const { container, rerender } = render(
      <DisclosureButton variant="band" open={false} {...base} />
    )
    const button = container.querySelector('button')!
    expectClasses(
      button,
      'bg-muted/40 hover:bg-muted/60 flex w-full items-center justify-between px-4 py-3 transition-colors'
    )
    expect(container.querySelector('.lucide-chevron-right')).not.toBeNull()
    expectClasses(
      container.querySelector('svg')!,
      'lucide lucide-chevron-right text-muted-foreground h-4 w-4'
    )
    const spans = container.querySelectorAll('span')
    expectClasses(spans[0]!, 'text-foreground font-semibold')
    expectClasses(spans[1]!, 'text-muted-foreground text-sm')
    expect(spans[1]!.textContent).toBe('(3 jobs)')
    rerender(<DisclosureButton variant="band" open {...base} />)
    expect(container.querySelector('.lucide-chevron-down')).not.toBeNull()
  })

  it('phase: caret first, -rotate-90 when closed', () => {
    const { container, rerender } = render(
      <DisclosureButton variant="phase" open={false} {...base} />
    )
    expectClasses(
      container.querySelector('button')!,
      'text-muted-foreground hover:text-foreground flex items-center gap-2 transition-colors'
    )
    const svgs = container.querySelectorAll('svg')
    expectClasses(svgs[0]!, 'lucide lucide-chevron-down h-4 w-4 transition-transform -rotate-90')
    expectClasses(svgs[1]!, 'lucide lucide-globe h-4 w-4')
    const spans = container.querySelectorAll('span')
    expectClasses(spans[0]!, 'text-sm font-medium')
    expectClasses(spans[1]!, 'text-muted-foreground/70 text-xs')
    expect(spans[1]!.textContent).toBe('(3 jobs)')
    rerender(<DisclosureButton variant="phase" open {...base} />)
    expect(classSet(container.querySelector('svg')!).has('-rotate-90')).toBe(false)
  })

  it('rowEnd: caret last with ml-auto, rotate-180 when open', () => {
    const { container, rerender } = render(
      <DisclosureButton variant="rowEnd" open={false} {...base} />
    )
    expectClasses(
      container.querySelector('button')!,
      'text-muted-foreground hover:text-foreground flex w-full items-center gap-2 transition-colors'
    )
    const caret = container.querySelector('button')!.lastElementChild!
    expectClasses(caret, 'lucide lucide-chevron-down ml-auto h-4 w-4 transition-transform')
    expect(container.querySelectorAll('span')[1]!.textContent).toBe('(3 jobs)')
    rerender(<DisclosureButton variant="rowEnd" open {...base} />)
    expect(classSet(container.querySelector('button')!.lastElementChild!).has('rotate-180')).toBe(
      true
    )
  })

  it('iconOnly alone carries type, aria-expanded and the Collapse/Expand label', () => {
    const onToggle = vi.fn()
    const { container, rerender } = render(
      <DisclosureButton variant="iconOnly" open={false} onToggle={onToggle} />
    )
    const button = container.querySelector('button')!
    // The sweep panel's card turns dark (#3799), so the arrow has dark partners.
    expectClasses(
      button,
      'text-gray-500 hover:text-gray-700 dark:text-muted-foreground dark:hover:text-foreground'
    )
    expect(button.getAttribute('type')).toBe('button')
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(button.getAttribute('aria-label')).toBe('Expand')
    expect(container.querySelector('.lucide-chevron-right')).not.toBeNull()
    fireEvent.click(button)
    expect(onToggle).toHaveBeenCalled()
    rerender(<DisclosureButton variant="iconOnly" open onToggle={onToggle} />)
    expect(button.getAttribute('aria-label')).toBe('Collapse')
    expect(container.querySelector('.lucide-chevron-down')).not.toBeNull()
  })

  it('other variants carry no type attribute', () => {
    for (const variant of ['accent', 'band', 'phase', 'rowEnd'] as const) {
      const { container, unmount } = render(
        <DisclosureButton variant={variant} open={false} {...base} />
      )
      expect(container.querySelector('button')!.hasAttribute('type')).toBe(false)
      unmount()
    }
  })

  it.each([
    [
      'danger',
      'rounded-lg border border-red-200 bg-red-50 p-3 dark:text-forest-900',
      'flex cursor-pointer list-none items-center justify-between font-semibold text-red-900 [&::-webkit-details-marker]:hidden',
      `${CHIP_SHAPES.pill} ${CHIP_TONES['red-on-light']}`,
    ],
    [
      'warn',
      'rounded-lg border border-amber-200 bg-amber-50 p-3 dark:text-forest-900',
      'flex items-center justify-between font-semibold text-amber-900 cursor-pointer list-none [&::-webkit-details-marker]:hidden',
      `${CHIP_SHAPES.pill} ${CHIP_TONES['amber-on-light']}`,
    ],
  ] as const)(
    '%s details: open, bare span summary, count pill',
    (variant, details, summary, pill) => {
      const { container } = render(
        <DisclosureDetails variant={variant} summary="Two campers" count={2} open>
          <p>inner</p>
        </DisclosureDetails>
      )
      const el = container.querySelector('details')!
      expect(el.hasAttribute('open')).toBe(true)
      expectClasses(el, details)
      const sum = container.querySelector('summary')!
      expectClasses(sum, summary)
      const [text, count] = Array.from(sum.children)
      expect(text!.hasAttribute('class')).toBe(false)
      expect(text!.textContent).toBe('Two campers')
      expectClasses(count!, pill)
      expect(count!.textContent).toBe('2')
    }
  )

  it('plain: no pill, uppercase summary, closed by default', () => {
    const { container } = render(
      <DisclosureDetails variant="plain" summary="Config snapshot">
        <pre>x</pre>
      </DisclosureDetails>
    )
    const el = container.querySelector('details')!
    expect(el.hasAttribute('open')).toBe(false)
    expectClasses(el, 'rounded-lg bg-gray-50')
    const sum = container.querySelector('summary')!
    expectClasses(
      sum,
      'cursor-pointer px-4 py-3 text-xs font-medium tracking-wide text-gray-500 uppercase'
    )
    expect(sum.children.length).toBe(0)
    expect(sum.textContent).toBe('Config snapshot')
  })
})
