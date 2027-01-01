import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MissingSession } from '../hooks/useSessionForSeason'
import { SessionMissing } from './SessionMissing'

const setCurrentYear = vi.fn()
let availableYears = [2027, 2026, 2025]
vi.mock('../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({ currentYear: 2027, setCurrentYear, availableYears }),
}))

const FROM = { year: 2026, cm_id: 1005, name: 'Session 3a', session_type: 'embedded', parent_id: 0 }

function show(missing: MissingSession, path = '/summer/session/3a/bunks?year=2027') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <SessionMissing missing={missing} program="summer" />
    </MemoryRouter>
  )
}

beforeEach(() => {
  setCurrentYear.mockReset()
  availableYears = [2027, 2026, 2025]
})

describe('SessionMissing', () => {
  it('names the session with nothing this season, the way back and the season’s list', () => {
    show({ status: 'none', from: FROM })
    expect(screen.getByText('Session 3a has no 2027 session')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'All 2027 sessions' })).toHaveAttribute(
      'href',
      '/summer/sessions?year=2027'
    )
    fireEvent.click(screen.getByRole('button', { name: 'Back to 2026' }))
    expect(setCurrentYear).toHaveBeenCalledWith(2026)
  })

  it('offers no way back to a season the picker does not have', () => {
    availableYears = [2027, 2025]
    show({ status: 'none', from: FROM })
    expect(screen.queryByRole('button', { name: 'Back to 2026' })).not.toBeInTheDocument()
  })

  it('offers no way back to the season already on screen', () => {
    show({ status: 'none', from: { ...FROM, year: 2027 } })
    expect(screen.getByText('Session 3a has no 2027 session')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Back to/ })).not.toBeInTheDocument()
  })

  it('shows Try again when the lineage did not load', () => {
    const retry = vi.fn()
    show({ status: 'failed', error: new Error('down'), retry })
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(retry).toHaveBeenCalled()
    expect(screen.queryByText(/has no/)).not.toBeInTheDocument()
  })

  it('says loading, never "not found", while it does not know', () => {
    show({ status: 'loading' })
    expect(
      screen.getByText('Loading sessions...').closest('[data-kit-state="loading"]')
    ).not.toBeNull()
  })

  it('says "Session not found" for a name no season used', () => {
    show({ status: 'unknown' })
    expect(screen.getByText('Session not found').closest('[data-kit-state="empty"]')).not.toBeNull()
  })
})
