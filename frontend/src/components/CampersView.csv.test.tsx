/** A session's Campers CSV carries the age on the row, and names an all-gender camper's session. */
import { fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { MemoryRouter } from 'react-router'
import { expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ csv: '' }))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2025 }))
vi.mock('../utils/csvExport', async (original) => ({
  ...(await original<object>()),
  downloadCsv: (csv: string) => {
    state.csv = csv
  },
}))

import CampersView from './CampersView'

it('writes the shown age and the all-gender session', () => {
  const main = { id: 's2', cm_id: 1000002, name: 'Session 2', start_date: '2025-06-20' }
  const ag = { ...main, id: 'ag2', cm_id: 1000005, name: 'All-Gender Session 2' }
  const camper = (person_cm_id: number, first_name: string, session: typeof main) => ({
    id: String(person_cm_id),
    person_cm_id,
    name: first_name,
    first_name,
    last_name: 'Birdsong',
    gender: 'F',
    age: 13.02,
    birthdate: '2013-10-01',
    grade: 5,
    session_cm_id: session.cm_id,
    expand: { session },
  })
  const props = {
    sessionId: '1000002',
    session: main,
    bunks: [],
    campers: [camper(1, 'Pilar', main), camper(2, 'Shiloh', ag)],
  } as unknown as ComponentProps<typeof CampersView>
  render(
    <MemoryRouter>
      <CampersView {...props} />
    </MemoryRouter>
  )
  fireEvent.click(screen.getByRole('button', { name: /csv/i }))
  expect(state.csv.trim().split('\n').slice(1)).toEqual([
    '1,Pilar,Birdsong,,Session 2,11.08,5',
    '2,Shiloh,Birdsong,,All-Gender Session 2,11.08,5',
  ])
})
