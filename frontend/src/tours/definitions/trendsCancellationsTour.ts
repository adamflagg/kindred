import type { TourDefinition } from '../types'

const show = (chart: 'total' | 'gap' | 'weekly') => () => {
  document.querySelector<HTMLElement>(`[data-tour="cancel-velocity-chart-${chart}"]`)?.click()
}

const trendsCancellationsTour: TourDefinition = {
  id: 'trends-cancellations',
  version: 2,
  layers: ['metrics-header', 'trends-intro'],
  steps: [
    {
      element: '[data-tour="cancel-velocity-controls"]',
      popover: {
        title: 'What to show',
        description:
          'Choose how to draw the cancellations, and split them by gender. The line at the top of the card then says how many so far, and how that stands against last season on the same registration day.',
        side: 'bottom',
        align: 'start',
      },
    },
    {
      element: '[data-tour="cancel-velocity-chart"]',
      popover: {
        title: 'Cancellations',
        description:
          'Every camper-session cancelled, on the day it was cancelled. A camper who cancels two sessions counts twice. A swap to another session is in it, and the line over the chart says how many were swaps.',
        side: 'top',
        align: 'start',
        onPopoverRender: show('total'),
      },
    },
    {
      element: '[data-tour="cancel-velocity-seasons"]',
      popover: {
        title: 'The seasons',
        description:
          'Every season on the chart, with its figures. Point at the chart and they follow the day you are on. Move away and they go back to today. Tick a season to put it on the chart, untick it to take it off. Split by gender, you can compare with one other season.',
        side: 'left',
        align: 'start',
        onPopoverRender: show('total'),
      },
    },
    {
      element: '[data-tour="cancel-velocity-chart"]',
      // Only with a season to compare with
      needs: '[data-tour="cancel-velocity-chart-gap"]',
      popover: {
        title: 'More or fewer',
        description:
          'With a season to compare with, the same figures as a difference: above the line more have cancelled than in the season it is compared with, below it fewer. On the grey days one season was open to all and the other not yet, so the two are not like for like.',
        side: 'top',
        align: 'start',
        onPopoverRender: show('gap'),
      },
    },
    {
      element: '[data-tour="cancel-velocity-chart"]',
      popover: {
        title: 'Week by week',
        description:
          'How many cancelled in each week. The columns are this season, the short lines the other seasons in the same week.',
        side: 'top',
        align: 'start',
        onPopoverRender: show('weekly'),
      },
    },
    {
      element: '[data-tour="cancel-velocity-range"]',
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

export default trendsCancellationsTour
