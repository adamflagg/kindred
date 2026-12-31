import { expect, it } from 'vitest'

import registrationIntroLayer from './registrationIntroLayer'

// The picker's list would open under the tour's own box, so the step must not send staff to it.
it('the Compare step says what it is for and does not ask for a click', () => {
  const step = registrationIntroLayer.steps[0]
  expect(step?.popover?.description).not.toMatch(/click|toggle/i)
  expect(step?.disableActiveInteraction).toBe(true)
})
