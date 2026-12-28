import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'

import { TodayLayout } from './TodayLayout'

// jsdom has no layout: this pins the classes. The real proof is the page measured at 1024 to 1440px.
it('gives the to-dos the room to name a family in Next up before the right column takes its full width', () => {
  render(<TodayLayout head="Your to-dos" left="the list" right="This week" />)
  const grid = screen.getByTestId('today-left').parentElement
  // Side by side from 1160px, the list at least 772px: its fixed columns (608px) and 164px of Next up.
  expect(grid).toHaveClass('min-[1160px]:grid-cols-[minmax(772px,1fr)_minmax(0,340px)]')
  // Narrower than that, This week stands under the list.
  expect(grid).toHaveClass('grid-cols-[minmax(0,1fr)]')
})
