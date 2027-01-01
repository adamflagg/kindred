import { render } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { describe, expect, it } from 'vitest'

import type { Camper } from '../types/app-types'
import LockGroupsHub from './LockGroupsHub'

const hub = (
  pendingCampers: Camper[],
  selectedArea: ComponentProps<typeof LockGroupsHub>['selectedArea'] = 'all'
) =>
  render(
    <LockGroupsHub
      groups={[]}
      membersByGroup={{}}
      pendingCampers={pendingCampers}
      selectedArea={selectedArea}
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

  it('stands clear above the box too while the picked campers are in an area not on screen', () => {
    const button = hub([{ id: 'c1', gender: 'M' } as Camper], 'girls')
    expect(button).toHaveTextContent(/^Friend Groups$/)
    expect(button).toHaveClass('bottom-[72px]')
  })
})
