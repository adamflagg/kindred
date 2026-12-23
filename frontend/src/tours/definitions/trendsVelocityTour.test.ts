import { afterEach, describe, expect, it } from 'vitest'
import trendsVelocityTour from './trendsVelocityTour'

/** The switches a step clicks when it opens. */
function clicked(title: string): string[] {
  const clicks: string[] = []
  document.body.innerHTML = ['count-applications', 'count-enrolled', 'chart-total', 'chart-weekly']
    .map((name) => `<button data-tour="velocity-${name}"></button>`)
    .join('')
  for (const button of document.querySelectorAll<HTMLElement>('button')) {
    button.addEventListener('click', () => clicks.push(button.dataset['tour'] ?? ''))
  }
  const step = trendsVelocityTour.steps.find((s) => s.popover?.title === title)
  step?.popover?.onPopoverRender?.({} as never, { state: { activeIndex: 0 } } as never)
  return clicks
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('trendsVelocityTour', () => {
  // Back from Weekly Delta has to bring the running total back: the two switches are separate.
  it.each([
    ['Applications', ['velocity-count-applications', 'velocity-chart-total']],
    ['Enrolled', ['velocity-count-enrolled', 'velocity-chart-total']],
    ['Weekly Delta', ['velocity-chart-weekly']],
  ])('%s shows the view it describes', (title, switches) => {
    expect(clicked(title)).toEqual(switches)
  })
})
