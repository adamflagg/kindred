import { describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'

const registryRead = vi.fn()
const overridesRead = vi.fn()
vi.mock('./usePermissionRegistry', () => ({
  usePermissionRegistry: (o: unknown) => registryRead(o) as unknown,
}))
vi.mock('./usePermissionDescriptions', () => ({
  usePermissionDescriptions: (o: unknown) => overridesRead(o) as unknown,
}))

const { usePermissionNames } = await import('./usePermissionNames')

const REGISTRY = {
  permissions: [
    {
      codename: 'financial_aid.view',
      short: 'Family detail',
      label: 'Camperships: family detail',
      area: 'Camperships',
      description: '',
      screens: [],
    },
  ],
  areas: ['Camperships'],
  admin_only: [],
  total: 1,
}
const refetch = vi.fn()
const read = (over: object) => ({
  data: undefined,
  isLoading: false,
  error: null,
  errorUpdateCount: 0,
  refetch,
  ...over,
})

describe('usePermissionNames', () => {
  it('is the registry with the names admins gave', () => {
    registryRead.mockReturnValue(read({ data: REGISTRY }))
    overridesRead.mockReturnValue(
      read({ data: [{ codename: 'financial_aid.view', name: 'Aid details' }] })
    )
    const { result } = renderHook(() => usePermissionNames())
    expect(result.current.data?.permissions[0]).toMatchObject({
      short: 'Aid details',
      label: 'Camperships: aid details',
      default_short: 'Family detail',
    })
  })

  it('waits for the admins’ names rather than show a name that is about to change', () => {
    registryRead.mockReturnValue(read({ data: REGISTRY }))
    overridesRead.mockReturnValue(read({ isLoading: true }))
    const { result } = renderHook(() => usePermissionNames())
    expect(result.current).toMatchObject({ data: undefined, isLoading: true })
  })

  it('shows the default names when the admins’ could not be read', () => {
    registryRead.mockReturnValue(read({ data: REGISTRY }))
    overridesRead.mockReturnValue(read({ error: new Error('down') }))
    const { result } = renderHook(() => usePermissionNames())
    expect(result.current).toMatchObject({ isLoading: false, error: null })
    expect(result.current.data?.permissions[0]?.short).toBe('Family detail')
  })

  it('passes a failed registry through, and reads nothing while it is off', () => {
    const error = new Error('no registry')
    registryRead.mockReturnValue(read({ error }))
    overridesRead.mockReturnValue(read({ data: [] }))
    const { result } = renderHook(() => usePermissionNames({ enabled: false }))
    expect(result.current).toMatchObject({ data: undefined, isLoading: false, error, refetch })
    expect(registryRead).toHaveBeenLastCalledWith({ enabled: false })
    expect(overridesRead).toHaveBeenLastCalledWith({ enabled: false })
  })
})
