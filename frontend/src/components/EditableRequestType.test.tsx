/** The kind picker saves on a click, so what the nightly sync will do is said in the open list. */
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'

import EditableRequestType from './EditableRequestType'

const words =
  'The nightly sync will decline this: Shiloh is in an all-gender cabin and Vikram is not.'
const asked = vi.hoisted(() => vi.fn())
vi.mock('../hooks/useNightlyDeclines', () => ({
  useNightlyDeclines: (pair: { enabled: boolean }) => {
    asked(pair)
    return (id: number) => (pair.enabled && id === 3 ? words : undefined)
  },
}))
const pair = (requesteeId: number) => ({
  requesterId: 2,
  requesteeId,
  sessionId: 1000001,
  year: 2026,
})
const open = (value: string, requesteeId = 3) => {
  const onChange = vi.fn()
  render(<EditableRequestType value={value} onChange={onChange} pair={pair(requesteeId)} />)
  fireEvent.click(screen.getByRole('button'))
  return onChange
}

beforeEach(() => asked.mockReset())

it('says under Bunk With that the nightly sync will decline it, and still lets it be picked', () => {
  const onChange = open('not_bunk_with')
  const option = screen.getByRole('button', { name: 'Bunk With' })
  expect(option.nextElementSibling).toHaveTextContent(words)
  fireEvent.click(option)
  expect(onChange).toHaveBeenCalledWith('bunk_with')
})

it('says nothing for two campers the sync keeps', () => {
  open('not_bunk_with', 4)
  expect(screen.queryByText(words)).toBeNull()
})

it('asks the server nothing while the list is closed', () => {
  render(<EditableRequestType value="not_bunk_with" onChange={vi.fn()} pair={pair(3)} />)
  expect(asked).not.toHaveBeenCalled()
})
