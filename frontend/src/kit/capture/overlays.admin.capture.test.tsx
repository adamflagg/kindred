// Commit A for plan 08 (overlays), admin group: the holders popover, the config hover tips, the scale
// guide pull-tab and the lodging areas sheet, pinned on the unmigrated code. Mocks follow
// components/admin/lodging/LodgingAreasDrawer.test.tsx and components/admin/SectionCard.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { createRef } from 'react'
import { beforeEach, describe, it, vi } from 'vitest'

import { HoldersPopover } from '../../components/admin/users/HoldersPopover'
import { makeProps } from '../../components/admin/users/testFixtures'
import { LodgingAreasDrawer } from '../../components/admin/lodging/LodgingAreasDrawer'
import { ScaleGuideSidebar } from '../../components/admin/ScaleGuideSidebar'
import { SectionCard } from '../../components/admin/SectionCard'
import type { ConfigSection, ConfigWithMetadata } from '../../hooks/useSolverConfig'
import { CurrentYearContext, type CurrentYearContextType } from '../../hooks/useCurrentYear'
import type { IsoAutoDateString } from '../../types/pocketbase-types'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'
import { canonical, OVERLAY_DROP_ATTRIBUTES, sortStyles } from './overlaysCanonical'
import { CAPTURE_WAIT } from './wait'

const AREAS = [
  { id: 'a1', name: 'North', code: 'NORTH', map_x: 0.2, map_y: 0.3, sort_order: 1 },
  { id: 'a2', name: 'South', code: 'SOUTH', map_x: 0.6, map_y: 0.7, sort_order: 3 },
]
vi.mock('../../services/lodgingCrud', () => ({
  listLodgingAreas: vi.fn(() => Promise.resolve(AREAS)),
  createLodgingArea: vi.fn(),
  updateLodgingArea: vi.fn(),
  deleteLodgingArea: vi.fn(),
  reorderLodgingAreas: vi.fn(),
}))
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: vi.fn(),
    hasAnyPermission: vi.fn(),
    isAdmin: true,
    permissions: [],
  }),
}))
vi.mock('../../lib/pocketbase', () => ({
  pb: { files: { getURL: () => '/api/files/users/u1/olivia.png' } },
}))

const YEAR_CONTEXT: CurrentYearContextType = {
  currentYear: 2026,
  setCurrentYear: vi.fn(),
  availableYears: [2026],
  isTransitioning: false,
  isYearReady: true,
}

function item(overrides: Partial<ConfigWithMetadata> = {}): ConfigWithMetadata {
  return {
    id: 'rec123',
    category: 'constraint',
    subcategory: 'cabin_minimum_occupancy',
    config_key: 'penalty',
    value: 500,
    description: 'A test config',
    created: '2026-01-01T00:00:00Z' as unknown as IsoAutoDateString,
    updated: '2026-01-01T00:00:00Z' as unknown as IsoAutoDateString,
    metadata: {
      section: 'penalties',
      friendly_name: 'Cabin overflow',
      tooltip: 'Charged when a cabin goes over its cap.',
      default_value: 500,
      min_value: 0,
      max_value: 10000,
    },
    ...overrides,
  }
}

const SECTION: ConfigSection = {
  id: 'sec1',
  section_key: 'penalties',
  title: 'Penalties',
  description: undefined,
  display_order: 1,
  expanded_by_default: true,
  configs: [item()],
}

function bodyHtml(): string {
  sortStyles(document.body)
  return normalisedHtml(document.body)
}

beforeEach(() => {
  document.body.innerHTML = ''
})

describe('plan 08 capture: admin overlays', () => {
  it('popover/holders', () => {
    const props = makeProps()
    const anchor = document.createElement('button')
    document.body.appendChild(anchor)
    const clip = createRef<HTMLElement>()
    render(
      <HoldersPopover
        code="bunking.manage"
        anchor={anchor}
        clip={clip}
        data={props.data}
        canOpen={() => true}
        onOpen={vi.fn()}
        onClose={vi.fn()}
      />
    )
    expectFixture(
      'popover',
      'holders',
      normalisedHtml(canonical(screen.getByTestId('perm-holders')))
    )
  })

  it('popover/section-card-tip', () => {
    const view = render(
      <SectionCard
        section={SECTION}
        editedValues={{}}
        onValueChange={() => {}}
        defaultExpanded={true}
      />
    )
    const trigger = view.container.querySelector('svg.cursor-help')!.parentElement!
    fireEvent.mouseEnter(trigger)
    expectFixture('popover', 'section-card-tip', bodyHtml())
  })

  it('popover/section-card-scale', () => {
    const view = render(
      <SectionCard
        section={SECTION}
        editedValues={{}}
        onValueChange={() => {}}
        defaultExpanded={true}
      />
    )
    const trigger = view.container.querySelector('div.cursor-help.rounded-full')!
    fireEvent.mouseEnter(trigger)
    expectFixture('popover', 'section-card-scale', bodyHtml())
  })

  for (const [name, open] of [
    ['scale-guide-closed', false],
    ['scale-guide-open', true],
  ] as const) {
    it(`drawer/${name}`, () => {
      const { container } = render(<ScaleGuideSidebar />)
      if (open) fireEvent.click(screen.getByLabelText('Toggle scale guide'))
      expectFixture('drawer', name, normalisedHtml(canonical(container)))
    })
  }

  it('drawer/lodging-areas', async () => {
    function wrapper({ children }: { children: ReactNode }) {
      return (
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <CurrentYearContext.Provider value={YEAR_CONTEXT}>{children}</CurrentYearContext.Provider>
        </QueryClientProvider>
      )
    }
    render(<LodgingAreasDrawer open onClose={vi.fn()} />, { wrapper })
    await waitFor(() => {
      screen.getByDisplayValue('North')
    }, CAPTURE_WAIT)
    const frame = document.querySelector('[role="dialog"]')!.closest('.relative.z-50')!
    expectFixture(
      'drawer',
      'lodging-areas',
      normalisedHtml(canonical(frame), { dropAttributes: OVERLAY_DROP_ATTRIBUTES })
    )
  })
})
