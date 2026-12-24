/**
 * TDD Tests for useDrilldown hook.
 *
 * Tests verify the hook provides:
 * - filter state management
 * - setFilter callback to open modal
 * - clearFilter callback to close modal
 * - drilldownModal, the open list, or null while it is closed
 */
import { describe, it, expect, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { DrilldownFilter } from '../types/metrics'

vi.mock('./useDrilldownAttendees', () => ({
  useDrilldownAttendees: () => ({ data: [], isLoading: false, error: null }),
}))

// Test wrapper with query client
function createWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
}

describe('useDrilldown', () => {
  describe('hook export', () => {
    it('should export useDrilldown hook', async () => {
      const module = await import('./useDrilldown')
      expect(typeof module.useDrilldown).toBe('function')
    })
  })

  describe('return value', () => {
    it('should return filter, setFilter, clearFilter, and drilldownModal', async () => {
      const { useDrilldown } = await import('./useDrilldown')
      const { result } = renderHook(
        () =>
          useDrilldown({
            year: 2026,
            sessionTypes: ['main', 'embedded', 'ag'],
            statusFilter: ['enrolled'],
          }),
        { wrapper: createWrapper() }
      )

      expect(result.current).toHaveProperty('filter')
      expect(result.current).toHaveProperty('setFilter')
      expect(result.current).toHaveProperty('clearFilter')
      expect(result.current).toHaveProperty('drilldownModal')
    })

    it('filter should initially be null', async () => {
      const { useDrilldown } = await import('./useDrilldown')
      const { result } = renderHook(
        () =>
          useDrilldown({
            year: 2026,
            sessionTypes: ['main', 'embedded', 'ag'],
            statusFilter: ['enrolled'],
          }),
        { wrapper: createWrapper() }
      )

      expect(result.current.filter).toBeNull()
    })

    it('setFilter should be a function', async () => {
      const { useDrilldown } = await import('./useDrilldown')
      const { result } = renderHook(
        () =>
          useDrilldown({
            year: 2026,
            sessionTypes: ['main', 'embedded', 'ag'],
            statusFilter: ['enrolled'],
          }),
        { wrapper: createWrapper() }
      )

      expect(typeof result.current.setFilter).toBe('function')
    })

    it('clearFilter should be a function', async () => {
      const { useDrilldown } = await import('./useDrilldown')
      const { result } = renderHook(
        () =>
          useDrilldown({
            year: 2026,
            sessionTypes: ['main', 'embedded', 'ag'],
            statusFilter: ['enrolled'],
          }),
        { wrapper: createWrapper() }
      )

      expect(typeof result.current.clearFilter).toBe('function')
    })
  })

  describe('state management', () => {
    it('setFilter should update filter state', async () => {
      const { useDrilldown } = await import('./useDrilldown')
      const { result } = renderHook(
        () =>
          useDrilldown({
            year: 2026,
            sessionTypes: ['main', 'embedded', 'ag'],
            statusFilter: ['enrolled'],
          }),
        { wrapper: createWrapper() }
      )

      const testFilter: DrilldownFilter = {
        type: 'gender',
        value: 'F',
        label: 'Female',
      }

      act(() => {
        result.current.setFilter(testFilter)
      })

      expect(result.current.filter).toEqual(testFilter)
    })

    it('clearFilter should reset filter to null', async () => {
      const { useDrilldown } = await import('./useDrilldown')
      const { result } = renderHook(
        () =>
          useDrilldown({
            year: 2026,
            sessionTypes: ['main', 'embedded', 'ag'],
            statusFilter: ['enrolled'],
          }),
        { wrapper: createWrapper() }
      )

      const testFilter: DrilldownFilter = {
        type: 'gender',
        value: 'F',
        label: 'Female',
      }

      act(() => {
        result.current.setFilter(testFilter)
      })

      expect(result.current.filter).not.toBeNull()

      act(() => {
        result.current.clearFilter()
      })

      expect(result.current.filter).toBeNull()
    })
  })

  describe('drilldownModal', () => {
    it('is null until a list opens', async () => {
      const { useDrilldown } = await import('./useDrilldown')
      const { result } = renderHook(
        () => useDrilldown({ year: 2026, sessionTypes: ['main'], statusFilter: ['enrolled'] }),
        { wrapper: createWrapper() }
      )
      expect(result.current.drilldownModal).toBeNull()

      act(() => {
        result.current.setFilter({ type: 'gender', value: 'F', label: 'Female' })
      })
      expect(result.current.drilldownModal).not.toBeNull()
    })

    it('holds still while the page draws again, and starts over once closed', async () => {
      const { useDrilldown } = await import('./useDrilldown')
      // As every page does: new arrays each time it draws
      function Page({ parts }: { parts?: string }) {
        const { setFilter, drilldownModal } = useDrilldown({
          year: 2026,
          sessionTypes: [...['main', 'embedded', 'ag']],
          statusFilter: ['enrolled'],
          countedTogether: parts,
        })
        return (
          <MemoryRouter>
            <button onClick={() => setFilter({ type: 'gender', value: 'F', label: 'Female' })}>
              Open
            </button>
            {drilldownModal}
          </MemoryRouter>
        )
      }
      const search = () => screen.getByPlaceholderText<HTMLInputElement>(/search/i)
      const { rerender } = render(<Page />)
      fireEvent.click(screen.getByRole('button', { name: 'Open' }))
      const box = search()
      fireEvent.change(box, { target: { value: 'pilar' } })

      rerender(<Page parts="Session 3 North and Session 3 South" />)
      expect(search()).toBe(box)
      expect(box.value).toBe('pilar')

      fireEvent.keyDown(document, { key: 'Escape' })
      expect(screen.queryByPlaceholderText(/search/i)).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Open' }))
      expect(search().value).toBe('')
    })
  })

  describe('hook parameters', () => {
    it('should accept year parameter', async () => {
      const { useDrilldown } = await import('./useDrilldown')
      const { result } = renderHook(
        () =>
          useDrilldown({
            year: 2025,
            sessionTypes: ['main'],
            statusFilter: ['enrolled'],
          }),
        { wrapper: createWrapper() }
      )

      expect(result.current.filter).toBeNull()
    })

    it('should accept sessionCmId parameter', async () => {
      const { useDrilldown } = await import('./useDrilldown')
      const { result } = renderHook(
        () =>
          useDrilldown({
            year: 2026,
            sessionCmId: 12345,
            sessionTypes: ['main'],
            statusFilter: ['enrolled'],
          }),
        { wrapper: createWrapper() }
      )

      expect(result.current.filter).toBeNull()
    })

    it('should accept sessionTypes parameter', async () => {
      const { useDrilldown } = await import('./useDrilldown')
      const { result } = renderHook(
        () =>
          useDrilldown({
            year: 2026,
            sessionTypes: ['main', 'embedded'],
            statusFilter: ['enrolled'],
          }),
        { wrapper: createWrapper() }
      )

      expect(result.current.filter).toBeNull()
    })

    it('should accept statusFilter parameter', async () => {
      const { useDrilldown } = await import('./useDrilldown')
      const { result } = renderHook(
        () =>
          useDrilldown({
            year: 2026,
            sessionTypes: ['main'],
            statusFilter: ['enrolled', 'waitlisted'],
          }),
        { wrapper: createWrapper() }
      )

      expect(result.current.filter).toBeNull()
    })
  })
})
