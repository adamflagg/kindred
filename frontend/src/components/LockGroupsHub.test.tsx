import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { Camper } from '../types/app-types'
import LockGroupsHub from './LockGroupsHub'

const hub = (pendingCampers: Camper[]) =>
  render(
    <LockGroupsHub
      groups={[]}
      membersByGroup={{}}
      pendingCampers={pendingCampers}
      selectedArea="all"
      campers={pendingCampers}
      onOpenPanel={() => {}}
      isDraftMode
    />
  ).container.firstElementChild

describe('LockGroupsHub', () => {
  it('stands clear above the box for picked campers, which starts 64px up', () => {
    expect(hub([])).toHaveClass('bottom-4')
    expect(hub([{ id: 'c1' } as Camper])).toHaveClass('bottom-[72px]')
  })
})
