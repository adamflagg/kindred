/**
 * Tests for EditableRequestTarget component.
 *
 * Covers the reference banner that shows the lookup context
 * when searching for a camper to assign to a request.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '../test/testUtils'
import EditableRequestTarget from './EditableRequestTarget'

const camperPersons = vi.hoisted((): { list: unknown[]; read: object } => ({ list: [], read: {} }))
const refetch = vi.fn()

vi.mock('../hooks/useSessionCamperPersons', () => ({
  useSessionCamperPersons: () => ({ data: camperPersons.list, refetch, ...camperPersons.read }),
}))

// Mock the pocketbase module
vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: vi.fn(() => ({
      getFullList: vi.fn().mockResolvedValue([]),
    })),
    authStore: {
      isValid: true,
      token: 'mock-token',
      model: { id: 'admin' },
    },
  },
}))

describe('EditableRequestTarget', () => {
  const defaultProps = {
    requestType: 'bunk_with',
    sessionId: 1000001,
    year: 2025,
    requesterCmId: 99999,
    onChange: vi.fn(),
    requestedPersonName: 'Emma Johnson',
  }

  describe('reference banner', () => {
    it('shows session name in the lookup banner when provided', () => {
      render(<EditableRequestTarget {...defaultProps} sessionName="Session 2" />)

      // Open the dropdown to see the banner
      const button = screen.getByRole('button')
      fireEvent.click(button)

      expect(screen.getByText('Looking in Session 2 for:')).toBeInTheDocument()
    })

    it('falls back to "Looking for:" when sessionName is not provided', () => {
      render(<EditableRequestTarget {...defaultProps} />)

      // Open the dropdown
      const button = screen.getByRole('button')
      fireEvent.click(button)

      expect(screen.getByText('Looking for:')).toBeInTheDocument()
    })
  })

  describe('camper list not here', () => {
    const openWith = (read: object) => {
      camperPersons.read = { data: undefined, ...read }
      render(<EditableRequestTarget {...defaultProps} />)
      fireEvent.click(screen.getByRole('button'))
      camperPersons.read = {}
    }

    it('says the campers could not be loaded, not that there are none, and offers Try again', () => {
      openWith({ isLoadingError: true })
      expect(screen.getByText("Couldn't load campers.")).toBeInTheDocument()
      expect(screen.queryByText('No campers found')).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      expect(refetch).toHaveBeenCalledOnce()
    })

    it('says they are loading, not that there are none', () => {
      openWith({ isLoading: true })
      expect(screen.getByText('Loading campers...')).toBeInTheDocument()
      expect(screen.queryByText('No campers found')).not.toBeInTheDocument()
    })
  })

  describe('camper list grade', () => {
    const openWith = (grade: number, age = 12.05) => {
      camperPersons.list = [
        { id: 'p1', cm_id: 1, first_name: 'Liam', last_name: 'Garcia', birthdate: '', age, grade },
      ]
      render(<EditableRequestTarget {...defaultProps} />)
      fireEvent.click(screen.getByRole('button'))
      return screen.getByText('Liam Garcia').nextElementSibling?.textContent
    }

    it('writes the grade as the board cards do', () => {
      expect(openWith(7)).toMatch(/^Age \d+\.\d+ • 7th$/)
    })

    it('says Grad past 12th grade', () => {
      expect(openWith(13)).toMatch(/^Age \d+\.\d+ • Grad$/)
    })

    it('shows the age alone for a zero grade', () => {
      expect(openWith(0)).toMatch(/^Age \d+\.\d+$/)
    })

    it('says No birthdate, never Age 0.00, when CampMinder has none', () => {
      expect(openWith(7, 0)).toBe('No birthdate • 7th')
    })
  })
})
