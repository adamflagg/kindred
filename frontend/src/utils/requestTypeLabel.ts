/** The bunk request types and the names staff see for them. */
export const REQUEST_TYPE_OPTIONS = [
  { value: 'bunk_with', label: 'Together' },
  { value: 'not_bunk_with', label: 'Apart' },
  { value: 'age_preference', label: 'Older or younger kids' },
] as const

export function requestTypeLabel(type: string): string {
  return REQUEST_TYPE_OPTIONS.find((option) => option.value === type)?.label ?? type
}

/** Which way a request for older or younger kids goes; the kind's own name while it says neither. */
export const ageWord = (target: string | undefined) =>
  target === 'older'
    ? 'Older kids'
    : target === 'younger'
      ? 'Younger kids'
      : requestTypeLabel('age_preference')
