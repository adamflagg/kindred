import { Checkbox } from '../../../kit/Checkbox'
import { useEffect, useRef, useState } from 'react'

import { Picker } from '../../../kit/Picker'
import { PopPickerBox, PopPickerButton, PopPickerPanel, PopPickerRow } from '../../../kit/PopPicker'
import { Segmented } from '../../../kit/Segmented'
import { Toolbar, ToolbarLabel } from '../../../kit/Toolbar'
import { ToolbarSearch } from '../../../kit/ToolbarSearch'
import { KIT_FLABEL } from '../../../kit/tokens'
import { formatShortDate } from '../../../kit/dates'
import type { ApiAidHistoryKindCount } from '../../../types/api-types'
import { DayInput } from '../view/DayInput'
import { useDraftText } from '../view/useDraftText'
import {
  actorWords,
  chipKinds,
  KIND_LABELS,
  type HistoryFilterKey,
  type HistoryFilters as Filters,
} from './historyModel'

/** The search writes on Enter or on leaving the box, never per keystroke (D15; the lead's rule). */
function SearchBox({ initial, onSearch }: { initial: string; onSearch: (text: string) => void }) {
  const [text, setText] = useDraftText(initial)
  const commit = () => {
    const trimmed = text.trim()
    if (trimmed !== initial) onSearch(trimmed)
  }
  return (
    <ToolbarSearch
      variant="kitForm"
      form={{
        style: { width: 220 },
        onSubmit: (event) => {
          event.preventDefault()
          commit()
        },
      }}
      type="search"
      aria-label="Search"
      value={text}
      maxLength={200}
      placeholder="Reason, person or record id"
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
    />
  )
}

const orNull = (value: string): string | null => (value === '' ? null : value)

/** One end of the range; an emptied box means no date on that side. */
function DayBox({
  label,
  value,
  onDay,
}: {
  label: string
  value: string | null
  onDay: (day: string | null) => void
}) {
  return (
    <label className={`${KIT_FLABEL} flex items-center justify-between gap-3 px-2 py-1`}>
      {label}
      <DayInput aria-label={label} value={value ?? ''} onDay={onDay} onEmpty={() => onDay(null)} />
    </label>
  )
}

/** The Dates button's words (the mock): "Any date", or "Jun 1 – today", "Start – Jul 4". */
function datesWords(since: string | null, until: string | null): string {
  if (since === null && until === null) return 'Any date'
  return `${since === null ? 'Start' : formatShortDate(since)} – ${until === null ? 'today' : formatShortDate(until)}`
}

/**
 * One white picker for the date range (the mock's Dates picker): its popover holds From and Through as real
 * date fields and an "Any date" clear. Closes on Escape or a click outside (a click, not a press: a typed day
 * commits on the box's blur, which comes with the press, before the popover unmounts).
 */
function DatesPicker({
  since,
  until,
  onDay,
  onClear,
}: {
  since: string | null
  until: string | null
  onDay: (key: 'since' | 'until', day: string | null) => void
  onClear: () => void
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
  const words = datesWords(since, until)
  return (
    <PopPickerBox look="kit" ref={ref}>
      <PopPickerButton
        look="kit"
        type="button"
        title={`Dates: ${words}`}
        aria-label={`Dates: ${words}`}
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
      >
        {words}
      </PopPickerButton>
      {open && (
        <PopPickerPanel look="dates" data-testid="history-dates-popover">
          <DayBox label="From" value={since} onDay={(day) => onDay('since', day)} />
          <DayBox label="Through" value={until} onDay={(day) => onDay('until', day)} />
          <PopPickerRow
            look="clear"
            type="button"
            onClick={() => {
              onClear()
              setOpen(false)
            }}
          >
            Any date
          </PopPickerRow>
        </PopPickerPanel>
      )}
    </PopPickerBox>
  )
}

/**
 * History's filters (history-1; D49; mock season-history.html): ONE kit toolbar row. The kind switcher (All, then
 * one kind at a time, Rules only with `rules`, counts inside), Who, the Dates picker, the intake runs check, and
 * the search at the right. Every change goes to the URL through `onChange` (`onClear` for several keys in one
 * write); the page is in charge of it.
 */
export function HistoryFilters({
  filters,
  actors,
  kindCounts,
  total,
  canSeeRules,
  counting,
  onChange,
  onClear,
}: {
  filters: Filters
  actors: readonly string[]
  /** Each choice's count as the server counts it (H5); undefined while the read loads. */
  kindCounts: readonly ApiAidHistoryKindCount[] | undefined
  /** All's count; null while the first read loads or after it failed. */
  total: number | null
  canSeeRules: boolean
  /** A filter change is re-reading: the switcher dims. */
  counting: boolean
  onChange: (key: HistoryFilterKey, value: string | null) => void
  onClear: (keys: readonly HistoryFilterKey[]) => void
}) {
  const people =
    filters.actor !== null && !actors.includes(filters.actor) ? [...actors, filters.actor] : actors
  const loading = kindCounts === undefined
  const options = [
    {
      value: 'all',
      label: total === null ? 'All —' : 'All',
      ...(total === null ? {} : { count: total }),
    },
    ...chipKinds(canSeeRules).map((kind) => {
      const count = kindCounts?.find((c) => c.kind === kind)?.operations
      return {
        value: kind,
        label: loading || count === undefined ? `${KIND_LABELS[kind]} —` : KIND_LABELS[kind],
        ...(loading || count === undefined ? {} : { count }),
        title: `Only ${KIND_LABELS[kind].toLowerCase()} operations`,
      }
    }),
  ]
  return (
    <Toolbar
      left={
        <>
          <Segmented
            label="Kind"
            value={filters.kind ?? 'all'}
            options={options}
            {...(counting ? { className: 'opacity-60' } : {})}
            onChange={(value) =>
              onChange('kind', value === 'all' || value === filters.kind ? null : value)
            }
          />
          <ToolbarLabel text="Who">
            {/* Owner ruling 10-09: the white kit picker for every select. */}
            <Picker
              label="Who"
              value={filters.actor ?? ''}
              options={[
                { value: '', label: 'Anyone' },
                ...people.map((actor) => ({ value: actor, label: actorWords(actor) })),
              ]}
              onChange={(actor) => onChange('actor', orNull(actor))}
              className="max-w-[220px]"
            />
          </ToolbarLabel>
          <ToolbarLabel text="Dates" plain>
            <DatesPicker
              since={filters.since}
              until={filters.until}
              onDay={onChange}
              onClear={() => onClear(['since', 'until'])}
            />
          </ToolbarLabel>
          <label
            className={`${KIT_FLABEL.replace('text-muted-foreground', 'text-foreground')} inline-flex items-center gap-1.5`}
            title="Show the nightly intake runs from CampMinder (hidden by default)"
          >
            <Checkbox
              checked={filters.intake}
              onChange={(event) => onChange('intake', event.target.checked ? '1' : null)}
            />
            Intake runs
          </label>
        </>
      }
      right={<SearchBox initial={filters.q} onSearch={(text) => onChange('q', orNull(text))} />}
    />
  )
}
