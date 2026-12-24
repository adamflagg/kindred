import type { TourDefinition } from '../types'

const registrationAvailabilityTour: TourDefinition = {
  id: 'registration-availability',
  version: 1,
  layers: ['metrics-header'],
  steps: [
    {
      element: '[data-tour="reg-availability-heatmap"]',
      popover: {
        title: 'Availability Matrix',
        description:
          'One row a session: its enrolled campers against its Max, the most we would enroll, and the places left. A number under a grade is who is waiting for it.',
        side: 'bottom',
        align: 'start',
      },
    },
    {
      element: '[data-tour="reg-availability-legend"]',
      popover: {
        title: 'Status Colors',
        description:
          'Each session has one status. Green = open, amber = limited, red = full, no color = Max not set, gray = a grade the session does not take.',
        side: 'top',
        align: 'start',
      },
    },
  ],
}

export default registrationAvailabilityTour
