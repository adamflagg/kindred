// Kit capture 09a (checkbox): the config switch (on, off, disabled). Harness follows ConfigInputs.test.tsx.
import { render } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { ToggleSwitch } from '../../components/admin/ConfigInputs'
import { expectFixture } from './fixture'
import { boxSites } from './formsSites'

describe('checkbox capture: admin config', () => {
  it('ConfigToggle.onOff', () => {
    const { container } = render(
      <div>
        <ToggleSwitch value="1" onChange={vi.fn()} />
        <ToggleSwitch value="0" onChange={vi.fn()} />
        <ToggleSwitch value="1" onChange={vi.fn()} disabled />
      </div>
    )
    expectFixture('checkbox', 'config-toggle-on-off', boxSites(container))
  })
})
