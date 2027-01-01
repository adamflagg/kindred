import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'
import { vi } from 'vitest'

import { SeasonSetupCard } from '../components/admin/season/SeasonSetupCard'
import { CurrentYearContext, type CurrentYearContextType } from '../hooks/useCurrentYear'

/**
 * The card for a year, over the mocks `seasonSetupBackend` holds. `showYear` switches the season in place;
 * `configuredYear` is the dashboard's own season, before which a season is past.
 */
export function renderSeasonSetup(year = 2026, configuredYear = 2026) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const context: Omit<CurrentYearContextType, 'currentYear'> = {
    setCurrentYear: vi.fn(),
    availableYears: [2027, 2026, 2025],
    isTransitioning: false,
    isYearReady: true,
    configuredYear,
  }
  const tree = (currentYear: number) => (
    <QueryClientProvider client={client}>
      <CurrentYearContext value={{ ...context, currentYear }}>
        <SeasonSetupCard />
      </CurrentYearContext>
    </QueryClientProvider>
  )
  const { rerender } = render(tree(year))
  return {
    client,
    showYear: (next: number) => {
      rerender(tree(next))
    },
  }
}

export const box = (name: string | RegExp) =>
  screen.getByRole<HTMLInputElement>('textbox', { name: exact(name) })
export const findBox = (name: string | RegExp) =>
  screen.findByRole<HTMLInputElement>('textbox', { name: exact(name) })
const exact = (name: string | RegExp) => (typeof name === 'string' ? new RegExp(`^${name}$`) : name)

export async function retype(user: UserEvent, name: string, value: string) {
  await user.clear(box(name))
  await user.type(box(name), value)
}

export const gradePicker = (name: string) =>
  screen.getByRole('button', { name: new RegExp(`^${name}: `) })
/** Pick a grade in "Session 2 Min Grade". */
export async function pickGrade(user: UserEvent, name: string, option: string) {
  await user.click(gradePicker(name))
  await user.click(screen.getByRole('option', { name: option }))
}

export const saveButton = () => screen.getByRole('button', { name: 'Save' })
export const noSaveButton = () => screen.queryByRole('button', { name: 'Save' }) === null
