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

const UNSAVED_CHANGE_KEY = 'kindred.unsaved-change'

/**
 * The API's POSTs that only check or preview: the server writes nothing for them, so losing one
 * loses no change. Any other POST counts as a save. Name one here only when its route stores
 * nothing at all (a debug parse and a solver run keep their answers) and the screen does not send
 * it first for a change staff made: the session link plan goes out before its save, and a
 * scenario's typed figure is priced before it is recorded, so both count as saves.
 */
export const CHECKS_SENT_AS_POST: readonly RegExp[] = [
  /^\/api\/validate-bunking$/,
  /^\/api\/solver\/pre-validate$/,
  /^\/api\/debug\/parse-results-batch$/,
  /^\/api\/debug\/parse-results-batch-dual$/,
  /^\/api\/financial-aid\/requests\/[^/]+\/preview$/,
  /^\/api\/financial-aid\/requests\/[^/]+\/award-type\/preview$/,
  /^\/api\/financial-aid\/money\/[^/]+\/to-place\/[^/]+\/preview$/,
  /^\/api\/financial-aid\/scenarios\/[^/]+\/fit-to-budget$/,
]

/**
 * Remember, across the trip through /login, that the request the ended sign-in cut off was a
 * change and not a read or a check, so LoginPage can say so. For this tab only. Without its
 * `url`, a POST counts as a change.
 */
export function noteUnsavedChange(method: string | undefined, url = ''): void {
  if (/^(get|head)$/i.test(method ?? 'GET')) return
  if (/^post$/i.test(method ?? '') && CHECKS_SENT_AS_POST.some((check) => check.test(url))) return
  window.sessionStorage.setItem(UNSAVED_CHANGE_KEY, '1')
}

/** Whether a change was cut off. Asking forgets it. */
export function takeUnsavedChange(): boolean {
  const cutOff = window.sessionStorage.getItem(UNSAVED_CHANGE_KEY) !== null
  window.sessionStorage.removeItem(UNSAVED_CHANGE_KEY)
  return cutOff
}
