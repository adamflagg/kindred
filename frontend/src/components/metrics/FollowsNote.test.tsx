import { render } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { FollowsNote } from './FollowsNote'

const asked = vi.hoisted(() => vi.fn())
vi.mock('../../hooks/useNotCompared', () => ({ useNotCompared: asked }))

it('says where the campers of a cancelled session could go, and asks for the view on screen', () => {
  asked.mockReturnValue({
    data: { prior: [{ cm_id: 1, name: 'Taste of Camp', session_type: 'embedded' }] },
  })
  const view = { sessionTypes: 'main,embedded' }
  const { container } = render(<FollowsNote year={2024} priorYear={2023} view={view} />)
  expect(asked).toHaveBeenCalledWith(2024, 2023, view)
  expect(container).toHaveTextContent(
    'Taste of Camp was cancelled in 2024. Its 2023 campers could return to another session.'
  )
})

it('draws nothing while nothing was cancelled, nor over the last view', () => {
  asked.mockReturnValue({ data: {} })
  expect(render(<FollowsNote year={2024} priorYear={2023} />).container).toBeEmptyDOMElement()
  asked.mockReturnValue({ data: { cancelled_seasons: [2020] }, isPlaceholderData: true })
  expect(render(<FollowsNote year={2024} priorYear={2023} />).container).toBeEmptyDOMElement()
})
