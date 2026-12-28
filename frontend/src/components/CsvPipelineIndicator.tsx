import { useEffect, useRef, useState } from 'react'
import { CheckCircle, AlertCircle, X } from 'lucide-react'
import toast from '../kit/toast'
import { useCsvPipelineStatus } from '../hooks/useCsvPipelineStatus'
import type { UploadCounts } from '../services/csvPipelineStatus'
import { useClickOutside } from '../hooks/useClickOutside'
import { formatTimestamp } from '../utils/formatTimestamp'
import { Spinner } from '../kit/States'
import { KIT_SMALL, KIT_STOP_INK } from '../kit/tokens'
import { MenuPanel } from '../kit/MenuPanel'
import { BUTTON_LOOK } from '../kit/buttonLooks'

const DISMISSED_KEY = 'csvProgressDismissedRunId'
const LAST_SEEN_KEY = 'csvProgressLastSeenRunId'

function countsSentence({ total, autoMatched, needReview }: UploadCounts): string {
  const review = needReview > 0 ? `, ${needReview} need${needReview === 1 ? 's' : ''} review` : ''
  return `Import complete: ${total} new or updated ${total === 1 ? 'request' : 'requests'}, ${autoMatched} auto-matched${review}.`
}

export default function CsvPipelineIndicator() {
  const { data } = useCsvPipelineStatus()
  const [popoverOpen, setPopoverOpen] = useState(false)
  const [dismissedRunId, setDismissedRunId] = useState<string | null>(() =>
    localStorage.getItem(DISMISSED_KEY)
  )
  const lastSeenRef = useRef<string | null>(localStorage.getItem(LAST_SEEN_KEY))
  const wrapperRef = useRef<HTMLDivElement | null>(null)

  useClickOutside(wrapperRef, () => setPopoverOpen(false), popoverOpen)

  // CORRECT AS-IS, no overlay token (kindred#2237): a trigger popover in the
  // app shell that `useClickOutside` above dismisses on any outside pointer
  // press, so opening anything else closes it first. It IS an overlay, but
  // no other Escape-handling surface is expected to coexist with it open --
  // nothing to yield to, nothing that yields to it.
  useEffect(() => {
    if (!popoverOpen) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPopoverOpen(false)
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [popoverOpen])

  useEffect(() => {
    if (data?.phase === 'done' && data.runId !== lastSeenRef.current) {
      toast.success(data.counts ? countsSentence(data.counts) : 'Import complete.', {
        duration: 6000,
      })
      lastSeenRef.current = data.runId
      localStorage.setItem(LAST_SEEN_KEY, data.runId)
    }
  }, [data])

  if (!data || data.phase === 'idle') return null
  if (data.phase === 'done' && dismissedRunId === data.runId) return null

  const matchingFailed = data.phase === 'error' && data.step === 'matching'
  const failedStep = matchingFailed ? 'Matching' : 'Import'

  const handleDismiss = () => {
    if (data.phase !== 'done') return
    localStorage.setItem(DISMISSED_KEY, data.runId)
    setDismissedRunId(data.runId)
    setPopoverOpen(false)
  }

  return (
    <div ref={wrapperRef} className="relative flex items-center">
      <button
        type="button"
        onClick={() => setPopoverOpen((v) => !v)}
        className={BUTTON_LOOK.plainTextXs}
        aria-label="CSV pipeline status"
      >
        {data.phase === 'queued' && (
          <>
            <Spinner size="3" tone="primary" />
            <span>CSV queued…</span>
          </>
        )}
        {data.phase === 'importing' && (
          <>
            <Spinner size="3" tone="primary" />
            <span>Importing CSV…</span>
          </>
        )}
        {data.phase === 'matching' && (
          <>
            <Spinner size="3" tone="primary" />
            <span>Matching CSV requests…</span>
          </>
        )}
        {data.phase === 'done' && (
          <>
            <CheckCircle className="h-3 w-3 text-green-600 dark:text-green-400" />
            <span>
              Import complete
              {data.counts && <> · {data.counts.total} new</>}
              {data.counts && data.counts.needReview > 0 && (
                <> · ⚠ {data.counts.needReview} review</>
              )}
            </span>
          </>
        )}
        {data.phase === 'error' && (
          <>
            <AlertCircle className="h-3 w-3 text-red-600 dark:text-red-400" />
            <span>{failedStep} failed. Click for details.</span>
          </>
        )}
      </button>
      {data.phase === 'done' && (
        <button
          type="button"
          onClick={handleDismiss}
          className={`${BUTTON_LOOK.plainIconXxs} ml-1`}
          aria-label="Dismiss"
        >
          <X className="h-3 w-3" />
        </button>
      )}
      {popoverOpen && (
        <MenuPanel variant="csv-pipeline" role="region" aria-label="Pipeline detail">
          {data.phase === 'queued' && (
            <p className="text-sm">
              Another import is still running. This file is saved and will be read when it ends.
            </p>
          )}
          {data.phase === 'importing' && (
            <p className="text-sm">Phase 1 of 2 — reading the CSV and adding new request rows.</p>
          )}
          {data.phase === 'matching' && (
            <p className="text-sm">
              Phase 2 of 2 — resolving camper names and calculating requests.
            </p>
          )}
          {data.phase === 'done' && (
            <div className="space-y-2 text-sm">
              <p className="font-medium">Import complete</p>
              {data.counts && (
                <ul className="list-disc pl-5">
                  <li>
                    {data.counts.total} new or updated{' '}
                    {data.counts.total === 1 ? 'request' : 'requests'}
                  </li>
                  <li>{data.counts.autoMatched} auto-matched</li>
                  {data.counts.needReview > 0 && (
                    <li>
                      {data.counts.needReview} {data.counts.needReview === 1 ? 'needs' : 'need'}{' '}
                      review
                    </li>
                  )}
                </ul>
              )}
              <p className={KIT_SMALL}>{formatTimestamp(data.finishedAt)}</p>
            </div>
          )}
          {data.phase === 'error' && (
            <div className="space-y-1 text-sm">
              <p className={`${KIT_STOP_INK} font-semibold`}>{failedStep} failed</p>
              {matchingFailed && (
                <p>The file was imported, but not all of its requests were matched.</p>
              )}
              <p className="text-foreground">{data.message}</p>
              {matchingFailed && <p>Upload the file again to try once more.</p>}
            </div>
          )}
        </MenuPanel>
      )}
    </div>
  )
}
