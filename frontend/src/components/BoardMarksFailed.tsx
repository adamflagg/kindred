import { use } from 'react'
import { BunkRequestContext } from '../contexts/BunkRequestContext'
import { CamperHistoryContext } from '../contexts/CamperHistoryContext'
import { FailedLine } from '../kit/QueryGuard'

const inWords = new Intl.ListFormat('en-US')

/**
 * One line above the bunking board when its cards could not be given their request marks or last year's cabins: a
 * board without marks looks like a board where every request is met. The two come from the providers around the
 * board; one that is not there has not failed.
 */
export default function BoardMarksFailed() {
  const requests = use(BunkRequestContext)
  const history = use(CamperHistoryContext)
  const failed = [
    { what: 'the request marks', how: requests?.marksFailed, retry: requests?.retryMarks },
    { what: "last year's cabins", how: history?.historyFailed, retry: history?.retryHistory },
  ].filter((read) => read.how)
  if (failed.length === 0) return null

  const named = (how: 'unread' | 'stale') =>
    inWords.format(failed.filter((read) => read.how === how).map((read) => read.what))
  const unread = named('unread')
  const stale = named('stale')
  const words = [
    unread && `Couldn't load ${unread}, so the cards don't show them.`,
    stale && `The last refresh of ${stale} failed, so they may be out of date.`,
  ]
  return (
    <FailedLine onRetry={() => failed.forEach((read) => read.retry?.())}>
      {words.filter(Boolean).join(' ')}
    </FailedLine>
  )
}
