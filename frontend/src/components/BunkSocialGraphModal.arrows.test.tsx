/** The arrows that step a cabin's graph window to the cabin before or after it. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'

import { KIT_GLYPH_BTN } from '../kit/tokens'
import BunkSocialGraphModal from './BunkSocialGraphModal'

const BUNKS = [
  { cm_id: 1001, name: 'G-3' },
  { cm_id: 1002, name: 'G-4' },
  { cm_id: 1003, name: 'G-5' },
]

vi.mock('cytoscape', () => ({ default: Object.assign(() => ({}), { use: () => {} }) }))
vi.mock('cytoscape-fcose', () => ({ default: {} }))
vi.mock('../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: () =>
      Promise.resolve(new Response(JSON.stringify({ nodes: [], edges: [], metrics: {} }))),
  }),
}))
vi.mock('../hooks/useScenario', () => ({ useScenario: () => ({ currentScenario: null }) }))
vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getList: () => Promise.resolve({ items: [{ cm_id: 1000001 }] }),
      getFullList: () =>
        Promise.resolve(name === 'bunks' ? BUNKS : BUNKS.map((bunk) => ({ expand: { bunk } }))),
    }),
  },
}))

it("draws both arrows as the kit's icon button, like Download and Close beside them", async () => {
  const onBunkChange = vi.fn()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <BunkSocialGraphModal
        bunkCmId={1002}
        bunkName="G-4"
        sessionCmId={1000001}
        year={2026}
        isOpen
        onClose={() => {}}
        onBunkChange={onBunkChange}
      />
    </QueryClientProvider>
  )

  const previous = await screen.findByTitle('Previous bunk')
  const next = screen.getByTitle('Next bunk')
  expect(previous.className).toBe(KIT_GLYPH_BTN)
  expect(next.className).toBe(KIT_GLYPH_BTN)
  expect(screen.getByTitle('Close').className).toBe(KIT_GLYPH_BTN)

  fireEvent.click(next)
  expect(onBunkChange).toHaveBeenLastCalledWith(1003, 'G-5')
})
