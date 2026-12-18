// Kit capture 09b (field): the config value inputs (text, number, range). Harness follows
// ConfigInputs.test.tsx. The ConfigTab search is ToolbarSearch (captured by plan 06).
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
})
