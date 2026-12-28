/**
 * Where each family stood in the walk's list, for this tab: a family leaves the list once it is dealt with, and its page
 * can be opened again (a reload, the browser's Back) with the walk still going. One walk at a time: another list, filter
 * or season starts afresh. The order last seen serves a reload that cannot read Today's.
 */
const STORAGE_KEY = 'kindred.aidWalk'

interface Walk {
  readonly list: string
  /** By household: the list's households, in order, when that one was last in it. */
  readonly orders: Readonly<Record<string, readonly number[]>>
  /** The order seen last, whichever family was open. */
  readonly latest: readonly number[] | null
}

function read(list: string): Walk {
  const none: Walk = { list, orders: {}, latest: null }
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? 'null') as Walk | null
    return kept?.list === list ? kept : none
  } catch {
    // Storage blocked, or not ours: no memory.
    return none
  }
}

export function recallOrder(list: string, householdCmId: number): readonly number[] | null {
  return read(list).orders[String(householdCmId)] ?? null
}

export function recallLatest(list: string): readonly number[] | null {
  return read(list).latest
}

export function rememberOrder(list: string, householdCmId: number, order: readonly number[]): void {
  try {
    const { orders } = read(list)
    window.sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        list,
        orders: { ...orders, [String(householdCmId)]: order },
        latest: order,
      } satisfies Walk)
    )
  } catch {
    // Storage unavailable: the walk still works while the page stays open.
  }
}
