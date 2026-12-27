import { useEffect, useRef, useState } from 'react'

import type { AidRequestSet } from '../../../services/camperships/aidApi'
import type { ApiAidRequestSetNote } from '../../../types/api-types'
import {
  PopPickerBox,
  PopPickerButton,
  PopPickerFieldRow,
  PopPickerPanel,
  PopPickerRow,
} from '../../../kit/PopPicker'
import { KIT_PICKER_CHECK } from '../../../kit/tokens'
import { formatShortDate } from '../../../kit/dates'
import { DayInput } from '../view/DayInput'

/** What the button reads: short, so the controls row keeps its room for Copy and Download CSV. */
function shortWords(value: AidRequestSet): string {
  if (value.kind === 'deadline') return 'By the R1 deadline'
  if (value.kind === 'date') return `Through ${formatShortDate(value.date)}`
  return 'All requests'
}

/** Which requests count, in full (the button's title); the server's label when it sent one. */
function fullWords(value: AidRequestSet, note: ApiAidRequestSetNote | null): string {
  if (note !== null) return note.label
  if (value.kind === 'deadline') return 'requests received through the Round 1 deadline'
  if (value.kind === 'date') return `requests received through ${formatShortDate(value.date)}`
  return 'every request'
}

/** The requests the set leaves out, later ones and those with no received date (the retired sentence's words). */
function leftOutWords(note: ApiAidRequestSetNote | null): string {
  if (note === null) return ''
  const later = note.left_out > 0 ? `${String(note.left_out)} later requests left out` : ''
  const unknown = note.unknown > 0 ? `${String(note.unknown)} with no received date` : ''
  if (later !== '' && unknown !== '') return ` ${later}, and ${unknown}.`
  if (later !== '') return ` ${later}.`
  return unknown !== '' ? ` ${unknown} left out.` : ''
}

/**
 * Statistics' one Requests picker (final mock reports-statistics.html; owner rev 10-09, "picker
 * form"): the white 26px picker whose popover lists All requests, Through the R1 deadline and, last,
 * the product's date field (no preset dates). The two real choices and the date are one value (the URL's
 * `through`), so they can never both be on. Typing a day keeps the popover open; clearing it returns to
 * all requests; Escape and a click outside close it (a click, not a press: a typed day is saved on leaving the box,
 * which comes with the press, before the popover goes).
 */
export function RequestSetPicker({
  value,
  note,
  onChange,
}: {
  readonly value: AidRequestSet
  /** The server's note for the set the figures were priced on: its words and the requests it left out. */
  readonly note: ApiAidRequestSetNote | null
  readonly onChange: (next: AidRequestSet) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    const onClick = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('click', onClick)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('click', onClick)
    }
  }, [open])

  const shown = shortWords(value)
  const leftOut = leftOutWords(note)
  const choose = (next: AidRequestSet) => {
    onChange(next)
    setOpen(false)
  }
  return (
    <PopPickerBox look="kit" ref={ref}>
      <PopPickerButton
        look="kit"
        type="button"
        title={`Which requests count: ${fullWords(value, note)}${leftOut}`}
        aria-label={`Requests: ${shown}`}
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
      >
        {shown}
      </PopPickerButton>
      {open && (
        <PopPickerPanel look="choices" data-testid="request-set-popover">
          <PopPickerRow look="choice" type="button" onClick={() => choose({ kind: 'all' })}>
            {value.kind === 'all' && <span className={KIT_PICKER_CHECK}>✓</span>}
            All requests
          </PopPickerRow>
          <PopPickerRow look="choice" type="button" onClick={() => choose({ kind: 'deadline' })}>
            {value.kind === 'deadline' && <span className={KIT_PICKER_CHECK}>✓</span>}
            Through the R1 deadline
          </PopPickerRow>
          <PopPickerFieldRow>
            {value.kind === 'date' && <span className={KIT_PICKER_CHECK}>✓</span>}
            Received through
            <DayInput
              aria-label="Received through"
              title="Type or pick any day"
              value={value.kind === 'date' ? value.date : ''}
              onDay={(date) => onChange({ kind: 'date', date })}
              onEmpty={() => onChange({ kind: 'all' })}
            />
          </PopPickerFieldRow>
        </PopPickerPanel>
      )}
    </PopPickerBox>
  )
}
