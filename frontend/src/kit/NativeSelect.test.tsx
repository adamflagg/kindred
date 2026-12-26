import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { NativeSelect, type NativeSelectLook } from './NativeSelect'
import { KIT_FIELD_SELECT } from './tokens'

const sorted = (s: string) => s.split(/\s+/).filter(Boolean).sort()

/** [look, select classes, chevron classes] copied from the call sites as they are today. */
const LOOKS_TODAY: Array<[NativeSelectLook, string, string?]> = [
  ['field', KIT_FIELD_SELECT],
  ['solverFilter', 'rounded-lg border border-gray-200 bg-white px-3 py-1.5'],
  ['chartZoom', 'border-border bg-card text-foreground rounded border px-2 py-1 text-xs'],
  [
    'forecastWeek',
    'border-border bg-background text-foreground focus:ring-primary rounded-lg border px-2 py-1 text-sm focus:ring-1 focus:outline-none',
  ],
  [
    'compareYear',
    'border-border bg-background text-foreground focus:ring-primary rounded-lg border px-3 py-1.5 text-sm focus:ring-2 focus:outline-none',
  ],
  [
    'parseFilter',
    'dark:bg-bark-800 border-bark-200 dark:border-bark-700 hover:border-forest-400 dark:hover:border-forest-600 focus:ring-forest-500/20 focus:border-forest-500 cursor-pointer appearance-none rounded-xl border-2 bg-white py-2.5 pr-9 pl-4 text-sm font-medium transition-all duration-200 focus:ring-2 focus:outline-none',
    'text-bark-400 pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2',
  ],
  [
    'runSelect',
    'border-bark-300 bg-parchment-50 text-foreground dark:border-bark-600 dark:bg-bark-800 rounded-lg border px-3 py-2 text-sm focus:ring-2 focus:ring-amber-500/50 focus:outline-none',
  ],
  [
    'syncControl',
    'bg-background focus:ring-primary/20 cursor-pointer rounded-lg border-none px-3 py-2 text-sm font-medium focus:ring-2 focus:outline-none',
  ],
  [
    'auditPerson',
    'bg-background border-border rounded-lg border px-3 py-2 text-sm font-medium focus:outline-none',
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
        look="field"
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

  it.each(['parseFilter'] as const)(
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
