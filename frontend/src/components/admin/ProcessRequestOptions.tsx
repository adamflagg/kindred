import { useState, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Brain, AlertTriangle } from 'lucide-react'
import { NativeSelect } from '../../kit/NativeSelect'
import { Spinner } from '../../kit/States'
import { Checkbox } from '../../kit/Checkbox'
import { Modal } from '../../kit/Modal'
import { pb } from '../../lib/pocketbase'
import { useYear } from '../../hooks/useCurrentYear'
import { useStaffCorrectionCount } from '../../hooks/useStaffCorrectionCount'
import { queryKeys, syncDataOptions } from '../../utils/queryKeys'
import { SOURCE_FIELD_OPTIONS } from '../../utils/sourceFieldLabels'
import { liveOnly } from '../../utils/retired'
import { KIT_FIELD_LOOKS } from '../../kit/fieldLooks'
import { KIT_CAPTION_LOOKS } from '../../kit/captionLooks'
import { BUTTON_LOOK } from '../../kit/buttonLooks'

export interface ProcessRequestOptionsState {
  session: string
  sessionLabel: string
  limit: number | undefined
  forceReprocess: boolean
  sourceFields: string[]
  debug: boolean
  trace: boolean
  collectTraces: boolean
}

interface ProcessRequestOptionsProps {
  isOpen: boolean
  onClose: () => void
  onSubmit: (options: ProcessRequestOptionsState) => void
  isProcessing: boolean
}

