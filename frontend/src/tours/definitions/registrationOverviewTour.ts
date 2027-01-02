import type { TourDefinition } from '../types'

const registrationOverviewTour: TourDefinition = {
  id: 'registration-overview',
  version: 1,
  layers: ['metrics-header', 'registration-intro'],
  steps: [
    {
      element: '[data-tour="reg-overview-summary"]',
      popover: {
        title: 'Registration Summary',
        description:
          'Key enrollment metrics at a glance — total enrolled, waitlisted, cancelled, new campers, and returning campers. Click any card to drill down into the individual campers.',
        side: 'bottom',
        align: 'start',
      },
    },
    {
      element: '[data-tour="reg-overview-demographics"]',
      popover: {
        title: 'Demographic Breakdowns',
        description:
          'Charts show gender, grade, session, and experience distributions. Click any bar or segment to see the campers behind the numbers.',
        side: 'top',
        align: 'start',
      },
    },
    {
      element: '[data-tour="reg-overview-session-table"]',
      popover: {
        title: 'Session Details',
        description:
          "Each session's campers against its capacity: the most we would enroll, typed as its Max in Manage › Registration. The bar is full at 100%, what is over it is striped, and the percent is red above 100%.",
        side: 'top',
        align: 'start',
      },
    },
  ],
}

export default registrationOverviewTour
