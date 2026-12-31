import { QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { sessionName } from '../utils/sessionName'
import { setSessionNames } from '../utils/sessionNameBook'
import { createTestQueryClient } from '../test/test-helpers'
import { SessionNamesGate } from './SessionNamesGate'

const { getFullList } = vi.hoisted(() => ({ getFullList: vi.fn() }))
vi.mock('../lib/pocketbase', () => ({ pb: { collection: () => ({ getFullList }) } }))

const Page = () => <p>{sessionName('Session 2', 'main', 'short', 2028)}</p>

const open = () =>
  render(
    <QueryClientProvider client={createTestQueryClient()}>
      <MemoryRouter>
        <Routes>
          <Route element={<SessionNamesGate />}>
            <Route path="/" element={<Page />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )

describe('SessionNamesGate', () => {
  beforeEach(() => {
    getFullList.mockReset()
    setSessionNames([])
  })

  it('draws no page before the names are read, then draws it with them', async () => {
    let answer: (rows: unknown[]) => void = () => undefined
    getFullList.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    open()
    expect(screen.queryByText(/session/i)).toBeNull()
    answer([
      {
        year: 2028,
        cm_id: 9200901,
        name: 'Session 2',
        session_type: 'main',
        parent_id: 0,
        short_name: 'Second Session',
        tiny_name: '',
      },
    ])
    expect(await screen.findByText('Second Session')).toBeInTheDocument()
  })

  it("draws the page with CampMinder's names when the read fails", async () => {
    getFullList.mockRejectedValue(new Error('down'))
    open()
    expect(await screen.findByText('Session 2')).toBeInTheDocument()
  })
})
