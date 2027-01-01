import type { OneOrMore } from './analyticsPick'
import { lengthPhrase } from './noProgramIn'

/**
 * A part of a split whose comparison is on another row: "counted with Session 3 North". With a length picked that row
 * can be out of view, so its length is said: "counted with Session 3 North (2 weeks)".
 */
export function countedWith(
  names: readonly string[],
  /** How long that row's session runs. */
  length: string | null | undefined,
  /** The length picked, or several; none of them is no pick. */
  picked: OneOrMore<string> | null | undefined
): string {
  const lengths = [picked ?? []].flat()
  const hidden = lengths.length > 0 && length && !lengths.includes(length)
  return `counted with ${names.join(', ')}${hidden ? ` (${lengthPhrase(length)})` : ''}`
}
