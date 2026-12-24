import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { NativeSelect, type NativeSelectLook } from './NativeSelect'

const sorted = (s: string) => s.split(/\s+/).filter(Boolean).sort()

/** [look, select classes, chevron classes] copied from the call sites as they are today. */
const LOOKS_TODAY: Array<[NativeSelectLook, string, string?]> = [
  ['chartZoom', 'border-border bg-card text-foreground rounded border px-2 py-1 text-xs'],
  ['lodgeInput', 'input-lodge'],
  ['requestType', 'border-border bg-background rounded-lg border px-3 py-2'],
  ['requestTypeSm', 'border-border bg-background rounded-lg border px-3 py-2 text-sm'],
  [
    'forecastWeek',
    'border-border bg-background text-foreground focus:ring-primary rounded-lg border px-2 py-1 text-sm focus:ring-1 focus:outline-none',
  ],
  [
    'compareYear',
    'border-border bg-background text-foreground focus:ring-primary rounded-lg border px-3 py-1.5 text-sm focus:ring-2 focus:outline-none',
  ],
  [
    'processSession',
    'border-border bg-background text-foreground focus:ring-primary/30 focus:border-primary cursor-pointer appearance-none rounded-lg border px-4 py-2.5 focus:ring-2 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50',
    'text-muted-foreground pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2',
  ],
  [
    'configInput',
    'border-border bg-background text-foreground focus:border-forest-500 focus:ring-forest-500 rounded-lg border px-3 py-1.5 text-sm focus:ring-1 focus:outline-none',
  ],
  [
    'syncControl',
    'bg-background focus:ring-primary/20 cursor-pointer rounded-lg border-none px-3 py-2 text-sm font-medium focus:ring-2 focus:outline-none',
  ],
  [
    'auditPerson',
    'bg-background border-border rounded-lg border px-3 py-2 text-sm font-medium focus:outline-none',
  ],
  [
    'lodgingField',
    'border-border bg-background focus:ring-primary/50 rounded-md border px-2 py-1.5 text-sm focus:ring-2 focus:outline-none',
  ],
  [
    'lodgingFieldSnug',
    'border-border bg-background focus:ring-primary/50 rounded-md border px-2 py-1.5 text-sm focus:ring-2 focus:outline-none py-1',
  ],
  [
    'lodgingFieldSnugDim',
    'border-border bg-background focus:ring-primary/50 rounded-md border px-2 py-1.5 text-sm focus:ring-2 focus:outline-none py-1 disabled:opacity-50',
  ],
  [
    'partySize',
    'border-border bg-background text-foreground focus:border-primary/50 focus:ring-primary/10 rounded-md border px-1.5 py-1 text-sm focus:ring-2 focus:outline-none',
  ],
  [
    'assignField',
    'border-border bg-background text-foreground focus:border-primary/50 focus:ring-primary/10 rounded-md border px-1.5 py-1 text-sm font-normal focus:ring-2 focus:outline-none',
  ],
]

describe('NativeSelect', () => {
  it.each(LOOKS_TODAY)('look %s carries exactly today’s classes', (look, classes, chevron) => {
    const { container } = render(
      <NativeSelect look={look}>
        <option>a</option>
      </NativeSelect>
    )
    const select = container.querySelector('select')!
    expect(sorted(select.className)).toEqual(sorted(classes))
    if (chevron) {
      const got = new Set(sorted(select.nextElementSibling!.getAttribute('class') ?? ''))
      for (const c of sorted(chevron)) expect(got.has(c), c).toBe(true)
    }
  })

  it('appends layout classes from className', () => {
    const { container } = render(
      <NativeSelect look="syncControl" className="min-w-[140px]">
        <option>a</option>
      </NativeSelect>
    )
    const select = container.querySelector('select')!
    expect(select).toHaveClass('min-w-[140px]')
    expect(select).toHaveClass('rounded-lg')
  })

  it('passes id, aria-label, value, onChange, disabled, autoFocus and children through', () => {
    let seen = ''
    const { container } = render(
      <NativeSelect
        look="configInput"
        id="s1"
        aria-label="Pick one"
        value="b"
        disabled
        autoFocus
        onChange={(e) => {
          seen = e.target.value
        }}
      >
        <option value="a">A</option>
        <option value="b">B</option>
      </NativeSelect>
    )
    const select = container.querySelector('select')!
    expect(select.id).toBe('s1')
    expect(select.getAttribute('aria-label')).toBe('Pick one')
    expect(select.value).toBe('b')
    expect(select.disabled).toBe(true)
    expect(select.querySelectorAll('option')).toHaveLength(2)
    expect(seen).toBe('')
  })

  it.each(['processSession'] as const)(
    'wraps %s in a relative box, chevron after the select',
    (look) => {
      const { container } = render(
        <NativeSelect look={look}>
          <option>a</option>
        </NativeSelect>
      )
      const select = container.querySelector('select')!
      expect(select.parentElement).toHaveClass('relative')
      expect(select.nextElementSibling?.tagName.toLowerCase()).toBe('svg')
    }
  )

  it('renders the select bare for a look without a chevron', () => {
    const { container } = render(
      <NativeSelect look="chartZoom">
        <option>a</option>
      </NativeSelect>
    )
    expect(container.firstElementChild?.tagName).toBe('SELECT')
  })
})
