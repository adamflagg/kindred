import { Tent } from 'lucide-react'
import { useState } from 'react'

import { FigureCards, FoldCard, SwatchLegend } from '../Cards'
import { CopyButton, CsvButton } from '../CsvButton'
import { Cut } from '../Cut'
import { DataTable, type DataColumn } from '../DataTable'
import { DefinitionNotes, DefRef } from '../DefinitionNotes'
import { Does, Effects } from '../Effects'
import { EditorActions, EditorCheck, EditorField, EditorForm, EditorGrid } from '../EditorLayout'
import { FloatingQueueBadge } from '../FloatingQueueBadge'
import { FoldPanel, FoldToggle } from '../FoldRow'
import { HeroBar, HeroCard, HeroKeys, type HeroSegment } from '../HeroBar'
import { Modal } from '../Modal'
import { Money, MoneyCompact } from '../MoneyText'
import { NameChips, NameWithChip } from '../NameChips'
import { PageHead } from '../PageHead'
import { Pagination } from '../Pagination'
import { Picker, PickerMulti } from '../Picker'
import { CancelMark, IdChip, StatusPill } from '../Pills'
import { RegStatusMark } from '../RegStatusMark'
import { RetiredMark } from '../RetiredMark'
import { RowAction } from '../RowAction'
import { SectionHead } from '../SectionHead'
import { Segmented } from '../Segmented'
import { SessionChip } from '../SessionChip'
import { SortableColumnHeader } from '../SortableColumnHeader'
import { TitleSwitcher } from '../TitleSwitcher'
import { Toolbar, ToolbarLabel, FilterChip } from '../Toolbar'
import { Tooltip } from '../Tooltip'
import type { KitFamily } from './families'
import type { KitEntry } from './types'

// Registry files are data: every specimen is a function that returns an element, with no
// className (the registry sits outside Tailwind's sources) and no network.

interface Person {
  readonly first: string
  readonly last: string
}

const PEOPLE: Person[] = [
  { first: 'Emma', last: 'Johnson' },
  { first: 'Liam', last: 'Garcia' },
  { first: 'Olivia', last: 'Chen' },
]

const COLUMNS: Array<DataColumn<Person>> = [
  { key: 'first', header: 'First', value: (r) => r.first, searchable: true },
  { key: 'last', header: 'Last', value: (r) => r.last, searchable: true },
]

const OPTIONS = [
  { value: 'a', label: 'Session 1' },
  { value: 'b', label: 'Session 2' },
  { value: 'c', label: 'Session 3' },
]

const SEGMENTS: HeroSegment[] = [
  { key: 'done', value: 50, label: 'Done', figure: '50', tone: 'done' },
  { key: 'progress', value: 30, label: 'In progress', figure: '30', tone: 'progress' },
  { key: 'act', value: 20, label: 'Needs a look', figure: '20', tone: 'act' },
]

const noop = () => {}

function ModalSpecimen() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true)
        }}
      >
        Open
      </button>
      <Modal
        isOpen={open}
        onClose={() => {
          setOpen(false)
        }}
        title="Fictional dialog"
      >
        <p>Emma Johnson</p>
      </Modal>
    </>
  )
}

function make(
  id: string,
  family: KitFamily,
  exp: string,
  note: string,
  nearest: string[],
  specimen: KitEntry['specimen']
): KitEntry {
  return { id, family, export: exp, status: 'final', origin: [], nearest, note, specimen }
}

