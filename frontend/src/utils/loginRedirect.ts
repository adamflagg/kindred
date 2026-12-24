/**
 * Where signing in returns you to. A tab's season, scenario and open tab live in the query
 * string, so every trip through /login must carry the whole address, not only the path.
 */
export function returnPath({
  pathname,
  search,
  hash,
}: Pick<Location, 'pathname' | 'search' | 'hash'>): string {
  return pathname + search + hash
}

/**
 * The return address if it is a page of this app, else the home page. `?from=` is whatever the
 * link says, and the router hands an address on another host to the browser, so `//host` and
 * everything a browser reads as `//host` (`/\host`, a tab between the slashes, `/..//host`)
 * must not get through. No page of ours has `//`, a backslash or a space in its path.
 */
export function safeReturnPath(value: unknown): string {
  if (typeof value !== 'string' || !value.startsWith('/')) return '/'
  const path = value.split(/[?#]/, 1)[0] ?? ''
  return path.includes('//') || /[\\\s]/.test(path) ? '/' : value
}

/** Send this tab to sign in, to come back to exactly where it is. A no-op when already there. */
export function goToLogin(): void {
  if (typeof window === 'undefined' || window.location.pathname === '/login') return
  window.location.href = `/login?from=${encodeURIComponent(returnPath(window.location))}`
}
