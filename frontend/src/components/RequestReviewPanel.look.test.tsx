/** The session's Requests are drawn as a list: grey heads, no line between columns, air (owner, 2027-01-01). */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { expect, it, vi } from 'vitest'

import { AIRY_LIST_SHAPE, litRows, tableShape } from '../test/tableShape'
import type { PersonsResponse } from '../types/pocketbase-types'
import RequestReviewPanel from './RequestReviewPanel'

const request = (id: string, requester_id: number, requestee_id: number) => ({
  id,
  requester_id,
  requestee_id,
  session_id: 1001,
  year: 2025,
  status: 'pending',
  request_type: 'bunk_with',
  confidence_score: 0.9,
})
vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: async () =>
        name === 'bunk_requests' ? [request('r1', 9100, 9101), request('r2', 9101, 9100)] : [],
      getList: async () => ({ items: [], totalItems: 0 }),
    }),
    authStore: { isValid: true, token: 't', model: { id: 'admin' } },
  },
}))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'test-user', email: 'test@example.com' }, isLoading: false }),
}))

const seedPersons = [
  { cm_id: 9100, first_name: 'Emma', last_name: 'Johnson', year: 2025 },
  { cm_id: 9101, first_name: 'Liam', last_name: 'Garcia', year: 2025 },
] as unknown as PersonsResponse[]

async function rows() {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <RequestReviewPanel sessionId={1001} year={2025} seedPersons={seedPersons} />
      </MemoryRouter>
    </QueryClientProvider>
  )
  await waitFor(() => {
    expect(document.querySelectorAll('[data-request-row-id]')).toHaveLength(2)
  })
  return [...document.querySelectorAll('[data-request-row-id]')]
}

it('has grey heads, no line between columns and air', async () => {
  const drawn = await rows()
  const grids = [...document.querySelectorAll('.request-table-grid')]
  const [head, ...body] = grids
  expect(body).toHaveLength(drawn.length)
  expect(
    tableShape(
      [...head!.children],
      body.flatMap((row) => [...row.children])
    )
  ).toEqual(AIRY_LIST_SHAPE)
})

it('lights no row, as a click on one opens nothing, and washes the ticked one green', async () => {
  const drawn = await rows()
  const grids = drawn.map((row) => row.querySelector('.request-table-grid')!)
  expect(litRows([...drawn, ...grids])).toEqual([])
  expect(grids[0]!.className).not.toContain('from-primary')
  fireEvent.click(screen.getAllByRole('checkbox').at(-2)!)
  await waitFor(() => {
    expect(grids[0]!.className).toContain('from-primary')
  })
})

// The padding is the cell's now, so the button stretches over it: a click above the word still sorts.
it('sorts from anywhere on a heading, not only its word', async () => {
  await rows()
  const heads = screen.getAllByRole('columnheader')
  expect(heads.map((h) => h.textContent)).toEqual(['Requester', 'Request', 'Confidence', 'Status'])
  for (const head of heads) {
    expect(head.className).toMatch(/(^| )relative( |$)/)
    expect(head.querySelector('button')!.className).toContain('after:absolute after:inset-0')
  }
})

// The longest reasons ("Enrollment changed — review") were cut at 140px, and nothing showed the rest.
it('gives Status 192px, and never squeezes a column to fit', () => {
  const css = readFileSync(resolve(__dirname, '../index.css'), 'utf-8')
  const rule = /\.request-table-grid \{[^}]*\}/.exec(css)![0]
  const columns = /grid-template-columns: ([^;]*);/.exec(rule)![1]!
  const fixed = [...columns.matchAll(/(\d+)px/g)].map((m) => Number(m[1])).slice(0, 7)
  expect(fixed[5]).toBe(192)
  expect(rule).toContain(`min-width: ${String(fixed.reduce((a, b) => a + b))}px;`)
})

// Under about 1245px the rows are wider than their box. The heads stand outside it, so they have to follow.
it('keeps each head over its column when the rows scroll sideways', async () => {
  const [row] = await rows()
  const box = row!.closest('.overflow-auto')!
  box.scrollLeft = 60
  fireEvent.scroll(box)
  const head = document.querySelector<HTMLElement>('.request-table-grid')!
  expect(head.style.transform).toBe('translateX(-60px)')
})

it('draws an opened request as wide as the row over it', async () => {
  const [row] = await rows()
  const css = readFileSync(resolve(__dirname, '../index.css'), 'utf-8')
  const width = /\.request-table-grid \{[^}]*min-width: (\d+px);/.exec(css)![1]!
  expect(row!.parentElement).toHaveClass(`min-w-[${width}]`)
})
