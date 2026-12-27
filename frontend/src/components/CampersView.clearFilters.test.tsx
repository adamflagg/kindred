/**
 * A session's Campers tab: the clear button sits in the green search band, where the button set's red icon is dark
 * red on dark green (#3803).
 */
import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { createWrapper } from '../test/testUtils'
import { KIT_GLYPH_BTN_ON_GREEN } from '../kit/tokens'
import CampersView from './CampersView'

vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2025 }))

describe('CampersView clear filters', () => {
  it('draws the on-green icon button', () => {
    render(<CampersView sessionId="1000001" campers={[]} bunks={[]} />, {
      wrapper: createWrapper(),
    })
    fireEvent.change(screen.getByPlaceholderText('Search campers...'), {
      target: { value: 'Emma' },
    })

    expect(screen.getByTitle('Clear filters').className).toBe(KIT_GLYPH_BTN_ON_GREEN)
  })
})
