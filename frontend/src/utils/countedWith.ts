import { lengthPhrase } from './noProgramIn'

/**
 * A part of a split whose comparison is on another row: "counted with Session 3 North". With a length picked that row
 * can be out of view, so its length is said: "counted with Session 3 North (2 weeks)".
 */
export function countedWith(
  names: readonly string[],
  /** How long that row's session runs. */
  length: string | null | undefined,
  picked: string | null | undefined
): string {
  const hidden = picked && length && length !== picked
  return `counted with ${names.join(', ')}${hidden ? ` (${lengthPhrase(length)})` : ''}`
}
