// Kit capture 09b (field): the config value inputs (text, number, range). Harness follows
// ConfigInputs.test.tsx. The SummerSetupPage search is ToolbarSearch (captured by plan 06).
import { render } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { NumberInput, Slider, TextInput } from '../../components/admin/ConfigInputs'
import { fieldSites } from './fieldSites'
import { expectFixture } from './fixture'

describe('field capture: admin config inputs', () => {
  it('ConfigInputs.inputs', () => {
    const { container } = render(
      <div>
        <TextInput value="solver-v2" onChange={vi.fn()} />
        <NumberInput value="12" onChange={vi.fn()} config={{ min: 0, max: 50 }} />
        <Slider value="40" onChange={vi.fn()} config={{ min: 0, max: 100 }} />
      </div>
    )
    expectFixture('field', 'config-inputs-inputs', fieldSites(container))
  })

  // The range input alone (above) misses the wrapper and the readout that RangeField also
  // draws, so this pins the whole slider body: wrapper, input, and the suffix/precision readout.
  it('ConfigInputs.slider', () => {
    const { container } = render(
      <Slider
        value="0.75"
        onChange={vi.fn()}
        config={{ min: 0, max: 1, step: 0.05, suffix: '%', precision: 2 }}
      />
    )
    expectFixture('field', 'config-inputs-slider', fieldSites(container, { withParent: true }))
  })
})
