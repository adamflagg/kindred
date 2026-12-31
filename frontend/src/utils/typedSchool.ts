/**
 * What a family writes when it has nothing to name, without its marks: "N/A", "None.", "T.B.A.".
 *
 * MIRRORED IN PYTHON: `_NO_ANSWERS` and `is_no_answer` in bunking/geo_normalizer/normalizer.py, which Analytics counts
 * by. tests/fixtures/no_answer_cases.json holds the two together.
 */
export const NO_ANSWERS: ReadonlySet<string> = new Set([
  '',
  'dontknow',
  'na',
  'no',
  'nocongregation',
  'none',
  'noneatpresent',
  'noneatthistime',
  'nonecurrently',
  'nonerightnow',
  'noneyet',
  'noschool',
  'noschoolyet',
  'notapplicable',
  'notcurrently',
  'notinschoolyet',
  'notsure',
  'notsureyet',
  'notyet',
  'null',
  'tba',
  'tbd',
  'unknown',
])
const MARKS = /[^\p{L}\p{N}]+/gu
// The browser filled the box in with the parent's address.
const EMAIL_ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function isNoAnswer(typed: string): boolean {
  return NO_ANSWERS.has(typed.toLowerCase().replace(MARKS, '')) || EMAIL_ADDRESS.test(typed.trim())
}

/** A person's school: the clean name, else what the family typed, '' when that names no school (`extract_school`). */
export function schoolOf(person: {
  normalized_school?: string | null
  school?: string | null
}): string {
  if (person.normalized_school) return person.normalized_school
  const typed = person.school ?? ''
  return isNoAnswer(typed) ? '' : typed
}
