import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import SessionTabs, { createTabs } from './SessionTabs'

vi.mock('./SessionLastUploadChip', () => ({
  default: () => <div data-testid="last-upload-chip" />,
}))

describe('SessionTabs', () => {
  describe('createTabs', () => {
    it('creates tabs with correct icons and labels', () => {
      const tabs = createTabs({ camperCount: 50, requestCount: 25 })

      expect(tabs).toHaveLength(4)
      expect(tabs[0]).toMatchObject({ id: 'bunks', label: 'Bunks' })
      expect(tabs[1]).toMatchObject({ id: 'campers', label: 'Campers (50)' })
      expect(tabs[2]).toMatchObject({ id: 'requests', label: 'Requests (25)' })
      expect(tabs[3]).toMatchObject({ id: 'friends', label: 'Graph' })
    })

    it('creates tabs with zero counts', () => {
      const tabs = createTabs({ camperCount: 0, requestCount: 0 })

      expect(tabs.find((t) => t.id === 'campers')?.label).toBe('Campers (0)')
      expect(tabs.find((t) => t.id === 'requests')?.label).toBe('Requests (0)')
    })

    it('leaves the number off a tab whose count could not be read', () => {
      const tabs = createTabs({ camperCount: undefined, requestCount: undefined })

      expect(tabs.find((t) => t.id === 'campers')?.label).toBe('Campers')
      expect(tabs.find((t) => t.id === 'requests')?.label).toBe('Requests')
    })

    it('creates tabs with large counts', () => {
      const tabs = createTabs({ camperCount: 1234, requestCount: 567 })

      expect(tabs.find((t) => t.id === 'campers')?.label).toBe('Campers (1234)')
      expect(tabs.find((t) => t.id === 'requests')?.label).toBe('Requests (567)')
    })
  })

  describe('SessionTabs component', () => {
    const defaultProps = {
      sessionId: 'session-1',
      activeTab: 'bunks' as const,
      camperCount: 50,
      requestCount: 25,
    }

    it('puts the figures of the board on the tab row, after the tabs and before the upload note', () => {
      const { container } = render(
        <MemoryRouter>
          <SessionTabs {...defaultProps} sessionName="Session 2" figures={<p>the figures</p>} />
        </MemoryRouter>
      )

      const row = container.querySelector('nav')?.firstElementChild
      expect([...(row?.children ?? [])].map((el) => el.textContent)).toEqual([
        'Bunks',
        'Campers (50)',
        'Requests (25)',
        'Graph',
        'the figures',
        '',
      ])
      expect(row).toHaveClass('max-xl:[&>:is(a,[role=tab])>svg]:hidden')
    })

    it('renders all four tabs', () => {
      render(
        <MemoryRouter>
          <SessionTabs {...defaultProps} />
        </MemoryRouter>
      )

      expect(screen.getByRole('link', { name: /bunks/i })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: /campers/i })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: /requests/i })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: /graph/i })).toBeInTheDocument()
    })

    it('applies active styling to current tab', () => {
      render(
        <MemoryRouter>
          <SessionTabs {...defaultProps} activeTab="campers" />
        </MemoryRouter>
      )

      const campersTab = screen.getByRole('link', { name: /campers/i })
      expect(campersTab).toHaveClass('bg-primary')
    })

    it('keeps the linked season on every tab, and no other page state', () => {
      render(
        <MemoryRouter initialEntries={['/summer/session/toc/bunks?year=2026&units=ridge']}>
          <SessionTabs {...defaultProps} sessionId="toc" />
        </MemoryRouter>
      )

      expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(
        ['bunks', 'campers', 'requests', 'friends'].map(
          (tab) => `/summer/session/toc/${tab}?year=2026`
        )
      )
    })

    it('links to correct URLs', () => {
      render(
        <MemoryRouter>
          <SessionTabs {...defaultProps} sessionId="toc" />
        </MemoryRouter>
      )

      expect(screen.getByRole('link', { name: /bunks/i })).toHaveAttribute(
        'href',
        '/summer/session/toc/bunks'
      )
      expect(screen.getByRole('link', { name: /campers/i })).toHaveAttribute(
        'href',
        '/summer/session/toc/campers'
      )
    })

    it('displays counts in tab labels', () => {
      render(
        <MemoryRouter>
          <SessionTabs {...defaultProps} camperCount={123} requestCount={45} />
        </MemoryRouter>
      )

      expect(screen.getByText(/Campers \(123\)/)).toBeInTheDocument()
      expect(screen.getByText(/Requests \(45\)/)).toBeInTheDocument()
    })

    it('renders with all valid tab types', () => {
      const tabTypes = ['bunks', 'campers', 'requests', 'friends'] as const

      tabTypes.forEach((tabType) => {
        const { unmount } = render(
          <MemoryRouter>
            <SessionTabs {...defaultProps} activeTab={tabType} />
          </MemoryRouter>
        )

        // Just verify it renders without error
        expect(screen.getByRole('navigation')).toBeInTheDocument()
        unmount()
      })
    })

    it('renders the last-upload chip when session props are provided', () => {
      render(
        <MemoryRouter>
          <SessionTabs
            sessionId="2"
            activeTab="bunks"
            camperCount={69}
            requestCount={45}
            sessionCmId={1000001}
            agSessionCmIds={[]}
            sessionName="Session 2"
          />
        </MemoryRouter>
      )
      expect(screen.getByTestId('last-upload-chip')).toBeInTheDocument()
    })

    describe('canManage permission gating', () => {
      it('hides the Requests tab when canManage is false', () => {
        render(
          <MemoryRouter>
            <SessionTabs {...defaultProps} canManage={false} />
          </MemoryRouter>
        )

        expect(screen.queryByRole('link', { name: /requests/i })).not.toBeInTheDocument()
      })

      it('still shows the other three tabs when canManage is false', () => {
        render(
          <MemoryRouter>
            <SessionTabs {...defaultProps} canManage={false} />
          </MemoryRouter>
        )

        expect(screen.getByRole('link', { name: /bunks/i })).toBeInTheDocument()
        expect(screen.getByRole('link', { name: /campers/i })).toBeInTheDocument()
        expect(screen.getByRole('link', { name: /graph/i })).toBeInTheDocument()
      })

      it('shows all four tabs when canManage is true', () => {
        render(
          <MemoryRouter>
            <SessionTabs {...defaultProps} canManage={true} />
          </MemoryRouter>
        )

        expect(screen.getByRole('link', { name: /requests/i })).toBeInTheDocument()
      })

      it('shows all four tabs when canManage is omitted (default)', () => {
        render(
          <MemoryRouter>
            <SessionTabs {...defaultProps} />
          </MemoryRouter>
        )

        expect(screen.getByRole('link', { name: /requests/i })).toBeInTheDocument()
      })
    })
  })
})
