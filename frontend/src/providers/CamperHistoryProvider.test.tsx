import { describe, it, expect, vi } from 'vitest'
import { render, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { use } from 'react'
import { CamperHistoryProvider } from './CamperHistoryProvider'
import { CamperHistoryContext } from '../contexts/CamperHistoryContext'

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))

const reads = vi.hoisted(() => [] as Array<{ collection: string; filter: string }>)
vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: async (options: { filter?: string } = {}) => {
        reads.push({ collection: name, filter: options.filter ?? '' })
        if (name === 'persons') return [{ id: 'pemma0000000001', cm_id: 1000001 }]
        return [
          {
            id: 'a1',
            person: 'pemma0000000001',
            year: 2025,
            expand: {
              session: {
                name: 'Session 2',
                session_type: 'main',
                start_date: '2025-06-15',
                end_date: '2025-07-05',
              },
              bunk: { name: 'G-4' },
            },
          },
        ]
      },
    }),
  },
}))

function Probe({ onRead }: { onRead: (bunk: string | undefined) => void }) {
  const ctx = use(CamperHistoryContext)
  onRead(ctx?.getLastYearHistory(1000001)?.bunkName)
  return null
}

describe('CamperHistoryProvider', () => {
  it("reads last year's bunks by id, never every prior year (kindred#3198)", async () => {
    const seen: Array<string | undefined> = []
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })

    render(
      <QueryClientProvider client={qc}>
        <CamperHistoryProvider sessionCmId={1000010} camperPersonIds={[1000001, 1000002]}>
          <Probe onRead={(bunk) => seen.push(bunk)} />
        </CamperHistoryProvider>
      </QueryClientProvider>
    )

    await waitFor(() => expect(seen.at(-1)).toBe('G-4'))
    expect(reads.map((r) => r.collection)).toEqual(['persons', 'bunk_assignments'])
    for (const { filter } of reads) {
      expect(filter).toContain('year = 2025')
      expect(filter).not.toContain('year <')
      expect(filter).not.toContain('person.cm_id')
    }
  })
})