export const entries: KitEntry[] = [
  make(
    'card.fold-card',
    'card',
    'FoldCard',
    'folding card: title, meta, pills, figures, actions',
    [],
    () => (
      <FoldCard
        title="Emma Johnson"
        meta="Fictional household"
        figures={[
          { label: 'Awarded', value: '$1,250' },
          { label: 'Paid', value: '$500' },
        ]}
      />
    )
  ),
  make(
    'tile.figure-cards',
    'tile',
    'FigureCards',
    'grid that lays out N figure cards',
    ['card.fold-card'],
    () => (
      <FigureCards count={2}>
        <FoldCard
          title="Emma Johnson"
          shape="compact"
          figures={[{ label: 'Awarded', value: '$1,250' }]}
        />
        <FoldCard
          title="Liam Garcia"
          shape="compact"
          figures={[{ label: 'Awarded', value: '$900' }]}
        />
      </FigureCards>
    )
  ),
  make(
    'legend.swatch-legend',
    'legend',
    'SwatchLegend',
    'swatch + label legend',
    ['legend.hero-keys'],
    () => (
      <SwatchLegend
        items={[
          { swatch: 'r1', label: 'Round 1' },
          { swatch: 'r2', label: 'Round 2' },
        ]}
      />
    )
  ),
  make(
    'csv.csv-button',
    'csv',
    'CsvButton',
    'Download CSV button, optional menu',
    ['csv.copy-button'],
    () => <CsvButton onDownload={noop} />
  ),
  make(
    'csv.copy-button',
    'csv',
    'CopyButton',
    'the same small button, for tab-separated copy',
    ['csv.csv-button'],
    () => <CopyButton onCopy={noop} />
  ),
  make('cut.cut', 'cut', 'Cut', 'truncates with full text in title', [], () => (
    <Cut text="Emma Johnson and Liam Garcia share a fictional, rather long sentence for the cut." />
  )),
  make('table.data-table', 'table', 'DataTable', "the app's table", [], () => (
    <DataTable
      rows={PEOPLE}
      columns={COLUMNS}
      rowKey={(r) => `${r.first}-${r.last}`}
      csvFilename="specimen"
    />
  )),
  make(
    'note.definition-notes',
    'note',
    'DefinitionNotes',
    'numbered footnotes',
    ['note.def-ref'],
    () => (
      <DefinitionNotes
        notes={[
          { n: 1, text: 'Awarded: the amount decided.' },
          { n: 2, text: 'Paid: the amount posted.' },
        ]}
      />
    )
  ),
  make(
    'note.def-ref',
    'note',
    'DefRef',
    'superscript footnote mark',
    ['note.definition-notes'],
    () => <DefRef n={1} />
  ),
  make(
    'editor.editor-form',
    'editor',
    'EditorForm',
    'editor card with title/side/actions',
    ['editor.editor-grid'],
    () => (
      <EditorForm title="Liam Garcia">
        <EditorField label="School">Hillcrest High</EditorField>
      </EditorForm>
    )
  ),
  make(
    'editor.editor-grid',
    'editor',
    'EditorGrid',
    '2/4/payer column editor grid',
    ['editor.editor-form'],
    () => (
      <EditorGrid columns={4}>
        <EditorField label="School">Hillcrest High</EditorField>
        <EditorField label="Grade">5</EditorField>
      </EditorGrid>
    )
  ),
  make('field.editor-field', 'field', 'EditorField', 'labelled editor field', [], () => (
    <EditorGrid columns={2}>
      <EditorField label="School">Hillcrest High</EditorField>
    </EditorGrid>
  )),
  make('checkbox.editor-check', 'checkbox', 'EditorCheck', 'editor checkbox row', [], () => (
    <EditorGrid columns={2}>
      <EditorCheck id="seed-check" label="Returning" checked={false} onChange={noop}>
        Returning camper
      </EditorCheck>
    </EditorGrid>
  )),
  make(
    'editor.editor-actions',
    'editor',
    'EditorActions',
    'editor footer actions with reason',
    [],
    () => (
      <EditorActions reason="Fictional reason">
        <button type="button">Save</button>
      </EditorActions>
    )
  ),
  make('note.does', 'note', 'Does', 'callout under a group heading', ['note.effects'], () => (
    <Does lines={['Emma Johnson moves up', 'Liam Garcia stays']} />
  )),
  make(
    'note.effects',
    'note',
    'Effects',
    'effect list: ok, hand, warn, info',
    ['note.does'],
    () => (
      <Effects
        items={[
          { sym: 'ok', text: 'Posted' },
          { sym: 'hand', text: 'Left for a person' },
          { sym: 'warn', text: 'Needs a look' },
          { sym: 'info', text: 'A plain fact' },
        ]}
      />
    )
  ),
  make(
    'popover.floating-queue-badge',
    'popover',
    'FloatingQueueBadge',
    'floating queue badge and panel',
    [],
    () => (
      <FloatingQueueBadge
        items={PEOPLE}
        sortKey={(p) => [p.last, p.first]}
        getSearchText={(p) => `${p.first} ${p.last}`}
        renderList={(visible) => (
          <ul>
            {visible.map((p) => (
              <li key={`${p.first}-${p.last}`}>
                {p.first} {p.last}
              </li>
            ))}
          </ul>
        )}
        label="Unplaced"
        noun="families"
        cardSelector="[data-family-card]"
        emptyState={<p>Everyone has a cabin.</p>}
        isExpanded={false}
        onToggle={noop}
        onClose={noop}
      />
    )
  ),
  make(
    'table.fold-toggle',
    'table',
    'FoldToggle',
    'fold line caret + bold label',
    ['table.fold-panel'],
    () => (
      <FoldToggle open={false} onToggle={noop}>
        Emma Johnson
      </FoldToggle>
    )
  ),
  make(
    'table.fold-panel',
    'table',
    'FoldPanel',
    "fold line's detail row",
    ['table.fold-toggle'],
    () => (
      <table>
        <tbody>
          <FoldPanel span={3}>Fictional detail</FoldPanel>
        </tbody>
      </table>
    )
  ),
  make('hero.hero-bar', 'hero', 'HeroBar', 'segmented hero bar', ['hero.hero-card'], () => (
    <HeroBar segments={SEGMENTS} />
  )),
  make(
    'legend.hero-keys',
    'legend',
    'HeroKeys',
    "the hero bar's legend",
    ['legend.swatch-legend'],
    () => <HeroKeys segments={SEGMENTS} />
  ),
  make('hero.hero-card', 'hero', 'HeroCard', 'hero card with figure', ['hero.hero-bar'], () => (
    <HeroCard
      title="Emma Johnson"
      description="Fictional household"
      figure="3"
      figureLabel="helped"
    >
      <HeroBar segments={SEGMENTS} />
    </HeroCard>
  )),
  make('dialog.modal', 'dialog', 'Modal', 'the kit dialog', [], () => <ModalSpecimen />),
  make('type.money', 'type', 'Money', 'money figure', ['type.money-compact'], () => (
    <Money value={1250} />
  )),
  make('type.money-compact', 'type', 'MoneyCompact', 'compact money figure', ['type.money'], () => (
    <MoneyCompact value={125000} />
  )),
  make('chip.name-chips', 'chip', 'NameChips', 'fitted name chips', ['chip.name-with-chip'], () => (
    <NameChips
      chips={[
        { key: 'emma', label: 'Emma Johnson', title: 'Emma Johnson' },
        { key: 'liam', label: 'Liam Garcia', title: 'Liam Garcia' },
      ]}
      total={3}
    />
  )),
  make(
    'chip.name-with-chip',
    'chip',
    'NameWithChip',
    'name with trailing chip',
    ['chip.name-chips'],
    () => <NameWithChip name="Olivia Chen" chip={<IdChip id={1000002} />} />
  ),
  make(
    'page-head.page-head',
    'page-head',
    'PageHead',
    'page band + tabs head',
    ['page-head.section-head'],
    () => <PageHead band="Fictional band" />
  ),
  make('table.pagination', 'table', 'Pagination', 'pager with page-size select', [], () => (
    <Pagination
      page={1}
      perPage={25}
      total={60}
      perPageOptions={[25, 50]}
      onPageChange={noop}
      onPerPageChange={noop}
    />
  )),
  make(
    'picker.picker',
    'picker',
    'Picker',
    'the kit select',
    ['picker.picker-multi', 'page-head.title-switcher'],
    () => <Picker label="Session" value="a" options={OPTIONS} onChange={noop} />
  ),
  make('picker.picker-multi', 'picker', 'PickerMulti', 'multi select', ['picker.picker'], () => (
    <PickerMulti
      label="Sessions"
      values={['a']}
      options={OPTIONS}
      noun="sessions"
      none="No sessions"
      onChange={noop}
    />
  )),
  make('chip.status-pill', 'chip', 'StatusPill', 'toned status pill', ['chip.session-chip'], () => (
    <StatusPill tone="ok">Enrolled</StatusPill>
  )),
  make('chip.cancel-mark', 'chip', 'CancelMark', 'cancelled glyph', [], () => (
    <CancelMark title="Cancelled" />
  )),
  make('chip.id-chip', 'chip', 'IdChip', 'numeric id chip', [], () => <IdChip id={1000001} />),
  make('chip.reg-status-mark', 'chip', 'RegStatusMark', 'registration status glyph', [], () => (
    <RegStatusMark status="enrolled" title="Enrolled" />
  )),
  make('chip.retired-mark', 'chip', 'RetiredMark', 'retired marker', [], () => (
    <RetiredMark retiredAt="2025-01-15" />
  )),
  make('button.row-action', 'button', 'RowAction', 'table row action button', [], () => (
    <RowAction label="Open" onClick={noop} />
  )),
  make(
    'page-head.section-head',
    'page-head',
    'SectionHead',
    'section heading row',
    ['page-head.page-head'],
    () => <SectionHead title="Households" note={<DefRef n={1} />} description="Fictional summary" />
  ),
  make('switch.segmented', 'switch', 'Segmented', 'segmented switch', [], () => (
    <Segmented label="Show" value="a" options={OPTIONS} onChange={noop} />
  )),
  make('chip.session-chip', 'chip', 'SessionChip', 'session chip', ['chip.status-pill'], () => (
    <SessionChip title="Session 2">Session 2</SessionChip>
  )),
  make(
    'table.sortable-column-header',
    'table',
    'SortableColumnHeader',
    'sortable header',
    [],
    () => (
      <table>
        <thead>
          <tr>
            <SortableColumnHeader label="Family" direction={null} onSort={noop} />
          </tr>
        </thead>
      </table>
    )
  ),
  make(
    'page-head.title-switcher',
    'page-head',
    'TitleSwitcher',
    'page title that is the switcher',
    ['picker.picker'],
    () => (
      <TitleSwitcher
        icon={Tent}
        label="Session 1"
        value="a"
        options={OPTIONS.slice(0, 2)}
        onChange={noop}
      />
    )
  ),
  make('toolbar.toolbar', 'toolbar', 'Toolbar', 'one-row toolbar', [], () => (
    <Toolbar
      left={<Picker label="Session" value="a" options={OPTIONS} onChange={noop} />}
      right={<CsvButton onDownload={noop} />}
    />
  )),
  make(
    'toolbar.toolbar-label',
    'toolbar',
    'ToolbarLabel',
    'labelled toolbar control',
    ['toolbar.toolbar'],
    () => (
      <ToolbarLabel text="Session">
        <Picker label="Session" value="a" options={OPTIONS} onChange={noop} />
      </ToolbarLabel>
    )
  ),
  make(
    'chip.filter-chip',
    'chip',
    'FilterChip',
    'clearable filter chip',
    ['chip.status-pill'],
    () => (
      <FilterChip title="Grade 5 only" onClear={noop}>
        Grade 5
      </FilterChip>
    )
  ),
  make('popover.tooltip', 'popover', 'Tooltip', 'the kit tooltip', [], () => (
    <Tooltip content="Fictional tip">
      <span>Hover me</span>
    </Tooltip>
  )),
]

export const captured: readonly KitFamily[] = []
