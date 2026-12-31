import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createTestQueryClient } from '../test/test-helpers'
import { ShortNamesLine } from './ShortNamesLine'
import { summerNamed, WEEKEND_NAMED } from './shortNamesTypes'

const access = vi.hoisted(() => ({ permissions: ['registration.manage'], configured: 2028 }))
const { fetchWithAuth } = vi.hoisted(() => ({ fetchWithAuth: vi.fn() }))
vi.mock('../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth, isAuthenticated: true }),
}))
vi.mock('../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: (p: string) => access.permissions.includes(p) }),
}))
vi.mock('../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({ configuredYear: access.configured }),
}))

const named = (cm_id: number, session_type: string, short_name = '') => ({
  cm_id,
  name: `Session ${String(cm_id)}`,
  session_type,
  short_name,
  tiny_name: '',
  named_as: '',
})

const open = (year = 2028, types = WEEKEND_NAMED) =>
  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <MemoryRouter initialEntries={['/weekend/sessions?year=2028']}>
        <ShortNamesLine year={year} types={types} />
      </MemoryRouter>
    </QueryClientProvider>
  )

describe('ShortNamesLine', () => {
  beforeEach(() => {
    access.permissions = ['registration.manage']
    access.configured = 2028
    const names = [
      named(1, 'family'),
      named(2, 'adult', 'Women'),
      named(3, 'ag'),
      named(4, 'main'),
      named(5, 'other'),
    ]
    fetchWithAuth.mockReset().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ year: 2028, names }),
    })
  })

  it('counts the sessions of this page that have no short name, and leads to their boxes', async () => {
    open()
    expect(
      await screen.findByText("1 session has no short name yet, so CampMinder's name shows.")
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Type it' })).toHaveAttribute(
      'href',
      '/manage/registration?year=2028'
    )
  })

  it('says it for several', async () => {
    open(2028, summerNamed(['main', 'embedded', 'ag']))
    expect(
      await screen.findByText("2 sessions have no short name yet, so CampMinder's names show.")
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Type them' })).toBeInTheDocument()
  })

  it('is not there when every session of the page has a name', async () => {
    fetchWithAuth.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ year: 2028, names: [named(2, 'adult', 'Women')] }),
    })
    const { container } = open()
    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })

  it.each([
    ['a season before this one', 2027, ['registration.manage']],
    ['somebody who may not type names', 2028, ['metrics.geo']],
  ])('is not there, and asks for nothing, for %s', async (_who, year, permissions) => {
    access.permissions = permissions
    const { container } = open(year)
    await new Promise((r) => setTimeout(r, 20))
    expect(fetchWithAuth).not.toHaveBeenCalled()
    expect(container).toBeEmptyDOMElement()
  })

  it('is there for a season after this one', async () => {
    access.configured = 2027
    open()
    expect(await screen.findByRole('link', { name: 'Type it' })).toBeInTheDocument()
  })
})
