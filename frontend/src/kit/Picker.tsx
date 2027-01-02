import { Listbox, ListboxButton, ListboxOption, ListboxOptions } from '@headlessui/react'
import { ChevronDown } from 'lucide-react'
import {
  Fragment,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'

import { RowTick } from './Checkbox'
import { holdList, keepClear, placeList } from './listPlace'
import { multiPickerWords, namesOf, type PickerOption, type PinnedRow } from './pickerWords'
import {
  KIT_PICKER,
  KIT_PICKER_FIELD,
  KIT_PICKER_FILL,
  KIT_PICKER_GROUP,
  KIT_PICKER_GROUP_HELD,
  KIT_PICKER_NOTE,
  KIT_PICKER_OPTION,
  KIT_PICKER_OPTIONS,
  KIT_PICKER_OPTIONS_PINNED,
  KIT_PICKER_CHECK,
  KIT_PICKER_PINNED,
  KIT_PICKER_PINNED_LABEL,
  KIT_PICKER_PINNED_ROW,
  KIT_PICKER_SCROLL,
} from './tokens'
import { useHoldEscape } from './useHoldEscape'

interface PickerBase<V extends string | number> {
  /** The control's name ("Program"): the button reads "Program: All" to a test or a screen reader. */
  readonly label: string
  readonly options: ReadonlyArray<PickerOption<V>>
  /** `field` is the editor's 30px, 13.5px face; the default is the toolbar's 26px, 12.5px one. */
  readonly size?: 'control' | 'field'
  /**
   * Fill the column it sits in, cutting the label only past it (owner 10-10: a name picker, household or
   * camper names, in an editor). Without it the picker is compact, sized to what it holds.
   */
  readonly fill?: boolean
  readonly disabled?: boolean
  readonly className?: string
  /** What the button reads while `value` matches no option (an "Add a …" picker that holds nothing). */
  readonly placeholder?: string
}

interface SinglePickerBase<V extends string | number> extends PickerBase<V> {
  readonly value: V
  readonly onChange: (value: V) => void
  /** The button's own words where the picked label would not read right (as PickerMulti). */
  readonly faceText?: string
  /** Open the list from the button's right edge, for a picker at the end of a row. */
  readonly align?: 'end'
}

interface PlainList {
  /** Analytics' session picker: summer's .listbox-button face and a ~10-row list (kit capture; C2 decides). */
  readonly look?: 'analytics'
  /** A muted line under a rule at the foot of the list, not a choice. */
  readonly footnote?: string
  readonly pinned?: never
}

interface PinnedList<V extends string | number> {
  /**
   * Choices kept in view at the foot of the list, under a rule, while the options scroll above them (Forecast's key
   * dates). One can be an option too: it is ticked in both places.
   */
  readonly pinned: ReadonlyArray<PinnedRow<V>>
  readonly look?: never
  readonly footnote?: never
}

type SinglePicker<V extends string | number> = SinglePickerBase<V> & (PlainList | PinnedList<V>)

// Compact like the Season picker (owner 2026-12-22): two pickers share the row with the tabs at 1280.
const ANALYTICS_BUTTON =
  'listbox-button px-2.5 py-2 text-sm leading-5 font-medium disabled:cursor-not-allowed disabled:opacity-50'
const ANALYTICS_LIST_BASE =
  'bg-card text-foreground border-border absolute top-[calc(100%+4px)] z-[70] max-h-[270px] w-max max-w-[320px] min-w-full overflow-auto rounded-[10px] border p-1 shadow-lg transition duration-200 ease-out focus:outline-none data-[closed]:-translate-y-1 data-[closed]:opacity-0'
/**
 * A `held` list shows every row it can: staff tick several. Its rows alone set its width: the button grows with each
 * tick, and a list as wide as it would move under the pointer.
 */
const HELD_LIST = ANALYTICS_LIST_BASE.replace(
  'max-h-[270px]',
  'flex max-h-[min(620px,calc(100vh-150px))] flex-col'
)
  .replace('overflow-auto', 'overflow-hidden')
  .replace('min-w-full ', '')
const ANALYTICS_LIST = `${ANALYTICS_LIST_BASE} left-0`
const ANALYTICS_LIST_END = `${ANALYTICS_LIST_BASE} right-0`

/** A choice in a labelled row: an option in a column of its own. */
const PINNED_CHOICE = `${KIT_PICKER_OPTION} text-foreground w-[76px] flex-none`

/** Where a row's box stands: the row's left padding leaves it the room. */
const TICK = 'absolute left-1'

function faceOf(size: PickerBase<string>['size'], fill: boolean | undefined): string {
  if (fill !== true) return size === 'field' ? KIT_PICKER_FIELD : KIT_PICKER
  return `${size === 'field' ? KIT_PICKER_FIELD : KIT_PICKER_FILL} w-full min-w-0 justify-between`
}

function wrapOf(fill: boolean | undefined, className: string | undefined): string {
  return `relative ${fill === true ? 'flex w-full min-w-0' : 'inline-flex'} ${className ?? ''}`
}

/** The list's class; at the end of a row it opens from the button's right edge. */
function listOf(look: 'analytics' | undefined, align: 'end' | undefined, pinned: boolean): string {
  if (look === 'analytics') return align === 'end' ? ANALYTICS_LIST_END : ANALYTICS_LIST
  const list = pinned ? KIT_PICKER_OPTIONS_PINNED : KIT_PICKER_OPTIONS
  return align === 'end' ? list.replace('left-0', 'right-0') : list
}

/** The part that scrolls beside pinned choices: twelve rows, or what a low window leaves, but never under four. */
const SCROLL_MOST = 312
const SCROLL_LEAST = 104
const WINDOW_MARGIN = 12

/**
 * As the list opens: the part that scrolls takes the height the window has left over the pinned choices, so they are in
 * view, and has the picked option in its middle (Headless only brings it to the edge).
 */
function settleScroller(scroller: HTMLDivElement | null): void {
  if (!scroller) return
  const below = (scroller.nextElementSibling as HTMLElement | null)?.offsetHeight ?? 0
  const room = window.innerHeight - scroller.getBoundingClientRect().top - below - WINDOW_MARGIN
  scroller.style.maxHeight = `${String(Math.max(SCROLL_LEAST, Math.min(SCROLL_MOST, Math.floor(room))))}px`
  const picked = scroller.querySelector<HTMLElement>('[aria-selected="true"]')
  if (picked) {
    scroller.scrollTop = picked.offsetTop - (scroller.clientHeight - picked.offsetHeight) / 2
  }
}

function optionLook({ level, muted }: Pick<PickerOption<string>, 'level' | 'muted'>): string {
  const look = level === 'heading' ? `${KIT_PICKER_OPTION} font-bold` : KIT_PICKER_OPTION
  return muted === true ? `${look} text-muted-foreground` : look
}

/** The options, with a heading wherever the group changes. */
function OptionList<V extends string | number>({
  options,
  render,
  heading: headingClass = KIT_PICKER_GROUP,
}: {
  options: ReadonlyArray<PickerOption<V>>
  render: (option: PickerOption<V>) => ReactNode
  heading?: string
}) {
  return options.map((option, index) => {
    const heading = option.group !== undefined && option.group !== options[index - 1]?.group
    return (
      <Fragment key={String(option.value)}>
        {heading && (
          <div className={headingClass} role="presentation">
            {option.group}
          </div>
        )}
        {render(option)}
        {option.note !== undefined && (
          <div className={KIT_PICKER_NOTE} role="presentation">
            {option.note}
          </div>
        )}
      </Fragment>
    )
  })
}

/** `useHoldEscape`, where the button's render prop says whether the list is open. */
function HoldEscape({ open }: { open: boolean }) {
  useHoldEscape(open)
  return null
}

function Face({
  shown,
  title,
  label,
  className,
  onClose,
}: {
  shown: string
  title: string
  label: string
  className: string
  onClose?: () => void
}) {
  return (
    <ListboxButton className={className} title={title} aria-label={`${label}: ${shown}`}>
      {({ open }) => (
        <>
          <HoldEscape open={open} />
          {onClose && <OnClose open={open} onClose={onClose} />}
          <span className="min-w-0 truncate">{shown}</span>
          <ChevronDown className="text-muted-foreground h-3.5 w-3.5 flex-none" aria-hidden />
        </>
      )}
    </ListboxButton>
  )
}

/**
 * The white stylized picker (design-language §3; kit CF.picker): every select in Camperships. A
 * Headless UI Listbox in the kit's dress, with the picked label as its title so a cut label reads
 * whole, group headings, and a ✓ on the picked option.
 */
export function Picker<V extends string | number>({
  label,
  value,
  options,
  onChange,
  size,
  fill,
  disabled,
  className,
  placeholder,
  look,
  faceText,
  align,
  footnote,
  pinned,
}: SinglePicker<V>) {
  const picked = [...options, ...(pinned ?? []).flatMap((row) => row.choices)].find(
    (o) => o.value === value
  )
  const shown = faceText ?? picked?.label ?? placeholder ?? String(value)
  const renderOption = (option: PickerOption<V>, place?: string) => (
    <ListboxOption
      value={option.value}
      disabled={option.disabled ?? false}
      className={place ?? optionLook(option)}
      style={option.level === 'indent' ? { paddingLeft: 34 } : undefined}
      {...(option.title === undefined ? {} : { title: option.title })}
      {...(place === undefined ? {} : { 'aria-label': option.label })}
    >
      {({ selected }) => (
        <>
          {selected && (
            <span className={KIT_PICKER_CHECK} aria-hidden>
              ✓
            </span>
          )}
          {place === undefined ? option.label : (option.short ?? option.label)}
          {option.count !== undefined && (
            <span className="text-muted-foreground ml-auto pl-6 text-[11px] font-normal tabular-nums">
              {option.count}
            </span>
          )}
        </>
      )}
    </ListboxOption>
  )
  return (
    <Listbox value={value} onChange={onChange} disabled={disabled ?? false}>
      <div className={wrapOf(fill, className)}>
        <Face
          shown={shown}
          title={picked?.title ?? shown}
          label={label}
          className={look === 'analytics' ? ANALYTICS_BUTTON : faceOf(size, fill)}
        />
        <ListboxOptions
          transition
          // The pinned list takes its height from its own part that scrolls (`settleScroller`)
          {...(pinned === undefined ? { ref: placeList } : {})}
          className={listOf(look, align, pinned !== undefined)}
        >
          {pinned === undefined ? (
            <OptionList options={options} render={(option) => renderOption(option)} />
          ) : (
            <>
              {options.length > 0 && (
                <div ref={settleScroller} className={KIT_PICKER_SCROLL} role="presentation">
                  <OptionList
                    options={options}
                    render={(option) => renderOption(option)}
                    heading={KIT_PICKER_GROUP_HELD}
                  />
                </div>
              )}
              <div className={KIT_PICKER_PINNED} role="presentation">
                {pinned.map((row) =>
                  row.label === undefined ? (
                    <OptionList
                      key={row.choices[0]?.value}
                      options={row.choices}
                      render={(option) => renderOption(option)}
                    />
                  ) : (
                    <div key={row.label} className={KIT_PICKER_PINNED_ROW} role="presentation">
                      <span className={KIT_PICKER_PINNED_LABEL}>{row.label}</span>
                      {row.choices.map((option) => (
                        <Fragment key={option.value}>
                          {renderOption(option, PINNED_CHOICE)}
                        </Fragment>
                      ))}
                    </div>
                  )
                )}
              </div>
            </>
          )}
          {footnote !== undefined && (
            <>
              <div className="border-border mx-1 my-[3px] border-t" role="presentation" />
              <div className={KIT_PICKER_NOTE} role="presentation">
                {footnote}
              </div>
            </>
          )}
        </ListboxOptions>
      </div>
    </Listbox>
  )
}

/**
 * How long nothing is clicked in an open `held` list before its ticks are read (owner, 2027-01-01: 3 or 5 seconds).
 * Several ticks are one change of the page, not one each: a change is up to 7 requests.
 */
const HELD_PAUSE_MS = 3000

/** A multi picker whose ticks are read together, not one by one (Analytics' session picker). */
export interface HeldTicks<V extends string | number> {
  /** What the button reads while the list is open and the ticks are not read yet. */
  readonly face: (values: readonly V[]) => string
  /** Whether the page shows these ticks already, where the same ones can stand for two picks; else `values` says. */
  readonly shows?: (values: readonly V[]) => boolean
  /** Read every tick as it is clicked: for a list that only filters what the page already holds (Campers). */
  readonly atOnce?: true
}

/** A row's name keeps the room it needs ticked (semibold), so the list doesn't change width under the pointer. */
const STEADY =
  'after:invisible after:block after:h-0 after:overflow-hidden after:font-semibold after:content-[attr(data-label)]'

/** Says the list has closed, from the button, where Headless says whether it is open. */
function OnClose({ open, onClose }: { open: boolean; onClose: () => void }) {
  const was = useRef(false)
  useEffect(() => {
    if (was.current && !open) onClose()
    was.current = open
  }, [open, onClose])
  return null
}

/**
 * `PickerMulti` with `held`: every row ticks, a row that `covers` others ticks them all or clears them. The ticks are
 * read when the list closes, or after `HELD_PAUSE_MS` with no click in the open one, and only if they are another set than
 * was read last. Esc drops those not read yet. With nothing ticked, what was picked stays. Gone from the page with its
 * list open, it reads nothing: give it a `key` where a page it outlives should end the pause. With `atOnce` each click is
 * read as it comes, and nothing waits.
 */
function HeldPickerMulti<V extends string | number>({
  label,
  values,
  options,
  faceText,
  onChange,
  held,
  look,
  align,
  footnote,
  size,
  disabled,
  className,
}: PickerBase<V> & {
  readonly values: readonly V[]
  readonly faceText?: string
  readonly onChange: (values: V[]) => void
  readonly held: HeldTicks<V>
  readonly look?: 'analytics'
  readonly align?: 'end'
  readonly footnote?: string
}) {
  const [ticks, setTicks] = useState<readonly V[] | null>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLElement>(null)
  const place = useCallback((element: HTMLElement | null) => {
    list.current = element
    holdList(element, wrap.current)
  }, [])
  const dropped = useRef(false)
  const lastUsed = useRef(0)
  const used = () => {
    lastUsed.current = Date.now()
  }
  // What this opening asked for last: the page can still be on its way there
  const asked = useRef<readonly V[] | null>(null)
  const now = ticks ?? values
  const none = ticks?.length === 0
  const rowsOf = (option: PickerOption<V>) => option.covers ?? [option.value]
  const isOn = (option: PickerOption<V>) => rowsOf(option).every((v) => now.includes(v))
  const isPart = (option: PickerOption<V>) => rowsOf(option).some((v) => now.includes(v))

  const atOnce = held.atOnce === true
  const toggle = (next: readonly V[]) => {
    const option = options.find((o) => isOn(o) !== next.includes(o.value))
    if (!option) return
    // An Esc pressed on the closed button drops nothing: only one after the ticks does
    dropped.current = false
    used()
    const own = rowsOf(option)
    const without = now.filter((v) => !own.includes(v))
    const after = isOn(option) ? without : [...without, ...own]
    // In the options' order, so the order of ticking never shows
    const ticked = options.map((o) => o.value).filter((v) => after.includes(v))
    setTicks(ticked)
    if (atOnce) read(ticked)
  }
  const read = (picked: readonly V[]) => {
    if (picked.length === 0) return
    const same = (last: readonly V[]) =>
      picked.length === last.length && picked.every((v) => last.includes(v))
    const shown = asked.current ? same(asked.current) : (held.shows?.(picked) ?? same(values))
    if (shown) return
    asked.current = picked
    onChange([...picked])
  }
  const readAfterPause = useEffectEvent(read)
  useEffect(() => {
    if (ticks === null || atOnce) return
    let timer: number
    const wait = (ms: number) => {
      timer = window.setTimeout(() => {
        const left = lastUsed.current + HELD_PAUSE_MS - Date.now()
        if (left > 0) wait(left)
        else readAfterPause(ticks)
      }, ms)
    }
    wait(HELD_PAUSE_MS)
    return () => window.clearTimeout(timer)
  }, [ticks, atOnce])
  const onClose = () => {
    if (ticks !== null && !dropped.current) read(ticks)
    dropped.current = false
    asked.current = null
    setTicks(null)
  }
  // What the page shows can move the button while the list is open
  useLayoutEffect(() => keepClear(list.current, wrap.current))
  useEffect(() => {
    const again = () => holdList(list.current, wrap.current)
    window.addEventListener('resize', again)
    return () => window.removeEventListener('resize', again)
  }, [])
  // With nothing ticked the button reads what closing now leaves
  const shown = ticks === null || none ? (faceText ?? held.face(values)) : held.face(ticks)

  return (
    <Listbox
      value={options.filter(isOn).map((o) => o.value)}
      onChange={toggle}
      disabled={disabled ?? false}
      multiple
    >
      <div
        ref={wrap}
        className={wrapOf(false, className)}
        // A press too: the page must not change between it and its click
        onPointerDownCapture={used}
        onKeyDownCapture={(e) => {
          used()
          if (e.key === 'Escape') dropped.current = true
        }}
      >
        <Face
          shown={shown}
          title={
            namesOf(
              none ? values : now,
              options.filter((o) => o.covers === undefined)
            ) || shown
          }
          label={label}
          className={look === 'analytics' ? ANALYTICS_BUTTON : faceOf(size, false)}
          onClose={onClose}
        />
        <ListboxOptions
          ref={place}
          portal
          transition
          className={`${HELD_LIST} ${align === 'end' ? 'right-0' : 'left-0'}`}
        >
          <div className="min-h-0 flex-1 overflow-auto" role="presentation" onScroll={used}>
            <OptionList
              options={options}
              render={(option) => {
                const on = isOn(option)
                const part = !on && isPart(option)
                const indent = option.level === 'indent'
                return (
                  <ListboxOption
                    value={option.value}
                    className={`${KIT_PICKER_OPTION} ${option.level === 'heading' ? 'font-bold' : ''}`}
                    style={{ paddingLeft: indent ? 40 : 24 }}
                  >
                    <RowTick
                      on={on}
                      part={part}
                      className={TICK}
                      style={{ left: indent ? 22 : 6 }}
                    />
                    <span className={STEADY} data-label={option.label}>
                      {option.label}
                    </span>
                    {option.count !== undefined && (
                      <span className="text-muted-foreground pl-1 text-[11px] font-normal tabular-nums">
                        {option.count}
                      </span>
                    )}
                  </ListboxOption>
                )
              }}
            />
          </div>
          {footnote !== undefined && (
            <div className={KIT_PICKER_NOTE} role="presentation">
              {footnote}
            </div>
          )}
        </ListboxOptions>
      </div>
    </Listbox>
  )
}

/**
 * The same white picker, multi-choice (rev1 2026-10-09: "the funds reporting group picker needs to
 * support multi select"): a checkbox per option, the popover staying open while staff check
 * several, and every picked name in the button's title.
 */
export function PickerMulti<V extends string | number>(
  props: PickerBase<V> & {
    readonly values: readonly V[]
    /** The button's own words ("Columns · 5") where the picks' names or count would not read right. */
    readonly faceText?: string
    readonly onChange: (values: V[]) => void
  } & (
      | {
          /** The plural for the count ("groups"). */
          readonly noun: string
          /** What nothing picked reads ("Needs a group"). */
          readonly none: string
          readonly held?: never
        }
      | {
          /** Read the ticks together, when the list closes or rests (Analytics' session picker), or each `atOnce`. */
          readonly held: HeldTicks<V>
          /** Analytics' own button; without it the toolbar's white one. */
          readonly look?: 'analytics'
          /** Open the list from the button's right edge, for a picker at the end of a row. */
          readonly align?: 'end'
          /** A muted line at the foot of the list, not a choice. */
          readonly footnote?: string
        }
    )
) {
  if (props.held !== undefined) return <HeldPickerMulti {...props} />
  const {
    label,
    values,
    options,
    noun,
    none,
    faceText,
    onChange,
    size,
    fill,
    disabled,
    className,
  } = props
  const shown = faceText ?? multiPickerWords(values, options, noun, none)
  const title = values.length === 0 ? none : namesOf(values, options)
  return (
    <Listbox value={[...values]} onChange={onChange} disabled={disabled ?? false} multiple>
      <div className={wrapOf(fill, className)}>
        <Face shown={shown} title={title} label={label} className={faceOf(size, fill)} />
        <ListboxOptions transition className={KIT_PICKER_OPTIONS}>
          <OptionList
            options={options}
            render={(option) => (
              <ListboxOption
                value={option.value}
                disabled={option.disabled ?? false}
                className={KIT_PICKER_OPTION}
              >
                {({ selected }) => (
                  <>
                    <RowTick on={selected} className={TICK} />
                    {option.label}
                  </>
                )}
              </ListboxOption>
            )}
          />
        </ListboxOptions>
      </div>
    </Listbox>
  )
}
