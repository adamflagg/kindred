/**
 * Every kit list keeps Esc to itself while open (owner 2026-12-21): the page header's season list and the title
 * switchers sit above an open editor just as an editor's own Picker does, and Esc there must not close the editor.
 */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Tent } from 'lucide-react'
import type { ReactNode } from 'react'
import { expect, it, vi } from 'vitest'

import { useOverlayEscape } from '../hooks/useOverlayEscape'
import {
  FilterListPicker,
  ListPicker,
  ListPickerButton,
  ListPickerOption,
  ListPickerOptions,
} from './ListPicker'
import { hasOpenModal } from './modalStack'
import { Picker, PickerMulti } from './Picker'
import { TitleSwitcher } from './TitleSwitcher'

const OPTIONS = [
  { value: 'a', label: 'One' },
  { value: 'b', label: 'Two' },
]
const LISTS: Array<[string, ReactNode]> = [
  ['Picker', <Picker key="p" label="L" value="a" options={OPTIONS} onChange={vi.fn()} />],
  [
    'PickerMulti',
    <PickerMulti
      key="m"
      label="L"
      values={['a']}
      options={OPTIONS}
      noun="things"
      none="None"
      onChange={vi.fn()}
    />,
  ],
  [
    'ListPicker',
    <ListPicker key="l" value="a" onChange={vi.fn()}>
      <ListPickerButton face="season">One</ListPickerButton>
      <ListPickerOptions>
        <ListPickerOption value="a">One</ListPickerOption>
      </ListPickerOptions>
    </ListPicker>,
  ],
  [
    'FilterListPicker',
    <FilterListPicker
      key="f"
      face="row"
      aria-label="L"
      placeholder="None"
      noMatch="No match"
      value="a"
      choices={OPTIONS}
      onChange={vi.fn()}
    />,
  ],
  [
    'TitleSwitcher',
    <TitleSwitcher
      key="t"
      icon={Tent}
      label="One"
      value="a"
      options={OPTIONS}
      onChange={vi.fn()}
    />,
  ],
]

function Editor({ onEscape, children }: { onEscape: () => void; children: ReactNode }) {
  useOverlayEscape(true, onEscape)
  return children
}

it.each(LISTS)(
  '%s: Esc closes the open list; only the next one reaches the editor',
  async (_, list) => {
    const onEscape = vi.fn()
    const { unmount } = render(<Editor onEscape={onEscape}>{list}</Editor>)
    const button = screen.getByRole('button')
    await userEvent.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    await userEvent.keyboard('{Escape}')
    expect(button).toHaveAttribute('aria-expanded', 'false') // the list itself may fade out after
    expect(onEscape).not.toHaveBeenCalled()
    await userEvent.keyboard('{Escape}')
    expect(onEscape).toHaveBeenCalledOnce()
    unmount()
    expect(hasOpenModal()).toBe(false)
  }
)

it.each(LISTS)('%s: lets go of the key when it unmounts open', async (_, list) => {
  const { unmount } = render(list)
  await userEvent.click(screen.getByRole('button'))
  expect(hasOpenModal()).toBe(true)
  unmount()
  expect(hasOpenModal()).toBe(false)
})
