/** The bunk request types and the names staff see for them. */
export const REQUEST_TYPE_OPTIONS = [
  { value: 'bunk_with', label: 'Together' },
  { value: 'not_bunk_with', label: 'Apart' },
  { value: 'age_preference', label: 'Older or younger kids' },
] as const

export function requestTypeLabel(type: string): string {
  return REQUEST_TYPE_OPTIONS.find((option) => option.value === type)?.label ?? type
}
