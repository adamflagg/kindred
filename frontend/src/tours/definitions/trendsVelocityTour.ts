import type { TourDefinition } from '../types'

const trendsVelocityTour: TourDefinition = {
  id: 'trends-velocity',
  version: 4,
  layers: ['metrics-header'],
  steps: [
    {
      element: '[data-tour="velocity-controls"]',
      popover: {
        title: 'What to show',
        description:
          'Choose what to count, how to draw it, and split it by gender. The line at the top of the card then says how many so far, and how that stands against last season on the same registration day.',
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
      element: '[data-tour="velocity-seasons"]',
      popover: {
        title: 'The seasons',
        description:
          'Every season on the chart, with its figures. Point at the chart and they follow the day you are on. Move away and they go back to today. Tick a season to put it on the chart, untick it to take it off. Split by gender, you can compare with one other season.',
        side: 'left',
        align: 'start',
        onPopoverRender: () => {
          document.querySelector<HTMLElement>('[data-tour="velocity-chart-total"]')?.click()
        },
      },
    },
    {
      element: '[data-tour="velocity-chart"]',
      // Only with a season to compare with
      needs: '[data-tour="velocity-chart-gap"]',
      popover: {
        title: 'Ahead or behind',
        description:
          'The same figures as a difference: above the line this season is ahead of the one it is compared with, below it is behind. On the grey days one season was open to all and the other not yet, so the two are not like for like.',
        side: 'top',
        align: 'start',
        onPopoverRender: () => {
          document.querySelector<HTMLElement>('[data-tour="velocity-chart-gap"]')?.click()
        },
      },
    },
    {
      element: '[data-tour="velocity-chart"]',
      popover: {
        title: 'Week by week',
        description:
          'Each week on its own, for the count that is picked. On Applications: new applications. On Enrolled: newly enrolled, with what was cancelled below the line. The short lines are the other seasons in the same week.',
        side: 'top',
        align: 'start',
        onPopoverRender: () => {
          document.querySelector<HTMLElement>('[data-tour="velocity-chart-weekly"]')?.click()
        },
      },
    },
    {
      element: '[data-tour="velocity-range"]',
      popover: {
        title: 'Weeks shown',
        description:
          'Pick how much of the season the chart shows, or drag across the chart to look closer at a stretch of it. Undo zoom takes you back.',
        side: 'bottom',
        align: 'end',
      },
    },
  ],
}

export default trendsVelocityTour
