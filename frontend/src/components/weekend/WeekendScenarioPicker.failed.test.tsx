/** A scenario list that could not be read says so beside the picker: never a weekend that seems to have no plans. */
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'

const reloadScenarios = vi.fn()
let loadError: Error | null
vi.mock('../../hooks/useScenario', () => ({
  useScenario: () => ({
    currentScenario: null,
    scenarios: [],
    selectScenario: vi.fn(),
    isLoading: false,
    loadError,
    reloadScenarios,
  }),
}))
vi.mock('../NewScenarioModal', () => ({ default: () => null }))
vi.mock('../ScenarioManagementModal', () => ({ default: () => null }))

import { WeekendScenarioPicker } from './WeekendScenarioPicker'

const FAILED = /Couldn't load the scenarios/
beforeEach(() => {
  loadError = new Error('read timed out')
  reloadScenarios.mockReset()
})

it('says so, with Try again', () => {
  render(<WeekendScenarioPicker sessionCmId={5001} canManage scenario="" />)
  expect(screen.getByText(FAILED)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(reloadScenarios).toHaveBeenCalledTimes(1)
})

it('says nothing when there are simply none, or to someone who has no picker', () => {
  render(<WeekendScenarioPicker sessionCmId={5001} canManage={false} scenario="" />)
  loadError = null
  render(<WeekendScenarioPicker sessionCmId={5001} canManage scenario="" />)
  expect(screen.queryByText(FAILED)).not.toBeInTheDocument()
})
