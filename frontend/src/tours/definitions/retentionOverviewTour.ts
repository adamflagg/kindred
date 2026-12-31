import type { TourDefinition } from '../types'

const retentionOverviewTour: TourDefinition = {
  id: 'retention-overview',
  version: 2,
  layers: ['metrics-header'],
  steps: [
    {
      element: '[data-tour="retention-summary-cards"]',
      popover: {
        title: 'Summary Cards',
        description:
          'These show the big picture. Click a count of campers to see who is behind it.',
        side: 'bottom',
        align: 'start',
      },
    },
    {
      element: '[data-tour="retention-demographics"]',
      popover: {
        title: 'Demographic Charts',
        description:
          'Each chart breaks down retention differently. Click segments or data points to drill down.',
        side: 'top',
        align: 'start',
      },
    },
    {
      element: '[data-tour="retention-geographic"]',
      popover: {
        title: 'Well above or below the overall rate',
        description:
          'These boxes list the places whose retention stands well above or below the overall rate.',
        side: 'top',
        align: 'start',
      },
    },
  ],
}

export default retentionOverviewTour
