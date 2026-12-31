import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import { NO_ANSWERS, schoolOf } from './typedSchool'

// The shared contract: tests/unit/geo_normalizer/test_school_normalization.py holds
// bunking/geo_normalizer/normalizer.py (is_no_answer) to the same fixture.
const cases = JSON.parse(
  readFileSync(resolve(__dirname, '../../../tests/fixtures/no_answer_cases.json'), 'utf-8')
) as { words: string[]; no_answers: string[]; answers: string[] }

describe('schoolOf', () => {
  it('has the word list the Python side also runs', () => {
    expect([...NO_ANSWERS].sort()).toEqual([...cases.words].sort())
  })

  it.each(cases.no_answers)('%j typed is no school', (typed) => {
    expect(schoolOf({ normalized_school: '', school: typed })).toBe('')
  })

  it.each(cases.answers)('%j typed is a school', (typed) => {
    expect(schoolOf({ normalized_school: '', school: typed })).toBe(typed)
  })

  it('takes the clean name before the typed one', () => {
    expect(schoolOf({ normalized_school: 'Thornbury Vale High', school: 'n/a' })).toBe(
      'Thornbury Vale High'
    )
  })

  it('is empty with nothing on file', () => {
    expect(schoolOf({ normalized_school: null })).toBe('')
  })
})
