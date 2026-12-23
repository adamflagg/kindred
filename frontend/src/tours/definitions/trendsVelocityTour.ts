import type { TourDefinition } from '../types'

const trendsVelocityTour: TourDefinition = {
  id: 'trends-velocity',
  version: 3,
  layers: ['metrics-header'],
  steps: [
    {
      element: '[data-tour="velocity-controls"]',
      popover: {
        title: 'Velocity Controls',
        description:
          'Compare against prior years, choose what to count, draw it as a running total or week by week, and split by gender. When gender split is on, only one prior year can be selected.',
        side: 'bottom',
        align: 'start',
      },
    },
    {
      element: '[data-tour="velocity-chart"]',
      popover: {
        title: 'Applications',
        description:
          'Everyone who applied, counted once from the day they applied, whatever happened next. Shows when the rush comes, year over year. It is not how full camp is. This is the default view.',
        side: 'top',
        align: 'start',
        onPopoverRender: () => {
          document.querySelector<HTMLElement>('[data-tour="velocity-count-applications"]')?.click()
          document.querySelector<HTMLElement>('[data-tour="velocity-chart-total"]')?.click()
        },
      },
    },
    {
      element: '[data-tour="velocity-chart"]',
      popover: {
        title: 'Enrolled',
        description:
          'Camper-sessions with a confirmed spot on each day, the count Session fill and Forecast show. A camper in two sessions counts twice, and waitlisted or not yet approved campers are not in it.',
        side: 'top',
        align: 'start',
        onPopoverRender: () => {
          document.querySelector<HTMLElement>('[data-tour="velocity-count-enrolled"]')?.click()
          document.querySelector<HTMLElement>('[data-tour="velocity-chart-total"]')?.click()
        },
      },
    },
    {
      element: '[data-tour="velocity-chart"]',
      popover: {
        title: 'Weekly Delta',
        description:
          'Each week on its own, for the count that is picked. On Applications: new applications. On Enrolled: newly enrolled and cancelled, with the net change in the table below.',
        side: 'top',
        align: 'start',
        onPopoverRender: () => {
          document.querySelector<HTMLElement>('[data-tour="velocity-chart-weekly"]')?.click()
        },
      },
    },
    {
      popover: {
        title: 'Brush Zoom',
        description:
          'Drag the handles at the bottom of the chart to zoom into a specific time period. The week-range dropdowns stay in sync.',
      },
    },
  ],
}

export default trendsVelocityTour
