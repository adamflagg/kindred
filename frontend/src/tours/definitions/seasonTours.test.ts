import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import trendsCancellationsTour from './trendsCancellationsTour'
import trendsVelocityTour from './trendsVelocityTour'

const TOURS = {
  velocity: { tour: trendsVelocityTour, page: 'VelocityPage.tsx' },
  'cancel-velocity': { tour: trendsCancellationsTour, page: 'CancellationVelocityPage.tsx' },
} as const
type Prefix = keyof typeof TOURS

/** The switches a step clicks when it opens. */
function clicked(prefix: Prefix, title: string): string[] {
  const clicks: string[] = []
  document.body.innerHTML = [
    'count-applications',
    'count-enrolled',
    'chart-total',
    'chart-gap',
    'chart-weekly',
  ]
    .map((name) => `<button data-tour="${prefix}-${name}"></button>`)
    .join('')
  for (const button of document.querySelectorAll<HTMLElement>('button')) {
    button.addEventListener('click', () => clicks.push(button.dataset['tour'] ?? ''))
  }
  const step = TOURS[prefix].tour.steps.find((s) => s.popover?.title === title)
  step?.popover?.onPopoverRender?.({} as never, { state: { activeIndex: 0 } } as never)
  return clicks
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('the tours of Velocity and Cancellations', () => {
  // Back from Week by week has to bring the running total back: the two switches are separate.
  it.each<[Prefix, string, string[]]>([
    ['velocity', 'Applications', ['velocity-count-applications', 'velocity-chart-total']],
    ['velocity', 'Enrolled', ['velocity-count-enrolled', 'velocity-chart-total']],
    ['velocity', 'The seasons', ['velocity-chart-total']],
    ['velocity', 'Ahead or behind', ['velocity-chart-gap']],
    ['velocity', 'Week by week', ['velocity-chart-weekly']],
    ['cancel-velocity', 'Cancellations', ['cancel-velocity-chart-total']],
    ['cancel-velocity', 'The seasons', ['cancel-velocity-chart-total']],
    ['cancel-velocity', 'More or fewer', ['cancel-velocity-chart-gap']],
    ['cancel-velocity', 'Week by week', ['cancel-velocity-chart-weekly']],
  ])('%s, %s shows the view it describes', (prefix, title, switches) => {
    expect(clicked(prefix, title)).toEqual(switches)
  })

  // With no season to compare with the page has no such view, and the step would stand over the running total
  it.each<[Prefix, string]>([
    ['velocity', 'Ahead or behind'],
    ['cancel-velocity', 'More or fewer'],
  ])('%s tells of "%s" only while the page has that view', (prefix, title) => {
    const needs = TOURS[prefix].tour.steps.filter((s) => s.needs)
    expect(needs.map((s) => [s.popover?.title, s.needs])).toEqual([
      [title, `[data-tour="${prefix}-chart-gap"]`],
    ])
  })

  it.each(Object.keys(TOURS) as Prefix[])(
    '%s points only at parts the page still has',
    (prefix) => {
      const page = [
        '../../components/velocity/VelocitySeasons.tsx',
        `../../pages/metrics/trends/${TOURS[prefix].page}`,
      ]
        .map((file) => readFileSync(resolve(__dirname, file), 'utf8'))
        .join('')
        // The two pages share the part, which names its stops after the page
        .replace(/tour=\{`\$\{page\.tour\}-([a-z-]+)`\}/g, `tour="${prefix}-$1"`)
      for (const { element } of TOURS[prefix].tour.steps) {
        if (typeof element !== 'string') continue
        const name = /data-tour="([^"]+)"/.exec(element)?.[1] ?? ''
        expect(page, name).toMatch(new RegExp(`tour="${name}"`))
      }
    }
  )
})
