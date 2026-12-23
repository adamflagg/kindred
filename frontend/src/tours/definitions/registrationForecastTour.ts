import type { TourDefinition } from '../types'

const registrationForecastTour: TourDefinition = {
  id: 'registration-forecast',
  version: 4,
  layers: ['metrics-header'],
  steps: [
    {
      element: '[data-tour="reg-forecast-snapshot"]',
      disableActiveInteraction: false,
      popover: {
        title: 'Snapshot Date',
        description:
          'Pick a week to see who was enrolled at its end, this year and in the years before. Priority, Early and Open Day 1 count everyone enrolled by the day after that opening, each year at its own opening.',
        side: 'bottom',
        align: 'start',
      },
    },
    {
      element: '[data-tour="reg-forecast-table"]',
      popover: {
        title: 'Forecast by Session and by Length',
        description:
          "Goal, enrolled, waitlist and revenue per session, against the budget and the prior years. Each session is matched with last year's as on Today, and dotted figures show what they add up. All-gender cabins count in their session. Below, At Camp by program length compares with every session of the same length, whatever its name. Picking a length keeps both tables and only hides the other lengths.",
        side: 'top',
        align: 'start',
      },
    },
  ],
}

export default registrationForecastTour
