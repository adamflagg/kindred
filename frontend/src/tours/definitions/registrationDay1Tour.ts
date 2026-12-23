import type { TourDefinition } from '../types'

const registrationDay1Tour: TourDefinition = {
  id: 'registration-day1',
  version: 4,
  layers: ['metrics-header', 'registration-intro'],
  steps: [
    {
      element: '[data-tour="reg-day1-summary"]',
      popover: {
        title: 'Day 1 Metrics',
        description:
          'Shows how many campers applied in the first 24 hours of each registration phase — priority, early, and open — against the same 24 hours in prior years.',
        side: 'bottom',
        align: 'start',
      },
    },
  ],
}

export default registrationDay1Tour
