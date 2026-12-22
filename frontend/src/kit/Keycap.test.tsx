import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { Keycap } from './Keycap'

const set = (s: string) => new Set(s.split(/\s+/).filter(Boolean))

describe('Keycap', () => {
  it.each([
    [
      'inField',
      'border-border text-muted-foreground absolute top-1/2 right-2 -translate-y-1/2 rounded border px-1 font-mono text-xs',
    ],
    ['inline', 'bg-bark-100 dark:bg-bark-700 rounded px-1.5 py-0.5 font-mono'],
    [
      'key',
      'border-border bg-card rounded-[5px] border border-b-2 px-1 font-sans text-[10.5px] leading-4',
    ],
  ] as const)('%s: a kbd with today’s classes', (variant, classes) => {
    const { container } = render(<Keycap variant={variant}>/</Keycap>)
    const el = container.firstElementChild!
    expect(el.tagName).toBe('KBD')
    expect(new Set((el.getAttribute('class') ?? '').split(/\s+/))).toEqual(set(classes))
    expect(el.textContent).toBe('/')
  })
})
