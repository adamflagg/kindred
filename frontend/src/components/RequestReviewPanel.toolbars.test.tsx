/** Session Requests: the one row above the list, and the box after ticking rows (owner, 2026-12-31). */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import RequestReviewPanel from './RequestReviewPanel'
import type { PersonsResponse } from '../types/pocketbase-types'
import { expectOneRow } from '../test/listRow'

const requests = [
  {
    id: 'req-1',
    requester_id: 9100,
    requestee_id: 9101,
    session_id: 1001,
    year: 2025,
    status: 'pending',
    request_type: 'bunk_with',
    confidence_score: 0.9,
  },
  {
    id: 'req-2',
    requester_id: 9101,
    requestee_id: 9100,
    session_id: 1001,
    year: 2025,
    status: 'resolved',
    request_type: 'bunk_with',
    confidence_score: 0.6,
  },
]

vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: vi.fn((name: string) => ({
      getFullList: vi.fn().mockResolvedValue(name === 'bunk_requests' ? requests : []),
      getList: vi.fn().mockResolvedValue({ items: [], totalItems: 0 }),
      update: vi.fn().mockResolvedValue({}),
    })),
    authStore: { isValid: true, token: 'mock-token', model: { id: 'admin' } },
  },
}))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'test-user', email: 'test@example.com' }, isLoading: false }),
}))

const seedPersons = [
  { cm_id: 9100, first_name: 'Emma', last_name: 'Johnson', year: 2025 },
  { cm_id: 9101, first_name: 'Liam', last_name: 'Garcia', year: 2025 },
] as unknown as PersonsResponse[]

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-06-15T12:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

async function renderPanel(): Promise<void> {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <RequestReviewPanel sessionId={1001} year={2025} seedPersons={seedPersons} />
      </MemoryRouter>
    </QueryClientProvider>
  )
  await waitFor(
    () => {
      if (document.querySelectorAll('[data-request-row-id]').length !== 2) throw new Error('rows')
    },
    { timeout: 5000 }
  )
}

describe('the row above the list', () => {
  it('is one row: the name, the filters, how many, the small search, then Create', async () => {
    await renderPanel()
    const search = screen.getByPlaceholderText('Search...')
    expectOneRow(
      screen.getByRole('heading', { name: 'Requests' }),
      screen.getByText('Status:'),
      screen.getByText('Type:'),
      screen.getByText('2 total'),
      search,
      screen.getByRole('button', { name: 'Create' })
    )
    expect(search).toHaveClass('h-[26px]')
  })
})

describe('the row with Undo on it', () => {
  const searchBox = () => screen.getByPlaceholderText('Search...').parentElement!

  async function approveOne(): Promise<HTMLElement> {
    fireEvent.click(document.querySelector('[data-request-row-id] input[type="checkbox"]')!)
    fireEvent.click(within(screen.getByRole('toolbar')).getByRole('button', { name: 'Approve' }))
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Approve' })
    )
    return screen.findByRole('button', { name: 'Undo (1)' })
  }

  it('gives Undo the room from the search, so a laptop still shows one line', async () => {
    await renderPanel()
    expect(searchBox().style.width).toBe('170px')
    await approveOne()
    expect(searchBox().style.width).toBe('120px')
  })

  // Every filter that is on adds a tick, 16px: with Undo beside three of them the row went over onto a second line and
  // pushed the whole list down, so the next click landed on another request. The search gives the room instead.
  it('lets the search give way to the ticks of the filters, and does not start a second line for it', async () => {
    await renderPanel()
    const group = searchBox().parentElement!
    const gives = () => {
      expect(searchBox().style.minWidth).toBe('40px')
      expect(searchBox()).not.toHaveClass('flex-none')
      expect(group.style.minWidth).toBe('min(300px, 100%)')
      expect(group).not.toHaveClass('flex-wrap')
    }
    gives()
    await approveOne()
    gives()
  })

  // The group stands at the row's right end, so whatever comes last in it keeps its place on screen. Undo after
  // Create pushed Create aside, and a click meant for it took the decision back.
  it('puts Undo before the count, so Create and the end of the search stay where they were', async () => {
    await renderPanel()
    const create = screen.getByRole('button', { name: 'Create' })
    const group = create.parentElement!
    const count = screen.getByText('2 total')
    expect([...group.children]).toEqual([count, searchBox(), create])
    const undo = await approveOne()
    expect([...group.children]).toEqual([undo, count, searchBox(), create])
  })
})

describe('the box after ticking rows', () => {
  const tick = (i: number) => {
    const row = document.querySelectorAll<HTMLElement>('[data-request-row-id]')[i]
    fireEvent.click(row!.querySelector<HTMLInputElement>('input[type="checkbox"]')!)
  }

  it('is there only while a row is ticked', async () => {
    await renderPanel()
    expect(screen.queryByRole('toolbar')).toBeNull()
    tick(0)
    expect(
      screen.getByRole('toolbar', { name: 'Bulk actions for 1 selected requests' })
    ).toHaveClass('bottom-4', 'w-max')
    tick(0)
    expect(screen.queryByRole('toolbar')).toBeNull()
  })

  it('leaves room under the last row, so the list scrolls clear of it', async () => {
    await renderPanel()
    const page = () => document.querySelector('[data-request-row-id]')!.closest('.pb-20')
    expect(page()).toBeNull()
    tick(0)
    expect(page()).not.toBeNull()
  })
})
