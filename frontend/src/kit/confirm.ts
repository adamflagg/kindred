/** The browser's own confirm box, as every caller draws today. C2 decides the kit dialog that replaces it. */
export function askConfirm(message: string): boolean {
  return window.confirm(message)
}
