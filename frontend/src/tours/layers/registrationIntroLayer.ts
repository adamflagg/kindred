import type { LayerDefinition } from '../types'

const registrationIntroLayer: LayerDefinition = {
  id: 'registration-intro',
  version: 1,
  steps: [
    {
      element: '[data-tour="metrics-compare-year"]',
      // The picker's list would open under this step's own box
      disableActiveInteraction: true,
      popover: {
        title: 'Year-over-Year Comparison',
        description:
          'Pick a prior year to see its data side by side. Available on most Registration tabs.',
        side: 'bottom',
        align: 'end',
      },
    },
  ],
}

export default registrationIntroLayer
