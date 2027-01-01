import { notifyManager, type QueryClient } from '@tanstack/react-query'
import { act } from '@testing-library/react'

const noneOpen = (client: QueryClient) =>
  new Promise<void>((resolve) => {
    const check = () => {
      if (client.isFetching() > 0) return
      stop()
      // In line behind the page, which hears of an answer by the same queue.
      notifyManager.schedule(resolve)
    }
    const stop = client.getQueryCache().subscribe(check)
    check()
  })

/**
 * Waits until every read the page makes has answered and is drawn, with the reads an answer leads to. For the first
 * page a test file draws: on a busy machine that drawing alone can use up the one second `findBy` and `waitFor` allow,
 * so they gave up on a page that was still on its way. This waits for the answers themselves, with no limit but the
 * test's own. Not for a test that holds a read back: that one never answers.
 */
export async function everyReadIn(client: QueryClient): Promise<void> {
  let heard = 0
  let before: number
  const stop = client.getQueryCache().subscribe(() => void (heard += 1))
  do {
    // An answer, once drawn, can start the next read: done only when a whole round passes with nothing read.
    before = heard
    await act(() => noneOpen(client))
  } while (heard !== before)
  stop()
}
