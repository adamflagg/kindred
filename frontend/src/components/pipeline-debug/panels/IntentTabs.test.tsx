import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { IntentTabs } from './IntentTabs'

describe('IntentTabs', () => {
  it('labels a tab whose name was not recorded, so it is never an empty box', () => {
    const items = [{ target_name: 'Emma Johnson' }, { target_name: '' }, { target_name: '' }]
    render(<IntentTabs items={items} activeTab={1} onTabChange={vi.fn()} />)
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Emma Johnson',
      'unnamed 2',
      'unnamed 3',
    ])
    expect(screen.getByRole('tab', { name: 'unnamed 2' })).toHaveAttribute('aria-selected', 'true')
  })
})