export default function ProcessRequestOptions({
  isOpen,
  onClose,
  onSubmit,
  isProcessing,
}: ProcessRequestOptionsProps) {
  const currentYear = useYear()

  const [session, setSession] = useState<string>('all')
  const [limitValue, setLimitValue] = useState<string>('')
  const [forceReprocess, setForceReprocess] = useState(false)
  const [sourceFields, setSourceFields] = useState<string[]>([])
  const [debug, setDebug] = useState(false)
  const [trace, setTrace] = useState(false)
  const [collectTraces, setCollectTraces] = useState(false)
  const [prevIsOpen, setPrevIsOpen] = useState(isOpen)

  // Reset form when modal closes (render-time check to avoid setState in effect)
  if (!isOpen && prevIsOpen) {
    setPrevIsOpen(isOpen)
    setSession('all')
    setLimitValue('')
    setForceReprocess(false)
    setSourceFields([])
    setDebug(false)
    setTrace(false)
    setCollectTraces(false)
  } else if (isOpen !== prevIsOpen) {
    setPrevIsOpen(isOpen)
  }

  // Fetch sessions dynamically from database (adapts to each year)
  const { data: sessions } = useQuery({
    queryKey: queryKeys.sessions(currentYear),
    queryFn: async () => {
      const records = await pb.collection('camp_sessions').getFullList({
        filter: `year = ${currentYear} && (session_type = "main" || session_type = "embedded")`,
        sort: 'start_date',
      })
      return records
    },
    ...syncDataOptions, // 1 hour stale - sessions don't change often
    enabled: isOpen, // Only fetch when modal is open
  })

  // Build session options from database — uses cm_id as value (no name parsing)
  // Sessions are already sorted by start_date from the query
  const sessionOptions = useMemo(() => {
    const options: Array<{ value: string; label: string }> = [
      { value: 'all', label: 'All Sessions' },
    ]

    if (sessions) {
      // A session CampMinder no longer returns is not offered (PERSON-RETIRE, OD-08 "the mix"). Filtered here, not
      // in the read: its cache key (queryKeys.sessions) is shared with Post-check's URL resolver.
      for (const s of liveOnly(sessions)) {
        options.push({ value: String(s.cm_id), label: s.name })
      }
    }

    return options
  }, [sessions])

  // What a forced run would undo: the staff-corrected rows in its scope. Fetched only once the
  // box is ticked; no number shows while it loads or if it fails (the plain warning stands).
  const { count: correctionCount } = useStaffCorrectionCount(
    isOpen && forceReprocess,
    currentYear,
    session,
    sourceFields
  )
  // A Limit processes only some answers, so the count is then a ceiling, not the number.
  const limitIsSet = parseInt(limitValue, 10) > 0
  const scopeLabel =
    session === 'all'
      ? String(currentYear)
      : `${sessionOptions.find((opt) => opt.value === session)?.label ?? session}, ${currentYear}`

  const handleSourceFieldToggle = (field: string) => {
    setSourceFields((prev) =>
      prev.includes(field) ? prev.filter((f) => f !== field) : [...prev, field]
    )
  }

  const handleSubmit = () => {
    const parsedLimit = parseInt(limitValue, 10)
    const limit = !isNaN(parsedLimit) && parsedLimit > 0 ? parsedLimit : undefined

    const selectedOption = sessionOptions.find((opt) => opt.value === session)
    onSubmit({
      session,
      sessionLabel: selectedOption?.label ?? session,
      limit,
      forceReprocess,
      sourceFields,
      debug,
      trace,
      collectTraces,
    })
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} size="sm">
      <div className="space-y-6">
        {/* Header */}
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-teal-100 p-2.5 dark:bg-teal-900/40">
            <Brain className="h-5 w-5 text-teal-600 dark:text-teal-400" />
          </div>
          <div>
            {/* <h2> already implies role="heading" aria-level="2" — the explicit
                props were redundant. */}
            <h2 className="font-display text-lg font-semibold">Process Requests</h2>
            <p className="text-muted-foreground text-sm">
              Process original bunk requests with AI parsing
            </p>
          </div>
        </div>

        {/* Form */}
        <div className="space-y-4">
          {/* Session Selector */}
          <div>
            <label htmlFor="session-select" className={`${KIT_CAPTION_LOOKS.stackPlain} mb-1.5`}>
              Session
            </label>
            <NativeSelect
              look="processSession"
              className="w-full"
              id="session-select"
              value={session}
              onChange={(e) => setSession(e.target.value)}
              disabled={isProcessing}
            >
              {sessionOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </NativeSelect>
          </div>

          {/* Source Fields — fieldset/legend, not a <label>, because the
              caption applies to a whole group of checkboxes rather than one
              associable control. */}
          <fieldset className="m-0 min-w-0 border-0 p-0">
            <legend className={`${KIT_CAPTION_LOOKS.stackPlain} mb-1.5`}>Source Fields</legend>
            <p className="text-muted-foreground mb-2 text-xs">
              Filter by field type (empty = all fields)
            </p>
            <div className="space-y-2">
              {SOURCE_FIELD_OPTIONS.map((opt) => (
                <label key={opt.value} className="flex cursor-pointer items-center gap-2">
                  <Checkbox
                    look="process"
                    checked={sourceFields.includes(opt.value)}
                    onChange={() => handleSourceFieldToggle(opt.value)}
                    disabled={isProcessing}
                    aria-label={opt.label}
                  />
                  <span className="text-sm">{opt.label}</span>
                </label>
              ))}
            </div>
          </fieldset>

          {/* Limit Input */}
          <div>
            <label htmlFor="limit-input" className={`${KIT_CAPTION_LOOKS.stackPlain} mb-1.5`}>
              Limit (optional)
            </label>
            <input
              id="limit-input"
              type="number"
              value={limitValue}
              onChange={(e) => setLimitValue(e.target.value)}
              placeholder="No limit"
              min="1"
              disabled={isProcessing}
              className={`${KIT_FIELD_LOOKS.process} w-full`}
            />
            <p className="text-muted-foreground mt-1.5 text-xs">
              Limit the number of requests to process (for testing)
            </p>
          </div>

          {/* Force Reprocess Checkbox */}
          <div className="space-y-2">
            <label className="group flex cursor-pointer items-center gap-3">
              <Checkbox
                look="process"
                checked={forceReprocess}
                onChange={(e) => setForceReprocess(e.target.checked)}
                disabled={isProcessing}
                aria-describedby={forceReprocess ? 'force-warning' : undefined}
              />
              <span className="group-hover:text-foreground text-sm font-medium transition-colors">
                Force reprocess
              </span>
            </label>

            {/* Warning when force is enabled */}
            {forceReprocess && (
              <div
                id="force-warning"
                className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 dark:border-amber-800/50 dark:bg-amber-900/20"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-600 dark:text-amber-400" />
                <p className="text-xs text-amber-800 dark:text-amber-200">
                  <strong>Warning:</strong> This will clear processed flags and delete existing
                  parsed requests for the selected scope, then reprocess from scratch.
                  {correctionCount !== undefined && (
                    <>
                      {' '}
                      {correctionCount === 0 ? (
                        <>There are no staff corrections in {scopeLabel} to undo.</>
                      ) : (
                        <strong>
                          This will undo {limitIsSet ? 'up to ' : ''}
                          {correctionCount} staff{' '}
                          {correctionCount === 1 ? 'correction' : 'corrections'} in {scopeLabel}.
                        </strong>
                      )}
                    </>
                  )}
                </p>
              </div>
            )}
          </div>

          {/* Collect Traces Checkbox — the visible text sits two levels below
              the label's wrapped <div>, past the a11y linter's nesting-depth
              check, so the checkbox also carries an aria-label mirroring it
              (matching the per-field checkboxes above). */}
          <label className="group flex cursor-pointer items-center gap-3">
            <Checkbox
              look="process"
              checked={collectTraces}
              onChange={(e) => setCollectTraces(e.target.checked)}
              disabled={isProcessing}
              aria-label="Collect pipeline traces"
            />
            <div>
              <span className="group-hover:text-foreground text-sm font-medium transition-colors">
                Collect pipeline traces
              </span>
              <p className="text-muted-foreground text-xs">
                Capture detailed trace data at every phase for the Pipeline Debug tool
              </p>
            </div>
          </label>

          {/* Debug/Trace Checkboxes — fieldset/legend, not a <label>, because
              the caption applies to the pair of mutually exclusive
              checkboxes below rather than one associable control. */}
          <fieldset className="m-0 min-w-0 space-y-3 border-0 p-0">
            <legend className={KIT_CAPTION_LOOKS.stackPlain}>Logging Level</legend>
            <div className="flex gap-6">
              <label className="group flex cursor-pointer items-center gap-2">
                <Checkbox
                  look="process"
                  checked={debug}
                  onChange={(e) => {
                    setDebug(e.target.checked)
                    if (e.target.checked) setTrace(false) // Mutually exclusive
                  }}
                  disabled={isProcessing || trace}
                />
                <span className="group-hover:text-foreground text-sm transition-colors">Debug</span>
              </label>
              <label className="group flex cursor-pointer items-center gap-2">
                <Checkbox
                  look="process"
                  checked={trace}
                  onChange={(e) => {
                    setTrace(e.target.checked)
                    if (e.target.checked) setDebug(false) // Mutually exclusive
                  }}
                  disabled={isProcessing || debug}
                />
                <span className="group-hover:text-foreground text-sm transition-colors">Trace</span>
              </label>
            </div>
            <p className="text-muted-foreground text-xs">
              Debug: AI prompts & resolution details. Trace: Very verbose (API params, SDK
              internals)
            </p>
          </fieldset>
        </div>

        {/* Actions */}
        <div className="flex gap-3 pt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isProcessing}
            className="border-border hover:bg-muted flex-1 rounded-lg border px-4 py-2.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={isProcessing}
            className={`${BUTTON_LOOK.tealBlock} flex-1`}
          >
            {isProcessing ? (
              <>
                <Spinner size="4" />
                Processing...
              </>
            ) : (
              'Process'
            )}
          </button>
        </div>
      </div>
    </Modal>
  )
}
