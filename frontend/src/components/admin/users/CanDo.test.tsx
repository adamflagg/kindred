/** The links from Users to the screens a permission opens keep the season the address names. */
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { expect, it } from 'vitest'

import { ScreenLink } from './CanDo'

it.each([
  ['/users?year=2025', '/campers', '/campers?year=2025'],
  ['/users?year=2025&tab=permissions', '/users?tab=roles', '/users?tab=roles&year=2025'],
  ['/users', '/campers', '/campers'],
])('from %s to %s', (at, path, href) => {
  render(
    <MemoryRouter initialEntries={[at]}>
      <ScreenLink screen={{ name: 'Campers', path }} />
    </MemoryRouter>
  )
  expect(screen.getByRole('link', { name: 'Campers' })).toHaveAttribute('href', href)
})
