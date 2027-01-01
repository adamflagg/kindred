import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { KIT_PICKER_OPTIONS } from '../kit/tokens'
import { ScenarioLine } from './ScenarioLine'

describe('ScenarioLine', () => {
  it("opens the kit picker's white list from the band, with the open scenario ticked and New Scenario last", () => {
    const onNew = vi.fn()
    const onSelect = vi.fn()
    render(
      <MemoryRouter>
        <ScenarioLine
          active={{ id: 'sc1', name: 'Draft A' }}
          scenarios={[
            { id: 'sc1', name: 'Draft A' },
            { id: 'sc2', name: 'Draft B' },
          ]}
          canManage
          disabled={false}
          failed={false}
          onSelect={onSelect}
          onNew={onNew}
          onManage={vi.fn()}
          menuLabel="Scenario"
        />
      </MemoryRouter>
    )
    fireEvent.click(screen.getByRole('button', { name: 'Scenario' }))
    expect(screen.getByRole('listbox')).toHaveClass(...KIT_PICKER_OPTIONS.split(' '))
    const options = screen.getAllByRole('option')
    expect(options.map((o) => o.textContent)).toEqual([
      'CampMinder',
      '✓Draft A',
      'Draft B',
      '+ New Scenario',
    ])
    fireEvent.click(screen.getByRole('option', { name: '+ New Scenario' }))
    expect(onNew).toHaveBeenCalled()
    expect(onSelect).not.toHaveBeenCalled()
  })
})
