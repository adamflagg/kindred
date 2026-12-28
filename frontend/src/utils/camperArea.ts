/** The areas a summer session's campers are counted in: the board's filter and the figures on the Sessions page. */
export type CamperArea = 'boys' | 'girls' | 'all-gender'

/**
 * A camper's area is their session and gender, not their cabin, so someone with no cabin still counts in one. A camper
 * in one of the session's all-gender groups counts there only. Undefined when CampMinder has neither M nor F.
 */
export function camperArea(
  gender: string | undefined,
  inAllGenderGroup: boolean
): CamperArea | undefined {
  if (inAllGenderGroup) return 'all-gender'
  if (gender === 'M') return 'boys'
  return gender === 'F' ? 'girls' : undefined
}
