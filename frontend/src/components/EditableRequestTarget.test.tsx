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

  it('opens its list clear of the strip the page keeps for its scrollbar', () => {
    const page = vi
      .spyOn(document.documentElement, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, 0, 790, 3000))
    render(<EditableRequestTarget {...defaultProps} />)
    const button = screen.getByRole('button')
    button.getBoundingClientRect = () => new DOMRect(700, 100, 80, 20)
    fireEvent.click(button)
    // 790 - 340
    expect(screen.getByText('Looking for:').closest<HTMLElement>('.fixed')?.style.left).toBe(
      '450px'
    )
    page.mockRestore()
  })

  it('opens its list over the name where the window ends under it, not cut off', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(411)
    render(<EditableRequestTarget {...defaultProps} />)
    const button = screen.getByRole('button')
    // 768 - 390 = 378 under it: too low for the list, and no more than that over it.
    button.getBoundingClientRect = () => new DOMRect(100, 350, 80, 40)
    fireEvent.click(button)
    const list = screen.getByText('Looking for:').closest<HTMLElement>('.fixed')
    expect(list?.style.top).toBe('394px')
    expect(list?.style.maxHeight).toBe('366px')
    height.mockRestore()
  })

  it('points its arrow up while its list stands over it', () => {
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(411)
    render(<EditableRequestTarget {...defaultProps} />)
    const button = screen.getByRole('button')
    button.getBoundingClientRect = () => new DOMRect(100, 600, 80, 40)
    fireEvent.click(button)
    expect(button.querySelector('.lucide-chevron-up')).not.toBeNull()
    fireEvent.click(button)
    expect(button.querySelector('.lucide-chevron-up')).toBeNull()
    height.mockRestore()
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

  describe('finding a camper', () => {
    const person = (cm_id: number, first_name: string, last_name: string, over: object = {}) => ({
      id: `p${cm_id}`,
      cm_id,
      first_name,
      last_name,
      preferred_name: '',
      birthdate: '',
      age: 12,
      grade: 6,
      session_cm_id: 1000001,
      ...over,
    })
    const open = (typed: string) => {
      camperPersons.list = [
        person(1, 'Theodore', 'Winterbourne', { preferred_name: '"Teddy"' }),
        person(2, 'Vikram', 'Igwe', { preferred_name: 'vikram' }),
        person(3, 'Shiloh', 'Achterberg', { session_cm_id: 1000003 }),
        person(4, 'Bruno', 'Rook', { preferred_name: 'Rook' }),
      ]
      render(<EditableRequestTarget {...defaultProps} />)
      fireEvent.click(screen.getByRole('button'))
      fireEvent.change(screen.getByPlaceholderText('Search by name...'), {
        target: { value: typed },
      })
    }

    it.each(['Theodore Winterbourne', 'teddy winterbourne', 'winterbourne'])(
      'finds one with a nickname by "%s"',
      (typed) => {
        open(typed)
        expect(screen.getByText('Theodore "Teddy" Winterbourne')).toBeInTheDocument()
        expect(screen.queryByText('Vikram Igwe')).not.toBeInTheDocument()
      }
    )

    it('leaves out a nickname that only repeats the first name', () => {
      open('igwe')
      expect(screen.getByText('Vikram Igwe')).toBeInTheDocument()
    })

    it('shows a nickname that is the last name', () => {
      open('bruno')
      expect(screen.getByText('Bruno "Rook" Rook')).toBeInTheDocument()
    })

    it('says which camper is in an all-gender cabin, and nothing of the others', () => {
      open('')
      expect(screen.getByText('Shiloh Achterberg').nextElementSibling).toHaveTextContent(
        / • All-gender$/
      )
      expect(screen.getByText('Vikram Igwe').nextElementSibling).not.toHaveTextContent('All-gender')
    })
  })
})
