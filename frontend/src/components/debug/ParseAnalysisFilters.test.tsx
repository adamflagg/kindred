import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { KIT_FIELD_LABEL } from '../../kit/tokens'
import { aidOptions, chooseAid } from '../../test/aidPicker'
import { ParseAnalysisFilters } from './ParseAnalysisFilters'

function renderFilters(searchQuery = '') {
  const handlers = {
    onSessionChange: vi.fn(),
    onSourceFieldChange: vi.fn(),
    onSearchChange: vi.fn(),
    onReparseSelected: vi.fn(),
    onClearAll: vi.fn(),
  }
  render(
    <ParseAnalysisFilters
      sessions={[
        { id: 'a', cm_id: 1000001, name: 'Session 1' },
        { id: 'b', cm_id: 1000002, name: 'Session 2' },
      ]}
      selectedSessionCmId={1000001}
      selectedSourceField={null}
      searchQuery={searchQuery}
      isReparsing={false}
      isClearing={false}
      selectedCount={85}
      {...handlers}
    />
  )
  return handlers
}

describe('ParseAnalysisFilters', () => {
  it('picks a session by its CampMinder id, and none with All Sessions', async () => {
    const { onSessionChange } = renderFilters()
    expect(await aidOptions('Session')).toEqual(['All Sessions', 'Session 1', 'Session 2'])
    await chooseAid('Session', 'Session 2')
    expect(onSessionChange).toHaveBeenLastCalledWith(1000002)
    await chooseAid('Session', 'All Sessions')
    expect(onSessionChange).toHaveBeenLastCalledWith(null)
  })

  it('picks a source field', async () => {
    const { onSourceFieldChange } = renderFilters()
    await chooseAid('Field', 'Bunking Notes')
    expect(onSourceFieldChange).toHaveBeenLastCalledWith('bunking_notes')
  })

  it('Enter in the search box never reloads the page, and the X clears it', async () => {
    const { onSearchChange } = renderFilters('Emma')
    const box = screen.getByPlaceholderText('Search requester...')
    // A box inside a form is sent by the browser on Enter, which reloads the page and drops the filters.
    expect(box.closest('form')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(onSearchChange).toHaveBeenLastCalledWith('')
  })

  it('names both filters with the dark field label', () => {
    renderFilters()
    for (const name of ['Session', 'Field'])
      expect(screen.getByText(name)).toHaveClass(...KIT_FIELD_LABEL.split(' '))
  })

  it('keeps the search box, Reparse All with its count, and Clear All on the one row', () => {
    renderFilters()
    const row = screen.getByTestId('aid-toolbar')
    expect(row).toContainElement(screen.getByPlaceholderText('Search requester...'))
    expect(row).toContainElement(screen.getByRole('button', { name: /Reparse All \(85\)/ }))
    expect(row).toContainElement(screen.getByRole('button', { name: /Clear All/ }))
  })
})
