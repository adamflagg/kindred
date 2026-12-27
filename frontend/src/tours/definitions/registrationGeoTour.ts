import type { TourDefinition } from '../types'

const registrationGeoTour: TourDefinition = {
  id: 'registration-geo',
  version: 1,
  layers: ['metrics-header', 'registration-intro'],
  steps: [
    {
      element: '[data-tour="reg-geo-layers"]',
      disableActiveInteraction: false,
      popover: {
        title: 'Layer Toggles',
        description:
          'Choose what the map draws: cities, schools, synagogues and region zones. When comparison mode is on, they choose which tables show.',
        side: 'bottom',
        align: 'start',
      },
    },
    {
      element: '[data-tour="reg-geo-map"]',
      popover: {
        title: 'Geographic Map',
        description:
          'Where campers come from. The bigger the circle, the more campers. When comparison mode is on, tables of both years take its place.',
        side: 'bottom',
        align: 'start',
      },
    },
    {
      element: '[data-tour="reg-geo-details"]',
      popover: {
        title: 'Ranking',
        description:
          'Every place, largest first, with its campers and their share. The switch picks cities, schools, synagogues or regions and counts each. Click a place to see its campers. When comparison mode is on, each heading opens a table of both years.',
        side: 'top',
        align: 'start',
      },
    },
  ],
}

export default registrationGeoTour
