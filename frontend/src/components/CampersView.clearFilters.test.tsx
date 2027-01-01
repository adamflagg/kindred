/**
 * A session's Campers tab: the clear button sits in the green search band, where the button set's red icon is dark
 * red on dark green (#3803).
 */
import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { aidOptions, aidPicked, chooseAid } from '../test/aidPicker'
import { createWrapper } from '../test/testUtils'
import { KIT_GLYPH_BTN_ON_GREEN } from '../kit/tokens'
import CampersView from './CampersView'
import { expectOneRow } from '../test/listRow'

vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2025 }))

describe('CampersView clear filters', () => {
  it('keeps the big search in the green bar, and the line under it is the small row', () => {
    render(<CampersView sessionId="1000001" campers={[]} bunks={[]} />, {
      wrapper: createWrapper(),
    })
    expect(screen.getByPlaceholderText('Search campers...')).toHaveClass('text-base')
    expectOneRow(screen.getByText('campers'), screen.getByText('0 assigned'))
  })

  it('draws the on-green icon button', () => {
    render(<CampersView sessionId="1000001" campers={[]} bunks={[]} />, {
      wrapper: createWrapper(),
    })
    fireEvent.change(screen.getByPlaceholderText('Search campers...'), {
      target: { value: 'Emma' },
    })

    expect(screen.getByTitle('Clear filters').className).toBe(KIT_GLYPH_BTN_ON_GREEN)
  })

  it('filters with the kit pickers, and the clear button puts them back', async () => {
    render(<CampersView sessionId="1000001" campers={[]} bunks={[]} />, {
      wrapper: createWrapper(),
    })
    expect(await aidOptions('Boys or girls')).toEqual(['All', 'Boys', 'Girls'])
    expect(await aidOptions('Bunk')).toEqual(['All Bunks', 'Unassigned'])
    await chooseAid('Bunk', 'Unassigned')
    expect(aidPicked('Bunk')).toBe('Unassigned')
    fireEvent.click(screen.getByTitle('Clear filters'))
    expect(aidPicked('Bunk')).toBe('All Bunks')
  })
})
