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
          'One row a session, girls and boys side by side. The color says if the session has room: its enrolled campers against its Max, the most we would enroll. A number is how many are waiting, for that grade or in all under WL. Click it for their names.',
        side: 'bottom',
        align: 'start',
      },
    },
    {
      element: '[data-tour="reg-availability-legend"]',
      popover: {
        title: 'Status Colors',
        description:
          'A session has one color, the same for girls and boys. Green = open, amber = limited, red = full, no color = Max not set, gray = a grade the session does not take.',
        side: 'top',
        align: 'start',
      },
    },
  ],
}

export default registrationAvailabilityTour
