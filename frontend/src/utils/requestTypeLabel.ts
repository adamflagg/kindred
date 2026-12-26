/** The bunk request types and the names staff see for them. */
export const REQUEST_TYPE_OPTIONS = [
  { value: 'bunk_with', label: 'Bunk With' },
  { value: 'not_bunk_with', label: 'Not Bunk With' },
  { value: 'age_preference', label: 'Age Preference' },
] as const

export function requestTypeLabel(type: string): string {
  return REQUEST_TYPE_OPTIONS.find((option) => option.value === type)?.label ?? type
}
