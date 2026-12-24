import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'

import type { Bunk, Camper } from '../types/app-types'
import SessionStatsCompact from './SessionStatsCompact'

// Owner, 2026-12-23 (#2942): cabins say who is placed, never how full the session's plan is.
it('says how many campers are assigned and unassigned, and nothing about beds', () => {
  const bunks = [{ id: 'b1', gender: 'F' }] as unknown as Bunk[]
  const campers = [
    { id: 'c1', gender: 'F', session_cm_id: 1, assigned_bunk: 'b1' },
    { id: 'c2', gender: 'F', session_cm_id: 1 },
  ] as unknown as Camper[]

  const { container } = render(<SessionStatsCompact bunks={bunks} campers={campers} />)

  expect(screen.getByText('(1 assigned)')).toBeInTheDocument()
  expect(screen.getByText('unassigned')).toBeInTheDocument()
  expect(container.textContent).not.toMatch(/beds|%/)
})
