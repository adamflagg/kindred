import type { TourDefinition } from '../types'

const registrationForecastTour: TourDefinition = {
  id: 'registration-forecast',
  version: 2,
  layers: ['metrics-header'],
  steps: [
    {
      element: '[data-tour="reg-forecast-snapshot"]',
      disableActiveInteraction: false,
      popover: {
        title: 'Snapshot Date',
        description:
          'Select a point-in-time snapshot to see what enrollment looked like on that date. Useful for comparing registration pace.',
        side: 'bottom',
        align: 'start',
      },
    },
    {
      element: '[data-tour="reg-forecast-table"]',
      popover: {
        title: 'Forecast by Session and by Length',
        description:
          "Goal, enrolled, waitlist and revenue per session, against the budget and the prior years. Each session's prior year is the figure Today shows, and dotted figures show what they add up. All-gender cabins count in their session. Below, At Camp by program length compares with every session of the same length, whatever its name.",
        side: 'top',
        align: 'start',
      },
    },
  ],
}

export default registrationForecastTour
