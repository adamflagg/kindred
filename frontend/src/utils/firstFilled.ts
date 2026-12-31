/**
 * The first text with something in it, trimmed, or undefined. PocketBase sends '' (never null) for
 * a text field with nothing on file, so `value ?? 'Not provided'` never falls back.
 */
export function firstFilled(...texts: Array<string | null | undefined>): string | undefined {
  return texts.map((text) => text?.trim()).find((text) => text !== undefined && text !== '')
}
