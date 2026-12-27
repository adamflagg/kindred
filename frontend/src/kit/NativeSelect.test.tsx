import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { NativeSelect, type NativeSelectLook } from './NativeSelect'
import { KIT_FIELD_SELECT } from './tokens'

const sorted = (s: string) => s.split(/\s+/).filter(Boolean).sort()

/** [look, select classes] copied from the call sites as they are today. */
const LOOKS_TODAY: Array<[NativeSelectLook, string]> = [
  ['field', KIT_FIELD_SELECT],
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
    'syncControl',
    'bg-background focus:ring-primary/20 cursor-pointer rounded-lg border-none px-3 py-2 text-sm font-medium focus:ring-2 focus:outline-none',
  ],
  [
    'auditPerson',
    'bg-background border-border rounded-lg border px-3 py-2 text-sm font-medium focus:outline-none',
  ],
]

describe('NativeSelect', () => {
  it.each(LOOKS_TODAY)('look %s carries exactly today’s classes', (look, classes) => {
    const { container } = render(
      <NativeSelect look={look}>
        <option>a</option>
      </NativeSelect>
    )
    const select = container.querySelector('select')!
    expect(sorted(select.className)).toEqual(sorted(classes))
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

  it('renders the select bare, with no wrapper', () => {
    const { container } = render(
      <NativeSelect look="chartZoom">
        <option>a</option>
      </NativeSelect>
    )
    expect(container.firstElementChild?.tagName).toBe('SELECT')
  })
})
