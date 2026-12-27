import { expect, it } from 'vitest'

import { VERDICT_ORDER, VERDICT_TONE } from './verdictTone'

it('gives each verdict one colour, what differs first and what agrees last', () => {
  expect(VERDICT_ORDER.map((verdict) => [verdict, VERDICT_TONE[verdict]])).toEqual([
    ['conflict', 'amber'],
    ['add', 'ok'],
    ['remove', 'red'],
    ['match', 'stone'],
  ])
})
