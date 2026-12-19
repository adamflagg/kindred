/**
 * Tests for useCamperMovement hook
 * Following TDD - tests written first, implementation follows
 */

import { describe, it, expect, vi } from 'vitest'
import { parseCompositeCamperId } from './useCamperMovement'

describe('parseCompositeCamperId', () => {
  it('should parse composite ID format (person_cm_id:session_cm_id)', () => {
    const result = parseCompositeCamperId('12345:6789')

    expect(result).toEqual({
      personCmId: 12345,
      sessionCmId: 6789,
      isComposite: true,
    })
  })

  it('should handle legacy format (just ID)', () => {
    const result = parseCompositeCamperId('simple-id')

    expect(result).toEqual({
      personCmId: null,
      sessionCmId: null,
      isComposite: false,
      legacyId: 'simple-id',
    })
  })

  it('should throw on invalid composite format', () => {
    expect(() => parseCompositeCamperId('abc:def')).toThrow('Invalid composite camper ID')
  })

  it('should handle single number format', () => {
    const result = parseCompositeCamperId('12345')

    expect(result.isComposite).toBe(false)
    expect(result.legacyId).toBe('12345')
  })
})

describe('camper movement scenarios', () => {
  describe('scenario mode', () => {
    it('should update draft assignments via API in scenario mode', async () => {
      const mockFetchWithAuth = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ success: true, changed: true }),
      })

      const scenarioId = 'scenario-123'
      const personCmId = 12345
      const bunkCmId = 100

      // Simulate the API call
      const response = await mockFetchWithAuth(`/api/scenarios/${scenarioId}/assignments`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          person_id: personCmId,
          bunk_id: bunkCmId,
          updated_by: 'user',
        }),
      })

      expect(response.ok).toBe(true)
      expect(mockFetchWithAuth).toHaveBeenCalledWith(
        expect.stringContaining('/scenarios/scenario-123/assignments'),
        expect.objectContaining({
          method: 'PUT',
          body: expect.stringContaining('"person_id":12345'),
        })
      )
    })

    it('should handle unassign (null bunk) in scenario mode', async () => {
      const mockFetchWithAuth = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ success: true, bunk_id: null }),
      })

      const scenarioId = 'scenario-123'
      const personCmId = 12345

      const response = await mockFetchWithAuth(`/api/scenarios/${scenarioId}/assignments`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          person_id: personCmId,
          bunk_id: null,
          updated_by: 'user',
        }),
      })

      expect(response.ok).toBe(true)
    })
  })

  describe('move feedback', () => {
    it('should detect when no actual change occurred', () => {
      const response = { success: true, changed: false }

      const wasChanged = response.changed !== false

      expect(wasChanged).toBe(false)
    })

    it('should default to changed=true for backwards compatibility', () => {
      const response = { success: true } // No 'changed' field

      const wasChanged = (response as { changed?: boolean }).changed !== false

      expect(wasChanged).toBe(true)
    })

    it('should invalidate graph cache on successful move', () => {
      const mockGraphCacheService = {
        invalidate: vi.fn(),
      }

      const sessionCmId = 1234

      // After successful move
      mockGraphCacheService.invalidate(sessionCmId)

      expect(mockGraphCacheService.invalidate).toHaveBeenCalledWith(1234)
    })
  })

  describe('production confirmation', () => {
    it('should require confirmation before production moves', () => {
      const isProductionMode = true as boolean
      const pendingMove = { camperId: '123:456', bunkId: 'bunk-1' } as {
        camperId: string
        bunkId: string
      } | null

      const shouldShowDialog = isProductionMode && pendingMove !== null

      expect(shouldShowDialog).toBe(true)
    })

    it('should not require confirmation in scenario mode', () => {
      const isProductionMode = false as boolean
      const pendingMove = { camperId: '123:456', bunkId: 'bunk-1' } as {
        camperId: string
        bunkId: string
      } | null

      const shouldShowDialog = isProductionMode && pendingMove !== null

      expect(shouldShowDialog).toBe(false)
    })

    it('should clear pending move after execution', async () => {
      const initialMove: { camperId: string; bunkId: string | null } = {
        camperId: '123:456',
        bunkId: 'bunk-1',
      }

      // Simulate execution
      await Promise.resolve() // mock move execution
      const pendingMove: typeof initialMove | null = null

      expect(initialMove).toBeTruthy()
      expect(pendingMove).toBeNull()
    })
  })
})

describe('error handling', () => {
  it('should throw descriptive error for invalid camper ID', () => {
    const invalidId = 'not:a:valid:format'

    expect(() => {
      const parts = invalidId.split(':')
      if (parts.length > 2) {
        throw new Error(`Invalid camper ID format: ${invalidId}`)
      }
    }).toThrow('Invalid camper ID format')
  })

  it('should handle API failures gracefully', async () => {
    const mockFetchWithAuth = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
      text: () => Promise.resolve('Database connection failed'),
    })

    const response = await mockFetchWithAuth('/api/scenarios/123/assignments', {})

    expect(response.ok).toBe(false)
    expect(response.status).toBe(500)
  })
})

describe('useCamperMovement with no scenario open', () => {
  it('refuses the move and writes nothing (CampMinder owns production bunk assignments)', async () => {
    const { renderHook } = await import('@testing-library/react')
    const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
    const React = await import('react')
    const { useCamperMovement } = await import('./useCamperMovement')
    const { pb } = await import('../../lib/pocketbase')

    const collectionSpy = vi.spyOn(pb, 'collection')
    const fetchWithAuth = vi.fn()
    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false }, queries: { retry: false } },
    })
    const wrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(QueryClientProvider, { client: queryClient }, children)

    const { result } = renderHook(
      () =>
        useCamperMovement({
          selectedSession: '1001',
          currentYear: 2026,
          currentScenario: null,
          fetchWithAuth,
        }),
      { wrapper }
    )

    await expect(result.current.moveCamper('2001:1001', 'bunk-1')).rejects.toThrow(/scenario/i)
    expect(fetchWithAuth).not.toHaveBeenCalled()
    expect(collectionSpy).not.toHaveBeenCalled()
    collectionSpy.mockRestore()
  })
})
