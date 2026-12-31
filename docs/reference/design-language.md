# Design language

**The app's design language: one set of parts and one look for Summer, Family Camp, Analytics, admin and Camperships.** It began as the Camperships language, which the owner approved on 2026-10-09 with a mock kit and one final mock per page, and every Camperships screen was rebuilt to it. On 2026-12-10 the owner made it the app's: *same parts and same look* everywhere, built from one kit in `frontend/src/kit/` (see [The app-wide kit](#the-app-wide-kit)).

The rules favour density, one-row toolbars, and grids that read like a sheet. Rules or rows marked *(Camperships)* use Camperships-only kit pieces and apply to Camperships only. Each rule below names the **kit export that implements it**. Use the export. Do not restate its classes by hand.

Paths starting `kit/` are in `frontend/src/kit/`; `shell/` and other paths are relative to `frontend/src/components/camperships/` unless they say otherwise. The tokens live in `kit/tokens.ts`, which re-exports the grid colours from `kit/kitStyles.ts`. The tests next to each primitive pin the numbers quoted here.

**Kit comments cite "design-language §N".** That numbering comes from the original 24-rule working set. This document regroups those rules, as follows:

| Comment cites | Section here |
|---------------|--------------|
| §1 type, §2 density, §19 titles | 1 |
| §5 one row, §6 sentence rows | 2 |
| §3 picker | 3 |
| §4 CSV, §17 no white boxes | 4 |
| §7 cells, §8 rules and headers, §9 one green, §10 totals | 5 |
| §11 chips, §15 household naming | 6 |
| §12 footnotes | 7 |
| §13 truncation | 8 |
| §18 switchers | 9 |
| §23 scroll boxes | 10 |
| §24 editors | 11 |
| §21 shell | 12 |
| §10 in `Cards.tsx` (figure cards) | 13 |
| §14 sessions | 14 |
| §16 explanations, §21 staff words | 15 |

Section 16, Gender identity, came after that working set, so comments cite it by name (design language "Gender identity").

---

## How this relates to "Family Camp Models Summer"

Root `CLAUDE.md` §4 says weekend and Family Camp surfaces model summer. The two rules split the work:

| Concern | Reference | Rule |
|---------|-----------|------|
| The look and the words: type, controls, grids, chips, notes, chrome | This document and `frontend/src/kit/`, for every module | This document |
| Behaviour: data fetching, caching, RBAC, URL shape, error handling | Summer (the bunking board and its hooks), for weekend and Family Camp | `CLAUDE.md` §4 "Family Camp Models Summer" |

Where Camperships deliberately differs from summer, the reason is stated at that rule. The clearest case is the picker's fill (§3).

---

## 0. The rules on one page

| # | Rule | Kit |
|---|------|-----|
| 1 | Cells are 14px and headers 12px. Toolbar controls and their labels are 12.5px | `KIT_TD`, `KIT_TH`, `KIT_FLABEL` |
| 2 | Every toolbar control is 26px tall, and so is every button on a page; a dialog's buttons are 32px. Every other field is 30px at 13.5px. Cells are padded 5px 8px | `KIT_CTL_H`, `KIT_BTN`, `KIT_FIELD`, `TD` |
| 3 | Every select is the white picker. Multi-choice is the same picker with checkboxes. A date is a real date field. A number in a dense row is the 26px number box | `Picker`, `PickerMulti`, `KIT_DATE`, `NumberBox` |
| 4 | Download CSV is the 26px button, last on its row. Copy matches it | `CsvButton`, `CopyButton` |
| 5 | Every toolbar is ONE row that never wraps | `Toolbar`, `DataTable` toolbar slots |
| 6 | No sentence row that comes and goes | `FilterChip`, toolbar status, column `help` |
| 7 | Grids: card-white cells, a rule on every column, headers on one line | `TD`, `TH`, `KIT_RULE`, `KIT_RULE_GROUP` |
| 8 | One green band for every section row and total row. A fact true of every row in view is one band row first in the body | `KIT_BAND`, `KIT_BAND_WARN`, `TFOOT_CELL`, `ROW_TOTAL`, `DataTable bandRow` |
| 9 | Chips are one line, 11.5px/600, in sentence case. A request's origin is one short mark: "added" or "match". A form's source is one mark: "adult aid form" or "CM form" | `StatusPill`, `Chip`, `PILL`, `OriginMark`, `FormSourceMark` |
| 10 | Footnote marks are 0.72em. At most 6 notes, each with its term in bold | `DefRef`, `DefinitionNotes`, `NOTES_CAP`, `notesCap.guard.test.ts` |
| 11 | Every truncated text carries a native `title` | `Cut`, `DataColumn.title` |
| 12 | A switch that picks one thing is the segmented well, in every module. Only the Requests pipeline uses the stage strip | `Segmented`; `REQUEST_STRIP` (`kit/kitStyles.ts`) |
| 13 | A scroll box is a bounded card in the page flow, never sticky to the window | `bounded`, `scrollBox`, `KIT_BOUNDED`, `useFitToViewport` |
| 14 | Editors are wide and short. Dependent choices are shown switched off, never hidden. The card is white on a surface that is not white, and band-tinted on a white one. A checkbox is a field too: one 30px row | `EditorForm` (`onWhite`), `EditorGrid`, `EditorField`, `EditorCheck`, `EditorActions` |
| 15 | Page chrome: the band is 80px, 4px to the tabs, 10px to the toolbar | `PageHead`; *(Camperships)* `AidPageBand`, `AidTabNav` (`shell/`) |
| 16 | Figures sit in figure cards | `FoldCard`, `FigureCards`; `Meter`, `ShareBar` (`kit/Cards.tsx`) |
| 17 | *(Camperships)* Session names use the ruled tiny, short and full forms | `aidSessionName`, `aidTinyName`, `aidCellShortName` |
| 18 | Staff words: "the dashboard", Title Case actions, sentence-case pills, no internal ids | `Does`, `Effects`, `sentenceCase` |
| 19 | Today's one bold element is the hero bar: a 34px segmented bar with its key row, a 16px title and a 24px figure. Only Today uses it | `HeroCard`, `HeroBar`, `HeroKeys`, `KIT_HERO_TITLE`, `KIT_HERO_FIG` |
| 20 | A row's own action is the 20px row button, so the row stays the grid's 30px | `KIT_ROW_BTN`, `RowAction`, `actionColumn` |
| 21 | *(Camperships)* A camper's household in a grid cell is ONE chip that never drops, beside a name that cuts. The chip takes at most 45% of the cell: its label cuts, with the full label in its title. No household is a dashed chip that is not a link | `HouseholdLinkChip` (`kit/NameChips.tsx`), `NameWithChip` (`kit/NameChips.tsx`) |
| 22 | A row an action moved out of the filter stays where it was, opened, until the filter changes. It is never counted | `useKeptRows`, `keepInView`, `DataTable keptKeys` |
| 23 | A fold line opens in place onto a kit table whose rows carry their own actions. Never a modal | `FoldToggle`, `FoldPanel`, `KIT_FOLD_PANEL` |
| 24 | A gender identity split takes its order, groups, names and colours from the kit's tokens, never its own | `GENDER_IDENTITY_ORDER`, `GENDER_IDENTITY_GROUPS`, `genderIdentityColor`, `genderDisplayName` |
| 25 | *(Camperships)* A closed season looks done: every working count 0 ("—" where the season's requests were never recorded), one stone "Closed N" chip, a waiting request reads Closed in stone, the band says "closed, shown as history", and nothing that works is offered | `ClosedChip` (`kit/Pills.tsx`), `STRIP_BADGE_CLOSED` (`kit/kitStyles.ts`), `AidPageBand closed`, the read's `season_done` |
| 26 | A record CampMinder no longer returns is hidden where staff choose and marked where staff read: one warm-grey "Not in CM since <date>" chip, never offered in a picker, except that a picker keeps the selection being viewed, so its value always matches an option. Its CampMinder link becomes a plain "Not in CampMinder" label | `RetiredMark` (`dark` on a dark hero), `NOT_IN_CAMPMINDER` (`kit/words.ts`), `RETIRED_PILL`; `isRetired`, `liveOnly` (`utils/retired.ts`) |
| 27 | A registration's CampMinder status before a session's name is one small mark: ✓ enrolled (forest), WL waitlisted (amber), ✕ cancelled, withdrawn or no longer registered (stone, round). It never cuts; its title says the status in a sentence | `RegStatusMark`, `REG_STATUS_MARK`, `regStatusOf` (`kit/regStatus.ts`) |
| 28 | Words that are read, not scanned (Form intake's On the aid form, Sessions and What to do) wrap inside their column and the row grows. Every other column stays one line and cuts with its title, except three cells of the Requests grid (§8) | `DataColumn.wrap` |
| 29 | A row's fix is its MAIN action: the forest row button, opening in place. "Mark Reviewed" (looked, nothing to do) is the quiet button under it. Two fixes on one row stack, each led by its session tag. Saving the fix clears the row with no second click | `KIT_ROW_BTN_MAIN`, `KIT_ROW_BTN_QUIET`, `KIT_ROW_ACTION_TAG`, `RowActionSpec.tone` / `.tag` |
| 30 | A session line that opens something is a chip button: underlined words and a trailing ›, readable at rest. A tinted chip holds the row's fix (amber: no request; stone: cancelled); a plain one just opens the request | `SessionChip`, `SESSION_CHIP`, `SESSION_CHIP_FIX` |
| 31 | Registration › Day 1's three phase cards are loud: a purple, blue or green gradient, white text, one 36px figure. Its change line is white, and the arrow and sign carry the direction. Only Day 1 uses it; every other page's figures are standard tiles | `LoudCard` |

---

## 1. Type and density

- **Text keeps the app's scale.** Cells are 14/20 (`TABLE` `text-sm`) and card tables 13/19.5 (`KIT_TABLE_CARD`, `KIT_TD_CARD`). Headers are 12px/600 (`KIT_TH`). Card body and section titles are 13.5 (`KIT_BODY`, `KIT_CARD_HEADING`). Meta text is 12/16 (`KIT_SMALL`, `KIT_PMETA`).
- **Only three roles are smaller:** toolbar controls and their labels are 12.5/18 (`KIT_FLABEL`, `ToolbarLabel`; a field's label is 12.5/18 too, §11), chips 11.5/16 600, and notes 11.5/16.
- **Import a role from `kit/tokens.ts`, never a raw `text-*` size.** Every link carries a size: `KIT_LINK` (13.5), `KIT_LINK_SM` (12), `KIT_LINK_CELL` (14) or `KIT_LINK_NAME` (14, a person's name in a list of people: plain ink until pointed at). An unsized link inherits 16px and wraps its row. `KIT_LINK_INLINE` is the one with no size, for a few words inside a sentence or a line that sets its own.
- **One control height.** Every toolbar control is 26px with `box-sizing: border-box` (`KIT_CTL_H`): picker, search, buttons, CSV, the segmented well and date fields. Filter chips are 22px (`KIT_FCHIP`).
- **Every field in the app is one field** (owner, 2026-12-23): a 30px white box at 13.5px. `KIT_FIELD`, `KIT_FIELD_SEARCH`, `KIT_FIELD_AREA`, `KIT_PICKER_FIELD` and `KIT_DATE_FIELD`; see section 11.
- **One cell padding**, 5px 8px, for both table kits (`TD`, `TH` in `kitStyles.ts`; the `TD_*` / `TH_*` report cells in `reportStyles.ts`).
- **Titles are DM Sans 13.5/700.** This covers section, group and table titles (`KIT_CARD_HEADING`, `SectionHead`). On a real `h2`, `h3` or `h4` use `KIT_CARD_HEADING`. Never leave a heading bare.
- **The display serif is for page, dialog and card titles above 14px. A heading of 14px and under is set like the words around it** (owner, 2026-12-23, #2954), in every module. The heading rules in `index.css` do this from the heading's size class, so a small `h2` or `h3` needs no font class. They sit in the base layer: a class on the heading (`font-sans`, `tracking-*`, `text-*`) always wins, at every window width, and none needs `!`. `styles/headings.test.ts` holds both. Two titles above 14px are DM Sans and say so themselves: the hero bar's (`KIT_HERO_TITLE`), and a `SlideInPanel`'s with `sansTitle`.
- Captured, provisional (C1): `TEXT_LOOK` (`kit/textLooks.ts`: the lodging, users and audit-log text-role tokens, moved verbatim, including the audit log's `valueWrap` and `valueClamp`, which the registry files under `cut`). Never use one for new work; new code uses `KIT_OK_INK`, `KIT_AMBER_NOTE`, `KIT_PHEAD`, `KIT_SMALL` and `Cut`. C2 merges them and applies the type scale. `kit/registry/covered-sweep.test.ts` holds each `TEXT_LOOK` key to the files it was captured from, as it does `BUTTON_LOOK`.

## 2. Toolbars: one row, no sentence rows

**Every toolbar is ONE row that never wraps** (`Toolbar`, `kit/Toolbar.tsx`; `KIT_TOOLBAR` is `flex-nowrap`). Left to right:

1. **Lead** (optional): a count line, e.g. "13 lines open · $20,783 camp aid".
2. **Filters:** pickers with `ToolbarLabel`, segmented wells, checkboxes, and removable filter chips.
3. *(the flexible gap)*
4. **Status slot:** the result of the last action. It truncates, with the full words in its title.
5. **Search.**
6. **Action buttons**, in Title Case, ending "…" when they open something.
7. **Download CSV, last.**

- **A page's own header with no card is `KIT_TOOLBAR_PAGE`** (Sync, owner 2026-12-23): the same row at the same size, one line on a laptop, wrapping only in a narrower window.
- **On a `DataTable`, use its slots rather than a sibling `<div>` above the table:** `toolbarLead`, `toolbarAfterGrouping`, `toolbarBeforeSearch`, `toolbarStatus`, `toolbarActions` and `csvMenu`. `toolbarEnd` is the one control allowed after Download CSV (the Ledger lines card's Close).
- **A `ReportTable` heading row** follows the same order: title and a one-line description on the left, and Find · Copy · Download CSV on the right.
- **Page-level actions with no table** go in the tab row's right slot (`AidTabNav right`).
- **If the row would wrap, shorten the words.** Use shorter chip labels, shorter picker labels, or a narrower search (`searchWidth`). Never add a second line.
- **No conditional sentence rows.** Nothing sits between the tab row (or Requests' strip) and the table except the toolbar. Each kind of sentence has a fixed home:

| Sentence | Where it goes |
|----------|---------------|
| A filter that came from a link (`?live=1`, `?household=`, …) | A removable `FilterChip` in the toolbar: a word or two and its count ("Late grant · 2"), with the old sentence as its title. A failed filter is `warn` (amber) |
| Help for a column | The column's `help` (`DataColumn.help`), shown as the header tooltip |
| Help for a chip or badge | The chip's own `title` |
| The result of an action | The toolbar status slot (`toolbarStatus`, `Toolbar status`) |
| What a past as-of date means | The band's as-of pill title (`AidPageBand asOfTitle`) |
| A data caveat that is always true | One muted line under the table, shown only when non-zero |
| A fact repeated elsewhere on screen | Deleted |

A line that **replaces** the table (loading, failed, empty) is allowed. So is a panel that follows a click.

- Captured, provisional (C1): `ToolbarRow`, `ToolbarText`, `ToolbarDivider` and `FilterPill` (`kit/ToolbarParts.tsx`) and `ToolbarSearch` (`kit/ToolbarSearch.tsx`) draw today's toolbar shells, words, dividers, filter pills and search boxes exactly as they looked, one `variant` per look. A toolbar that sits in a card captures only its row; the card around it is `Card`. New code uses `Toolbar`, `ToolbarLabel`, `FilterChip`, `ToolbarStatus` (tones `muted` and `warn`, and `hold` for why a page is held: two short lines, never cut) and `ToolbarLead`.

## 3. Pickers and dates

- **Every select is `Picker`** (`kit/Picker.tsx`), in toolbars and editors alike. It is a Headless UI `Listbox` dressed in `KIT_PICKER*`: card white, a 26px button with a chevron and a light shadow, a white card popover with a 200ms fade, a ✓ on the picked option, and optional group headings (programs under their pool). `size="field"` gives the 30px editor size. **Camperships uses no native `<select>`.** The kit ratchet (`kit/kitRatchet.guard.test.ts`) holds Camperships at zero of both, and the rest of the app to a shrinking baseline.
- **A name picker fills its column; every other picker stays compact.** A picker of household or camper names (Payer Shares' Household, Keep the Other Request's Keep) takes `fill`: it fills its column in the editor and cuts the name only beyond it, with the whole name in its title. Any other picker is sized to what it holds, unless the approved mock draws its box (Cancel reason: a 330px box the picker fills; Forecast's weeks: 284px, so no week is cut). A toolbar picker sized to what it holds stops at 220px; one that fills its box has only the box as its limit.
- **Multi-choice is `PickerMulti`.** Each option has a checkbox, and the popover stays open while staff check. The button names the picks while they fit (about 22 characters) and counts them past that ("2 groups"). The title lists every name (`multiPickerWords`, `kit/pickerWords.ts`).
- **A long list with a few choices staff always want keeps those in view: `Picker` with `pinned`** (owner, 2026-12-27; Forecast's weeks). They stand under a rule at the foot of the list while the options scroll above them, under group headings that stay. A row with a label holds its choices side by side by their `short` names ("Early Reg · Dec 3: Day 1, Week 4"). A choice can be in both parts and is ticked in both. The list opens with the picked option in the middle, and a low window takes its height from the part that scrolls, never from the pinned one.
- **An open list keeps Esc to itself.** The first Esc closes the list, and only the next one reaches the editor or panel under it. Every kit `Listbox` calls `useHoldEscape` (`kit/useHoldEscape.ts`); a popover that isn't a `Listbox` uses `useOverlayEscape`. The Download CSV menu holds it the same way, so the row opened under it stays.
- **A date is `<input type="date">`** dressed as `KIT_DATE` (26px) or `KIT_DATE_FIELD` (30px). Never offer a list of preset dates.
- **A number box in a dense row is `NumberBox`** (`kit/NumberBox.tsx`, `KIT_NUM`): 26px, right-aligned, with commas at rest and a `$` before dollars. A value the page filled in for staff reads in forest ink (`filled`, `KIT_NUM_FILLED`), and the row says where it came from. An editor's number stays a 30px `KIT_FIELD`.
- **A short text in a dense row is `KIT_TEXT`**: the same 26px box, left-aligned (the session names on Manage › Registration). A box that must be filled adds `KIT_FIELD_MISSING`. An editor's text stays a 30px `KIT_FIELD`.
- **A list too long to scan is typed into: `FilterListPicker`** (`kit/ListPicker.tsx`, kindred#2892). Closed, it is the `ListPicker` box. Open, the box takes the typing and the matches are listed underneath: any part of the name, in any case and with or without its accents, plus the other names a choice goes by (`alsoMatch`). The empty choice steps aside while something is typed, so Enter picks a match; `noMatch` says when there is none ("No guest matches"); what was typed is gone when the list closes. The weekend Requests tab's guest, write-in and room pickers use it. A short list stays a `Picker`.
- **Why the fill differs from summer's picker:** summer's `.listbox-button-compact` is page cream. It reads as white only because it floats on a white card header. Camperships controls sit straight on the parchment page, where a cream control disappears. So `Picker` keeps summer's behaviour and shape and takes the card fill (`--card`, one step lighter than the page in dark mode).
- Captured, provisional (C1): `NativeSelect` (`kit/NativeSelect.tsx`: today's native selects, one `look` per dress; `look="field"` is every select that sits beside a field, drawn to match it with `KIT_FIELD_SELECT`), `ListPicker` and its parts (`kit/ListPicker.tsx`: today's `.listbox-*` Listbox pickers), `SearchPanel`, `SearchResults`, `SearchDrop` and `SearchPickList` (`kit/SearchPanel.tsx`: today's type-ahead and search-and-pick lists), `PopPicker` and its parts (`kit/PopPicker.tsx`: today's hand-rolled button-and-popover pickers), and `Picker look="analytics"` (Analytics' two session pickers; compact like the Season picker, with `note`, `footnote` and `align="end"` for the muted lines in a list) draw today's looks, so no page draws them raw. The ratchet still counts every `NativeSelect` and `ListPicker` use as a raw select or Listbox until C2 folds them into `Picker`; new code uses `Picker` or `PickerMulti`.
- Captured, provisional (C1): `formatDateLook` (`kit/dateFormats.ts`: one key per date format, always en-US, on West Coast time; C2 settled the shared ones: "Jun 3, 2026", "Jun 3, 2:05 PM" and "Jun 3, 2026, 2:05 PM", never a leading zero on the hour or an all-number date), `formatDayRange` and `formatPrintStamp`. Never use one for new work; new code prints a date with `formatShortDate`, `formatLongDate`, `formatCampDateTime` ("Apr 9, 4:05 PM") or `formatCampTime` ("4:05 PM") (`kit/dates.ts`), reading a stored moment's day with `campDay` first. C2 merges them. The ratchet counts each raw date call and each date-fns `format` import (`rawDateFormat`), and `kit/registry/covered-sweep.test.ts` holds each captured key to the files it was captured from.

## 4. Buttons and Download CSV

- **One set of buttons, on every page (owner, 2026-12-23): 26px, 12.5/600, radius 8, and Title Case.** `KIT_BTN` is the green main action and `KIT_BTN2` the white second one. An icon inside is 14px, sized by the button.
- **The same buttons are taller in a dialog: 32px at 13.5px.** The call site doesn't choose: `Modal` and `DialogFrame` mark themselves `data-kit-dialog`, and the tokens read it. A control on a dialog's toolbar stays 26px, beside its pickers and switches: Download CSV, Copy, and `KIT_BTN2_BAR` (Open All, Close All).
- **Red is for deleting, clearing, turning down, stopping something (a run, a lodging unit in use, a person's weekend) or signing out, and nothing else.** `KIT_BTN_DANGER` (solid) when that is the main thing to do (Clear Assignments, Decline), `KIT_BTN_DANGER2` (white, red words) when it is a second choice on a page (Sign Out, Reset to Defaults). `ConfirmPopover` draws the same set. Try Again and Close are never red, an error panel's included.
- **One part of what the main button runs is `KIT_BTN_SOFT`**, the same green, pale (owner, 2026-12-23). On the Sync page solid green is Run Sync, or Run Phase in the header while the switch is on Phase, and nothing else; each Run Phase down the page is soft green. A white button there keeps its colour in its icon: blue (`text-sky-700 dark:text-sky-300`) only reloads what is on screen, and while the server answers the button is off and a `Spinner` stands in the icon's place, in its blue (owner, 2026-12-24); red (`text-red-600 dark:text-red-400`) stops the run.
- **An icon with no words is `KIT_GLYPH_BTN`:** a 26px square with no box of its own, the same on a page and in a dialog. `_ON` while what it turns on is on, `_DANGER` when it deletes or turns down, `_ON_GREEN` on a green head or band, a clear included: red on green can't be read. A spinner inside a filled button takes no `tone`, so it draws in the button's own ink. `KIT_BTN_ICON` is the boxed one, for a season's chevrons.
- **Words that act but aren't a button are links:** `KIT_LINK_SM` (12px) or `KIT_LINK_CELL` (14px), `KIT_LINK_CELL_AMBER` for a count that waits on staff and goes to its list, `KIT_LINK_INLINE` inside a sentence, and `KIT_QUIET_LINK_SM` / `KIT_QUIET_LINK_CELL` in grey for a small action that isn't the point of its line. `KIT_LINK_SM_DANGER` is the red one, for a link that deletes or stops something: Delete on a cabin alias, an area or a role, Deactivate on a lodging unit, and Weekend status's Cancel, beside a green Reinstate. Grey words that open something in place have a dotted line under them, `KIT_QUIET_LINK_SM_DOTTED` ('set by staff').
- **A button that is stretched or placed takes only placement classes** (`w-full`, `flex-1`, a margin) after its token.
- **Download CSV is `CsvButton`**, the same small button on every page and always the **last control on its row**. On a WHITE surface (a dialog, a white card) it is `onWhite`, in the band's green: white on white disappears (owner, 2026-12-22). With `menu`, it becomes a split button with a 22px caret (Requests › Needs an offer › R1: the March File).
- **Copy is `CopyButton`**: the same button at a fixed 80px, so "✓ Copied" doesn't move its neighbours.
- **A row's own action is the row button (rule 20).** Inside a grid cell or on a tiny card (Form intake's Add a Request… and Mark Reviewed, Season's fold-line rows) a 26px button makes its row taller than its neighbours. Use `KIT_ROW_BTN` instead: 20px, border-box, 12/16 600 in forest ink, the household card's Set Cost… grammar, so the row stays 5px · 20px · 5px. `actionColumn` (`kit/RowAction.tsx`) is the column that holds it: no header words, no sort (`DataColumn.sortable` false), no CSV, and an empty cell, never a dash, on a row with nothing to do. A row with two actions (Form intake's Link… · Ignore…) returns both: two row buttons side by side, the cell titled with both. **A row's fix (rule 29, Form intake B4)** passes `tone: 'main'`: the same 20px box, forest-filled. Mark Reviewed passes `tone: 'quiet'` and sits under it, smaller and grey. A row with two fixes tags each with its session (`tag: 'S3'`) and they stack. A click on it is also a click on the row, so the row opens and the editor goes in its detail line (§11: an editor opened from a row takes the whole opened row).
- No white box around a group of controls. The tinted segmented well is the only container allowed. Requests' stage strip is the exception and is card white.
- Captured, provisional (C1): what is left of `BUTTON_LOOK` (`kit/buttonLooks.ts`), in three groups. The season bar (Summer's and Weekend's) keeps its own buttons until its look is picked; the board headers have the green band's (§12, `StepStrip` and `BandButton`). The ✕ on a queued sync stays inside its amber box and always shows (owner, 2026-12-26). The rest are names, fold heads and one-offs that aren't really buttons, such as a camper's name that opens the panel. `CsvButton look="ghostIcon"` is the cabin card's, where only an icon fits. Never use one for new work. `button` is captured, so its provisional count only falls. The ratchet counts each global button class (`globalButtonClass`), and a file whose every `CsvButton` carries a captured look still counts as a CSV bypass. `kit/registry/covered-sweep.test.ts` holds each captured look to the files it was captured from (its registry `origin`), so a new file that picks one fails.

## 5. Grids

- **Cells are card white on every table** (`CELL_BG`, `TABLE_CARD`). They are opaque, so pinned columns hide what scrolls under them. Never tint one page's cells alone.
- **Every column has a light vertical rule** (`KIT_RULE`, already in `TD`, `TH` and the report cells; the first column drops it). The first column of a column group gets the firmer `KIT_RULE_GROUP` (`DIVIDER_BEFORE` on report columns).
- **Headers stay on one line.** Use `nowrapHeaders` on `DataTable`; report headers are `whitespace-nowrap`. A group header spanning columns is centred (`TH_GROUP`). A header that truly cannot fit wraps only when centred, never left-ragged. Shorten it first, moving words to its title or a note.
- **A long time-ordered report table opens on its first rows.** The rest sit behind a link in a ruled bar under the last row (`TABLE_LOOK.report.footBar`), which names the total ("Show all 40 weeks"). Copy and the CSV always hold every row.
- **One green band, `KIT_BAND`, for every row that heads or totals a block.** This covers grid group rows (`GROUP_ROW`, `DataTable` row tone `group`; `GROUP_ROW_BAND` is the same band without its side padding, for a table on another cell grid such as Metrics' drill-down), report heading rows (`ROW_HEADING`), and every total row (`TFOOT_CELL`, `ROW_TOTAL`). The band has a top edge (`KIT_BAND_EDGE`) and bold 13.5 ink on every cell, and keeps the column rules (`KIT_RULE`) after the first cell: a row tone row in `DataTable` is drawn the same way.
- **A block that needs staff** ("No funder yet") uses `KIT_BAND_WARN` (row tone `warn`), not Tailwind yellow, with its own amber top edge (`KIT_BAND_WARN_EDGE`).
- **A page line that needs staff** (Today's "2026 closes Oct 15: …") is `KIT_WARN_LINE`: the same warn band with an amber border all round, its bold lead in `KIT_WARN_INK`.
- **The same line for what blocks** (Check Bunking's "8 campers need bunk assignment") is `KIT_STOP_LINE`: the band in red (`KIT_BAND_STOP`), its bold lead in `KIT_STOP_INK`.
- **An enrolled count that will rise by itself** is `WaitingLine` beside its comparison ("140 waiting for approval, so this will rise"), in the same warn band and ink. The page puts its block in a `WaitingScope`, so the changes against last year turn grey (`useWaiting`); Cancelled keeps its colour. Shown on Today, Overview and Forecast while more than 25 wait (`useWaitingForApproval`).
- **A section caption inside a grid** (Money › Funders' "Outside funders") is `KIT_CAPTION`: `KIT_PHEAD`'s uppercase head at 800, 12px above it.
- **A fact true of every row in view** (Form intake's refused Google read) is `DataTable bandRow`: one full-width tone row first in the body, in every segment. It is not a data row, so the search, the footer's count, the CSV and the highlight never see it, and it stays when the search empties the list. It is the table's own row, not a sentence row above the table (§2).
- **Positive states are forest, not emerald** (`KIT_OK_BG`, `KIT_OK_INK`, `PILL.ok`). Emerald is retired in Camperships.
- **Total rows are bold and in the band.** They stick inside a bounded box, and their label never spills. Use `footerSpan` to span the identity columns. Keep the label short ("16 grants · 3 not counted"), with the full sentence in `footerTitle`. A note about one figure goes in that column's own `footerNote`. Report end rows ("No ZIP on file") are muted italic (`ROW_END`).
- **The opened row stays amber** (`ROW_HIGHLIGHT`, `HIGHLIGHT_EDGE`), and the header fill stays `bg-muted`.
- **A row that opens nothing does nothing on a click and shows no hand** (Money › Funders' section captions, its "+ more" and Not aid heads): `DataTable rowOpens` names the rows that open. ↑/↓ still report every row, and the page steps past these.
- **Two tables that read as one list walk as one list** (Money › To place's camp-aid lines, then its outside grants): ↑/↓ run down the first and on into the second, and one row is open at a time. The page holds the highlight for both; the first table takes `arrowKeys` and `arrowKeysAfter`, the second reports its rows with `onRowOrderChange` and sets no `arrowKeys`. When an action takes the open row off the list, ↓ opens the row that took its place and ↑ the one above.
- **An opened row's line and editor sit on their own layer** (`OPENED_ROW_LAYER`, in `DETAIL_LINE` and the editor row's wrapper). Both are sticky, so each is its own stacking context and a picker opened inside can rise no higher than it. The layer is above the pinned body cells of the rows below and under the held header, so a picker's list never drops behind the next group band. Don't put a sticky wrapper inside an opened row without it.
- **A row an action changed stays in view (rule 22).** After Add a Request… a Needs a look row no longer needs a look. It does not vanish under staff's hand: it stays where it was, opened, so they see what the action did. The page records it with `useKeptRows(scope)`'s `keep(key)` once the save succeeds, draws `keepInView(rows, filter, kept, rowKey)`, and passes the same set to `DataTable keptKeys`. A kept row is display only, as the search's kept row is: the totals, the footer label, a group's count, the checks and the CSV are of the rows that match, so the segment's count and the footer agree. The search still applies to it, except while it is the opened row. It leaves when the scope changes (another segment, view or season) or the page reloads.
- **A fold line opens in place (rule 23).** A line in a ruled table that counts several families (Season › Shown, not counted's "CampMinder aid on no request") opens under itself, as the budget table's pool rows open into their rounds: `FoldToggle` in the line's first cell (the muted caret and the bold label), then, while open, `FoldPanel` as the next row, one cell across the table in the opened row's cream (`KIT_FOLD_PANEL`), holding a `DataTable` with `hideToolbar` whose rows carry their own actions (`actionColumn`). The section's head row keeps Download CSV. Camperships has no drill-down modal.
- **A table inside a white card whose rows sit under green bands** (the household page's Past seasons) is `BandTable` (`kit/BandTable.tsx`). It has the household cards' tight look, headings over ruled groups of columns, `joined` rows that read as one entry, and cells that span columns. Words in a span say why there is no figure ("rounds not recorded"), so a dash never has to. It neither sorts nor searches; a list that does is a `DataTable`.
- **Column headings have their own grey, `KIT_TH_GREY`** (`text-table-head`, `index.css`; owner, 2026-12-27): the muted grey, a little darker in light mode, where that one is 4.3 to 1 on a head's fill and small words need 4.5; in dark mode the two are the same. Every grey head wears it, in the kit's tables and in each `TABLE_LOOK`, and so do a heading's small second line (`KIT_TH_SUB`), its sort button and its footnote mark. So do the lists laid out as a `div` grid (season setup's session columns, Rules' programs and costs). `text-muted-foreground` stays for everything else, the 13px captions over a comparison's two sides (`SidesList`, `BeforeAfter`) among them: they sit on the white card, where it is 5 to 1. **An amber column heading** (its figures are not final yet: Statistics with Include not yet offered on) wears `TH_AMBER` (`text-table-head-amber`), 5 to 1 on the same fill in light mode and the figures' own amber in dark mode; amber anywhere else keeps its ink.
- **A table `DataTable` can't draw uses `TABLE_LOOK.grid`** (`kit/tableLooks.ts`): the kit grid's own cells on a plain `<table>` or grid of `div`s, each column sized to its words. It is for dividers between groups of rows, runs pinned to the top, and thousands of virtual rows: the debug and solver pages' tables. When the box is narrow, one long text column takes what is left (`w-full max-w-0`) so no column is pushed out of view. Every other table is a `DataTable`.
- Captured, provisional (C1): `TABLE_LOOK` (`kit/tableLooks.ts`: one key per hand-drawn table look as it was captured, each holding the class strings its call sites wrote, which keep their own markup) and `TableSortHeader` (`kit/TableSortHeader.tsx`, the Analytics sortable header); new code uses `DataTable`, `ReportTable` or `BandTable`.

## 6. Chips and marks

- **A chip is `StatusPill`** (`kit/Pills.tsx`, `PILL`): 11.5/16 600, fully rounded, **always one line**. In a narrow column it truncates, and its `title` carries the full words. Chips never wrap to two lines.
- **Tones:** `muted`, `ok` (forest), `amber` (needs attention), `red` (blocks), `sky` (informational), `stone` (cancelled, reversed), `purple`, and `line` (outlined).
- **Words are short and in sentence case.** In chips, "CM" stands for CampMinder: `Committed · not in CM`, `✓ in CM · Apr 3`, `split · 2`. Sentences say CampMinder in full.
- **A mark that must never be cut sits before text that may be cut.** For example, a cancellation is `CancelMark` (a muted ⊘ before the name), never a chip at the end of the row.
- **Next-up names are `NameChips`, and after the first they never truncate. They drop.** A name that would be cut is hidden, and a muted "+N" counts everyone not shown (`fitChips`). The first name never drops (owner, 2026-12-23): when it is too long for the cell it cuts, with the full name in its title, so the cell always says who is next. That is the opposite of a status chip, which truncates with a title. A list of names reads wrong when one is half shown.
- **One household chip in a grid cell never drops (rule 21).** Where a row names a camper and the household it belongs to (Form intake's Camper cell), the household is ONE `HouseholdLinkChip` (`kit/NameChips.tsx`): the name-chip dress, ⌂ and the household's label (§6's adults' names), linking to the household. `NameWithChip` lays it out: the name cuts with an ellipsis and keeps whatever the chip leaves, and the cell's title carries both. The chip keeps its own width up to 45% of the cell; past that its label cuts with an ellipsis (the ⌂ stays), and the chip's native title holds the full label, so a long household label never squeezes the camper's name to nothing. A camper CampMinder links to no household gets the dashed, muted "no household" chip, which is not a link and says why in its title.
- **A form's source is `FormSourceMark`** (`kit/Pills.tsx`, words in `FORM_SOURCE_WORDS`, `kit/words.ts`): one outlined `line` chip, "adult aid form" for the Google form adults fill in for Family Camp and Adult Weekends, "CM form" for CampMinder's. Form intake's Form asked marks only the adult aid form (CampMinder rows have always been unmarked), before the words, and an adult-form row then drops the program prefix ("Family Camp 4 · $700"; the title keeps it). The household page's answer sets name both, so a form is named the same way on both pages.
- **A request's origin is `OriginMark`** (`components/camperships/marks/RequestMarks.tsx`, words in `ORIGIN_WORDS`, `marks/words.ts`). "added" (staff made it with Add a Request…) and "match" (the dashboard made it for a match CampMinder posted) are outlined, `line`; one the aid form made has no mark. An amount typed at registration makes no request (owner, 2026-12-25), so nothing marks one. Requests and the household card draw this one mark, and both say the reason in full as **one plain line** (`originReason`), in the opened row and on the card, never only on hover (owner, 2026-12-24). On Requests the mark follows the session's tiny name and never widens the column past its own cap: a name too long to share the line wraps, and the mark goes under it. Form intake's Sessions draws no origin mark (B3, owner 2026-12-08): the line's title says who added a request.
- **A household-level request** shows ⌂ and the household label (`HouseholdLabelText`, `household/HouseholdLabel.tsx`), never "Household request".
- **A record CampMinder no longer returns (rule 26)** keeps its row with `retired_at` stamped (owner ruling OD-08, "the mix"). Where staff **choose** (pickers, dropdowns, search) it is hidden: `liveOnly` or a `retired_at = ""` filter, applied to what is offered and never to a lookup that names a saved row, so a retired session still reads by its name in history. A picker still keeps the selection being viewed even when it is retired, or it would hold a value matching no option: the board's session switcher (`filterSelectableSessions`, `utils/sessionUtils.ts`), the Analytics session picker (`MetricsSessionSelector`) and the weekend switcher (`WeekendRosterPage`). Where staff **read** (a detail page, a history row, a past-season list) it wears `RetiredMark` (`kit/RetiredMark.tsx`): one warm-grey chip, "Not in CM since Nov 3, 2026", the day on camp time, its title saying the record comes back on its own. On a dark hero pass `dark`. The page's CampMinder link becomes the plain label `NOT_IN_CAMPMINDER`, since CampMinder's page for it no longer exists. `isRetired` (`utils/retired.ts`) is the one test for "retired?". Pages outside `/aid` (the camper page header, the weekends list, Staff Analysis) import the same mark (see "The app-wide kit"). The board's camper panel, the camper journey and the Analytics drill-down rows wear no mark (owner, 2026-12-08); the drill-down's CSV keeps the date as a column. The chip uses the short "CM" (owner, 2026-12-08); data headings and the "Not in CampMinder" label spell it out.
- **Household chips** (`HOUSEHOLD_CHIP`) are sky, purple and plain forest (`KIT_OK_BG` / `KIT_OK_INK`) for the first three households, and neutral after. Each household card's stripe matches its chip.

- **A registration's status is `RegStatusMark` (rule 27, `kit/RegStatusMark.tsx`; Form intake B3, owner 2026-12-08).** One 15px square before the session's tiny name: a white ✓ on forest for enrolled, an amber "WL" for waitlisted, a stone round ✕ for cancelled, withdrawn, dismissed or no longer registered. It is a fact, not a chip: no words beside it say the status again. Form intake's Sessions draws one line per session (mark, tiny name, then green "request" or amber "no request"), and shows a waitlisted or cancelled session only when a request is still open on it.
- **There is one pill and one tiny square (C2, owner 2026-12-23), app-wide.** `Chip` (`kit/Chip.tsx`) draws both, by a `shape` and a `tone` (`kit/chipLooks.ts`); `StatusPill` is the same pill. `ChipButton`, `ChipLink` and `ChipTip` (a `Tooltip` trigger) are the same shapes when a chip is pressed, linked or explained on hover.
  - `pill` is the default. `mark` is the tiny square, 10/15 700 with 4px sides: a small word inside a dense row or beside a heading ("Now", a permission, a form field's name). `count` is the round number.
  - `row` is the roomier pill (13/18 600, 10px sides, 26px tall), for a chip on its own at the end of a session's or weekend's two-line row (`LanderRow`'s figures): "3 need a cabin", the campers with no cabin, "14 review". A word beside the name in that row stays `pill`.
  - Camper lists keep larger words with tight padding: `list` for a session or cabin (14/20 500) and `soft` for gender identity (12/16 500). `role` is a role's name on the Users page (13/18 500).
  - The tones are `PILL`'s (red, amber, ok, sky, purple, stone, line) plus orange, teal, indigo and pink for sets that need more colours, `solid` and `inverse`, and the few that sit on a coloured or dark ground. One shade per colour: no lighter or outlined copy of a tone.
  - Still provisional (`kit/registry/chips.tsx`): the three dots, the Audit Log's before/after value (it wraps, so a one-line pill would cut it), and `FreshnessChip` (`kit/FreshnessChip.tsx`, the secondary bar's "synced 2h ago" line).

## 7. Footnotes

- **A mark is `DefRef`:** a `<sup>` at **0.72em**, 500 weight, muted, or a heading's grey in a column heading (`KIT_SUP`). Its `title` carries the note's words.
- **Notes are `DefinitionNotes`** (11.5/16 muted, `KIT_NOTES`), fed from the server registry through `AidDefinitionNotes` (`shell/`). Each note reads **Term:** definition, with the term in bold, in one or two lines.
- Captured, provisional (C1): `DefRef look` (`em80`, `chartTitle`, `onPrimary`, `onForestBand`: today's hand-rolled footnote marks). Never use one for new work; new code uses `DefRef` with no `look`. C2 merges them. The ratchet counts every `<sup>` tag except the kit mark inside `DefRef` (`rawSup`). The captured looks share one counted `<sup>` inside `DefinitionNotes.tsx`, so a new `look` call site does not raise that count; the same `covered-sweep.test.ts` origin check is what stops one.
- **At most 6 notes per page view** (`NOTES_CAP`, `notesOverCap` in `kit/notesCap.ts`). `notesCap.guard.test.ts` holds the cap: it counts each page's server notes (`SURFACES`) plus the notes the page adds itself, and fails above 6. A page that adds its own notes must be listed there. A later table's notes past six fold under the page's own in a `DisclosureSection`, numbered on from them (`AidDefinitionNotes after`), as Year over year's prices notes do. Merge overlapping definitions. Delete notes that restate a header, describe what is visible, or state a data rule rather than a figure. A surface's registry list lives in `bunking/financial_aid/definitions.py` `SURFACES`.
- **No trailing paragraphs after a table**, and no internal ids (D123, RPT-9) in any note, header or label.

## 8. Truncation

**Every text that can truncate carries a native `title` with the full words.** This covers names, families, funders, descriptions, sessions, total labels, the status slot and chips.

- `DataTable` titles a string cell with its own words automatically. Pass `DataColumn.title(row)` when the cell shows a short form ("FC2" titled "Family Camp 2") or rich content.
- Outside a grid cell, wrap the text in `Cut` (`kit/Cut.tsx`, `KIT_CUT`).
- **A name in a series keeps its last letter: `Cut keepLast`** (owner, 2026-12-28). When the last word is one letter, a number or a number plus a letter ("5a"), a name that does not fit is cut before it ("Maple Downst… A", "Maple Downst… B"), so two rooms of one house stay apart. Any other name is cut at its end. The weekend board's card, the rooms in the lodging map's building box and the cabin on the two camper lists use it; `as="h3"` keeps the card's heading. `title={null}` is only for a cut inside a box that carries a fuller title itself, as those rooms do.
- **A nickname is left out only when it repeats the first name** (or the whole name) in other capitals or spaces. One that is the last name is shown like any other, `Bruno "Rook" Rook`: without it staff would not know to call him Rook (owner, 2026-12-28). A place that prints a nickname asks `distinctNickname` (`utils/nickname.ts`), as the camper lists, the request pickers, the side panels and the camper page do. Some still print the stored one: siblings, Today's sign-ups, the waitlist hover card, the friend-group panel and Compare Scenarios.
- A native `title` is allowed under the accessibility policy (§15) and costs nothing. Set it always rather than measuring overflow.

- **A column of sentences wraps (rule 28, `DataColumn.wrap`).** Form intake's On the aid form, Sessions and What to do (B3, owner 2026-12-08: "text wraps instead of truncating") are read, not scanned, so they wrap and the row grows past 30px. A wrapped cell never truncates, so it needs no title for cut words; it may still carry one with the whole sentence. Use it only where the owner approved a mock that wraps: every other column stays one line (§8). Three cells of the Requests grid wrap without it (owner, 2026-12-27: their words are not cut): a session name longer than the Session column, the "incl. match $500" line under R1, and "pending $400" in R3.

## 9. Switchers and the stage strip

- **A switch that picks one thing is `Segmented`, in every module** (`kit/Segmented.tsx`, `KIT_SEG_*`; owner, 2026-12-23, #3800; summer, weekend, Manage and the debug pages included): a 26px tinted well, primary fill on the picked choice, and each count inside its own segment ("All 16"). Labels stay short, so the toolbar keeps one row.
  - `value` is null while nothing is picked. A click on the picked choice is reported too, so a page can let staff take the pick back (Users' groups, the Unplaced list's icons).
  - `wrap` lets it take a second row: a narrow panel, or as many choices as the data has. A toolbar's own switch wraps only on a phone.
  - A choice may lead with an `icon` (`iconTone` is its colour until it is picked), be an icon and its count alone (`iconOnly`, always with a `title`), or be a bold name and its `details` (the receipt's versions).
  - In a flex column, give it a block of its own: the column would stretch it.
- **A filter where several can be ticked is not a switch.** Requests' status and type pills and the weekend Roster tab's needs keep their own look.
- **A choice's second, amber count is `flagged`** (`SegmentedOption.flagged`, `KIT_SEG_FLAG`): the to-link number beside the choice's own count. It draws nothing at 0 and carries its words in a `title`.
- **A count nobody knows is "—", never 0**: pass `count: null` to a `Segmented` choice (`disabled` too, with a `title` that says why, when picking it could show nothing true) or to `ClosedChip`, and put the line that explains it over the figures (`AwardsNotRecorded`; owner, 2026-12-28).
- **Two seasons side by side are a `SeasonPairStrip`** (`kit/SeasonPairStrip.tsx`, rules in `kit/seasonPair.ts`): the segmented well with a white two-page spread and a spine over the two seasons on show, older on the left. A year on screen swaps sides; an earlier year off screen lands on the left page, a later one on the right; at either end the spread nudges 5px and settles (300ms) and the page says why in the toolbar's status slot. A page whose arrow keys reach the same edge nudges it through its `ref` (`SeasonPairStripHandle`).
- **The count-bearing lens strip** (`REQUEST_STRIP`, `kit/kitStyles.ts`) is used **only for a pipeline navigator**: stages that run in order, a lens that narrows every count beside it, and exception badges. Requests' strip is the only one.
- **The test:** if the choices have no order and no second dimension, it is a switcher.
- **Controls never disappear between views.** If a control does not apply in one view, keep it in place rather than dropping it.
- **A closed season's strip (rule 25) counts 0 at every stage and draws no flag.** One stone `ClosedChip` (`kit/Pills.tsx`, `STRIP_BADGE_CLOSED` in `kit/kitStyles.ts`) after the flags counts its Closed requests, so they don't seem to vanish. It is not a link: nothing about a closed season needs opening from the strip. A season whose requests were never recorded (the read's `requests_recorded` false: 2018 to 2024) counts "—" at every stage and in the chip instead, since 0 would be a guess.
- **Jump chips are neither.** Chips that jump within a page (Rules' chapters) are not filters, so neither rule applies.
- Captured, provisional (C1): what is left in `SwitchButton` and `SWITCH_WELL` (`kit/SwitchButton.tsx`): the filters where several can be ticked (`check`, `check-caps`, `well-icon`). New code does not use them.

## 10. Scroll boxes

- **A scroll box is a bounded card in the page's flow** (`DataTable bounded`, `ReportTable bounded`, `KIT_BOUNDED`: 420px at most). It is never `position: fixed`, never sticky to the window, and never sized to fill the window exactly.
- **A viewport-sized box** (`DataTable scrollBox`, `useFitToViewport`) stops 40px short of the window's bottom edge and is never under 420px. That way the first footnote peeks above the fold.
- **A list whose rows open takes the viewport-sized box, not the 420px one** (the Requests grid; Form intake past 14 rows). An editor opened in a row that is already open brings itself into view, and the list moves no further than it must (`camperships/intake/OpenedEditor.tsx`).
- Inside a box, the header sticks to the box's top and the total row to its bottom. **Nothing sticks to the window.** Notes and later tables render below the box, and the page scrolls to them.
- Leave scroll chaining on. Never add `overscroll-behavior: contain`.

## 11. Editors

**Use `EditorForm` / `EditorGrid` / `EditorField` / `EditorActions`** (`kit/EditorLayout.tsx`, tokens `KIT_EDITOR`, `KIT_FORM2`, `KIT_FGRID`, `KIT_EDROW`) for every create or edit popout, panel and dialog.

- **Wide and short.** An editor with more than three fields lays them out in a two-column grid: label · field · label · field.
- **Dependent choices go in the right column**, beside what they depend on (3 : 2, with a dashed rule between).
- **A dependent choice is shown switched off, never hidden**, while its parent is unchecked (`EditorField off`). The editor never changes height.
- **A typed reason or note takes the rest of its row** (`EditorField wide`). **A typed box's caption is a real label** (`EditorField htmlFor`, the box's id), so a click on it focuses the box. A picker's caption never is, because its options inside a label would hand every click back to its button.
- **A checkbox is a field (rule 14).** `EditorCheck` puts its caption in the label column, then the box and its sentence on one 30px row at 13.5px, taking the rest of the row ("Round 1 · ☑ Record CampMinder's $2,200 as Round 1, posted (Mar 9)"). Both the caption and the sentence are its labels. Switched off, it stays on screen, disabled and dimmed. A note that explains the box but is not its label goes in `aside`: muted 12px beside the box on the same row, cut with a title when the row is short (the fund editor's "Pays last · ☑ Doesn't lower our award · Camp awards first; this funder covers the rest."). `wide={false}` keeps the box to one column, so it can sit beside another field (the fund editor's Program group | Pays last row) instead of jumping to a row of its own.
- **Payer Shares draws its own five columns**, Household · Share · %, so the % is never covered (`EditorGrid columns="payer"`, `KIT_FGRID_PAYER`).
- **Inside a `@container` under 40rem, the right column stacks under the fields**, ruled above (`KIT_FORM2`, `KIT_FORM2_SIDE`, `KIT_FORM2_MAIN`). Every household editor's form is such a container. An editor outside a container never stacks.
- **Buttons sit on one row, in Title Case** ("Save Funder", "Back"). The required-field reason or the logged-with-who line sits on that same row (`EditorActions`). Any other sentence goes in the footer row, not a row of its own.
- An editor opened from a row takes the whole opened row.
- **What the editor chooses among, when it is wider than a field, spans the card above the two columns** (`EditorForm lead`): Link… a Response's people, a kit `DataTable` whose row click (or radio) picks one. The fields and the effects keep their 3 : 2 row under it.
- **White on not white, green on white** (owner, 2026-10-10). The editor card is white (`KIT_EDITOR`) wherever it sits on a surface that is not white: the page, an opened row's cream, a popover. On a WHITE surface, inside a white card or table, it takes the band tint: `EditorForm onWhite` (`KIT_EDITOR_ON_WHITE`: `KIT_BAND` and the band's edge colour, `KIT_BAND_BORDER`). That covers every household editor, the household's grant editors (Add a Commitment…, Place on a Camper…) and To place's "Left at family level › Reopen…". It is ONE card: `onWhite` swaps only the colour classes, and `EditorLayout.test.tsx` fails if the two ever differ in anything else. Never draw a second editor card.
- **Season › Rules is a documented exception.** Its section editors keep the grouped single-column layout, so expenses and savings stay together and each help sentence stays visible. Its buttons, error paths included, are the kit's 26px `KIT_BTN` / `KIT_BTN2`; Edit on a section's title line is the 20px `KIT_ROW_BTN`.
- Captured, provisional (C1): `Checkbox` and `Radio` (`kit/Checkbox.tsx`: today's native boxes, one `look` per dress; `className` carries placement only), `ColorSwatchRadio` (the friend-group colour swatches), `TickCheck` and `TickMark` (`kit/Tick.tsx`: the household round ticks) and `Toggle` (`kit/Toggle.tsx`: the config switch) draw today's boxes unchanged, so no page draws a native checkbox or radio. The ratchet's `nativeCheck` holds every file outside the kit at zero; new code uses `EditorCheck` in an editor, and `Checkbox` / `Radio` elsewhere until C2 settles their looks.
- **One field, one label, in every module** (owner, 2026-12-23, #3799; summer, weekend, Manage and the debug pages included). A site appends placement, and `tabular-nums` with `text-right` or `text-center` for figures; it never adds a face of its own (`kit/capture/formsPlacement.guard.test.ts`).
  - `KIT_FIELD` is the box: 30px, card white, 13.5px. It never turns bold inside a bold label, and it dims when it is switched off.
  - `KIT_FIELD_SEARCH` with `KIT_FIELD_GLYPH`, in a `relative` box, is the same field with an icon in front. A search box in a toolbar above a list is `ToolbarSearch`, and a search-and-pick list's box is `SearchPanelInput`.
  - `KIT_FIELD_AREA` is the same field over several lines, as tall as its `rows`. A `<textarea>` never takes `KIT_FIELD`, which would cut it to one line (`kit/capture/fields.callsites.test.ts`).
  - `KIT_FIELD_FRAME` is a picker drawn as a field with its picks inside it as chips (the cabin picker).
  - `KIT_FIELD_LABEL` is the label over or beside a field: 12.5px, semibold, in the text colour. No capitals, no letter spacing, not grey. A label with an icon, a badge or its field beside it adds `flex items-center`. An editor grid's label is the same one, held to one line (`KIT_FGRID_LABEL`: `EditorField`, and a grid-less row such as Reclassify's). A caption that stacks its field adds `flex flex-col gap-[3px]`. What the label is not for: a filter's caption in a toolbar above a list (`ToolbarLabel`, muted, §1), a checkbox's own words, and the unit after a box ("% full"). The one toolbar in the field label is Pipeline Debug's filter row (`ToolbarLabel variant="field"`; owner, 2026-12-26). Its two pickers with long choices are `fill` inside a label that `cuts`, so a long pick is cut only once the row has no room left.
  - States: `KIT_FIELD_MARKS.invalid` and `.blocked` are red and stay red while staff type; `KIT_FIELD_MISSING` is amber, for a field left empty.
- Captured, provisional (C1): the one-offs left in `KIT_FIELD_LOOKS` (`kit/fieldLooks.ts`: sticky notes, the file picker, the bed stepper, the input inside the cabin picker, the split's underline, the Sandbox box) with `KIT_FIELD_MARKS`, `RangeField` (`kit/RangeField.tsx`: the config slider and its readout), the one arrangement left in `KIT_CAPTION_LOOKS` (`kit/captionLooks.ts`: the Sandbox's key and value row) and `KIT_FORM_SECTION` (the lodging forms' section heading). They keep their looks for now; new code does not use them. A toolbar control's caption is `ToolbarText`.

## 12. Page chrome

- **The head is `PageHead`** (`kit/PageHead.tsx`). It holds the band, then 4px, then the tab row. On /aid those are `AidPageBand` and `AidTabNav` (`shell/`). The page root spaces what follows at 10px (`space-y-2.5`). Requests has no tab row: its stage strip sits 12px under the band.
- **A board's head is `SessionHead`** (`kit/SessionHead.tsx`; owner, 2026-12-28), on the Summer and the weekend boards: the same 80px band (`PageBand variant="board"`) with the `TitleSwitcher` and, on the 20px line under it, which scenario is open (`BandPlace`, in the menu's button: a draft's name, or CampMinder in gold) and words to press beside it (`BandWord`, `BandWordLink`). The actions stand at the right end, 4px to the tabs.
  - **Actions done in an order are one joined arrow shape**, `StepStrip` of `Step`s (`kit/StepStrip.tsx`): each has its colour and its icon, and no number, so one can be left out (Optimize, on CampMinder). Gold, white, light blue: Pre-Check, Optimize, Check Bunking.
  - **Actions without an order are `BandButton`s** (`kit/BandActions.tsx`): `sky` only reports, `white` does the work, `red` throws work away and stands behind a `BandRule`, `outline` has nothing to do now but still opens.
  - A step that runs is dimmed. What went wrong with an action is a red line under the band (`alert`), because it can be long. It names the action and says it in plain words ("Pre-Check couldn't run. Try again in a minute."), with a reason only where staff can do something about it; the server's own text goes to the console. Someone who may only read sees where they are, and no buttons.
  - At 1024px it is still one row: only the scenario's name is cut, with the whole name in its tooltip.
- **The band is 80px tall:** a forest-700 → 800 gradient, padding 16px 24px, a 38px icon tile, and a Fraunces 20/28 title with a 14/20 subtitle ending "as of {date} (live)". A past date shows the amber as-of pill, whose title says what the date means. A closed season (older than the prior season: the read's `season_done`, or `useAidSeasonClosed` on Money, Season and Reports, where no such read answers for every role and season) ends it "closed, shown as history" instead (`AidPageBand closed`, rule 25). A page of one household puts its adults, when it has any on file, on a line of their own above that subtitle (`AidPageBand lead`), so its band is taller; several households keep the one line, with a card each below.
- **Two rows of tabs, two looks** (owner, 2026-12-22: "green, then small green on grey"). A page's first row is `PageTab look="pill"` (`kit/PageTab.tsx`, the `KIT_TAB_*` look), in the `rule-row` bar, or in `row` inside a `KIT_TABBAR` that also holds page controls. A row under it is `look="sub"`, small, in the `sub-well` bar inside `sub-rule`: Analytics' pages, and Jotform under Weekend › Setup. Geo Data under Manage has its `sub-well` on its title's line.
- **Tabs may sit on the green band instead, where vertical space matters** (owner, 2026-12-23: "when it makes sense for certain pages, vertical space is important"). It is the allowed second style, not the default: a page takes the standard green tabs under its band unless the row they cost is worth more to it. On the band they are `PageTab look="on-band"` in the `on-band` bar: one white tab, the rest plain, no well behind them, the words always beside the icon. Users and Compare Scenarios use it.
- **A board's figures sit at the free end of its tab row** (owner, 2026-12-26: "Up beside the tabs"), not on a line of their own under it, so the cabins start higher. The row is the `row-figures` bar; after the last tab comes `TabRowFigures` (`kit/TabRowFigures.tsx`), then any switch, then the page's own button. The corner list (`FloatingQueueBadge`) opens below that row, never over it.
  - `TabRowFigure` is one figure with its words, the number in a `<b>`; `small` is a note about the data. `TabRowTodo` is who is still to place, in amber, and opens the board's corner queue (`useQueueOpen`).
  - A note about the data opens the place where it is put right (owner, 2026-12-26): each is a `TabRowNoteLink` in the one small figure, underlined with an arrow, in the note's own grey. Staff who may not open that place read the same notes as plain words with commas between them.
  - The figures get what the tabs leave, and take a second line inside a tab's 40px when they need one. Under 1280px the tabs drop their icons and some padding, on every tab of the page. Before adding a figure, check it at 1280 and 1100 with three-figure counts.
  - The Summer board and the weekend boards use it.
- **A board's tab row stays in view under the green bar** (`StickyNav headerHeight={useAppChromeHeight()}`, `kit/AppNav.tsx`; the Summer session page and the weekend page). While it is held it is a solid band across the whole window with its line along the bottom, and its words stay in the page's column. A `PageTab` clicked in the held row opens at its start, right under the row; Back, a reload and a link that is not a tab scroll nothing. Without `headerHeight` the row scrolls away behind the bar, as on Analytics. What a tab draws with a z-index of its own above 10 goes inside an `isolate` box, or it shows over the held row.
- **A household's tabs fold shut** (`look="fold"`, owner, 2026-12-23): a click on the open one closes it, and its caret says which way it goes. 13.5px at 600 like a card's labels, tinted with a thin green outline when open, with a muted 12px note after the name (`PAGE_TAB_PART.foldMeta`).
- **The jump bar is bold only on the current chip** (owner, 2026-12-23): `PageTab look="jump"` in the `jump` strips of a `jump-bar`, for chips that scroll to a chapter of the same page. The other chips are regular weight, so the bar fits. *(Camperships)* Season › Rules is the only one, and its version note sits in the tab row, right before Approve…, not on the bar. Why the page is held ("Save or cancel the edit first.", "Approve or cancel first.") stays on the bar, which stays in view.
- Page heads — captured, provisional (C1): `PageBand`, `PageBandFrame`, `BandLink`, `BandText`, `BackBand` (`kit/PageBand.tsx`), `PageTitle`, `TitleTrees` (`kit/PageTitle.tsx`), `RecordHero`, `RecordHeroLine`, `RecordHeroFact`, `RecordCardHead` (`kit/RecordHero.tsx`), `PrintFrame` (`kit/PrintFrame.tsx`), `PanelHeadFrame`, `ModalHead`, `UnitHead` (`kit/PanelHead.tsx`); new code uses `PageHead`. `AidPageBand` and `AnalyticsPrintFrame` are module wrappers that keep their own logic.
- App navigation — captured, provisional (C1): `AppBar`, `NavLinkRow`, `NavLinkItem`, `NavMenuTrigger`, `NavMenuHead`, `NAV_MENU_ICON`, `NavMenuCheck`, `NavIconButton`, `SubBar`, `SubBarField`, `SubBarGroup`, `StickyNav`, `PreviewStrip`, `PreviewStripButton` (`kit/AppNav.tsx`); new code uses them until C2 settles a final piece. The menu panels and rows inside the nav are the popover family's.

### Closed seasons (rule 25)

A season older than the prior season N−1 of the configured season N is closed (the server's `aid_season_state`; owner ruling NG-01, 2026-10-28). Its pages show history and offer nothing that works:

- **The reads a closed season's pages work from carry `season_done`**: the Requests grid, Today, Form intake, the household page, Grants › Register and Season › Rules. Pages gate their clicks on it (`canWork && !season_done`), never on a year rule of their own. The server refuses (409) every write to a closed season except the allow-list (`CLOSED_SEASON_OPEN_WRITES` in `api/routers/financial_aid.py`: reported history and recipients, development columns, funding sources, rules, sources, funders, the scenario sandbox and the previews), so a page that forgot would fail loudly, not quietly.
- **Words and tones.** A request still waiting at close reads **Closed**, in `stone` as Cancelled does; Posted, Accepted, Refused by finance and Cancelled keep their own words. Needs attention is empty. Form intake opens on All forms, and CampMinder's aid there is plain ink (amber meant "needs a request").
- **Counts.** The strip and Today's bar count 0 at every stage; the strip adds one `ClosedChip`, and Today's bar is one `mute` segment, "Closed N". No money figure moves.
- **The season picker** (`components/YearSelector.tsx`, app-wide) lists a closed season in muted ink, with a hover title ("2025 is closed: shown as history"). No lock mark (owner ruling 2026-10-29) and no Unlock; it stays selectable.
- **Tabs** are `AidTabNav`, at 14/600. The active tab is primary, counts are at 400, and page-level actions go in the right slot.
- **The page background is plain** (owner, 2026-12-23): the page colour and nothing behind it, no grid, no glow, on every page. Sign-in and the program picker still draw their own soft gradient and mountain line over it.

## 13. Figure cards

**Figures sit in kit cards** (`kit/Cards.tsx`):

- `FoldCard` has ONE header row: a caret and a 13.5/700 title that folds the card, a muted one-line meta, pills, and the figures on the right (a muted label with its footnote mark, then a tabular value). Opened, it shows a kit table flush under a rule. A card that opens nothing has no caret.
- `shape`: the default (full width), `compact` (figures stacked label over value; lay several across with `FigureCards`), and `row` (one line, figures in fixed columns). `band` puts a total card in the green band.
- `Meter` (committed against allocated, amber stripes past 100%; or who paid a price: the camp in `r1`, outside funders in `grants`, and the bare track is the family's part) and `ShareBar` (`kit/Cards.tsx`), `SwatchLegend`, `CountBar` and Today's `HeroBar` are the only bars, with `RankList`'s behind its names and `ChangeBars`' from its middle line. `CountBar` (`kit/CountBar.tsx`) is how far along a pile is (owner, 2026-12-26: "Draw it"): one 16px bar with each part as wide as its count, never narrower than 6px so a last few stay visible, and every count in words under it, a 0 too. A count that is not a part of the pile sits at the right end of that line. It is drawn only from counts that are read, never while they first load or when that read failed. Geo Data's names to match use it, and the names themselves lie open under it. `HeroBar` is Today's alone: one per page, with segments that are links into the slice they count, an optional dashed budget marker, and a one-time reveal that `prefers-reduced-motion` turns off. Its `compact` form (10px, no labels) draws the pool rows under it.
- **A ranking is a `RankList`** (`kit/RankList.tsx`; owner, 2026-12-26, look review 4: "The list says it"): one row a name, largest first, its bar lying behind the words, then the count and the share (a list of a handful, such as Check Bunking's "Impossible by reason", leaves the share out). A long name wraps, so nothing is cut. When the page ranks more than one kind of thing, a `Segmented` over it picks the kind and carries every kind's count, and no box repeats those counts. Beside a map or a chart its column is exactly as tall as its neighbour, whatever the list: the list takes the room between the switch and the Copy and Download CSV buttons and scrolls in it, and the buttons end on the neighbour's bottom edge. Registration › Geographic is the first page with it.
- **What a check found is a `ListCard`** (`kit/CardSurface.tsx`; owner, 2026-12-27, on Check Bunking: a count that is hard to read in light mode): a white card under a tinted strip with the title, a grey line and how many it lists. The colour is the strip's alone, red (`stop`) for what somebody must act on, amber (`warn`) for a look, grey (`plain`) for what only tells; the list stands on the card in full ink. `DisclosureDetails` is the same card where the list folds. **A count is ink and at least as bold as the words round it; only its words may be grey**, and never on `bg-muted`, where grey is under 4.5 to 1 in light mode. `test/weakInk.ts` finds words set too weak, faded or small.
- **What changed between two counts is `ChangeBars`** (`kit/ChangeBars.tsx`; owner, 2026-12-26, look review 4: "Drawn from the middle"): losses run left from a middle line in the change red, gains run right in the change green, every bar on one scale, and the total stands over each side. Each row says both counts and the change; a place only one of the two has is marked New or Gone. What did not change is one line of names under the bars. Each side opens at its first 14 and the line at its first 20, because real lists run to a thousand places; the totals always count the whole list. The page sorts the rows and holds the switches (what is listed, the order). Registration › Geographic with two seasons is the first page with it.
- `BurnUp` (`kit/BurnUp.tsx`, words from `components/camperships/today/burnUpWords.ts`) is the one chart; `WeekCard` (`kit/WeekCard.tsx`) is Today's movement column.
- The registrar hero's bar is five stages, each live request once by its Stage: Needs an offer, Pending approval, Waiting on the family, On hold and Accepted. The strip's four flags (Not reconciled, Duplicates, Session unclear, To reverse) can sit on top of any stage, so they are amber `StatusPill` chips under the keys, each with the strip's own count and opening its list. A flag is never a bar segment, and On hold is never a chip. A segment matches its strip list for requests moving through the normal stages; On hold opens Holds, which can list more.
- Compact money ("$116k") is `formatMoneyCompact` (`kit/money.ts`): the hero's labels and keys, the pool chips and the chart's point labels. Thousands round toward zero, so a figure never shows more than there is, and no surface writes its own k-formatter. Two kit helpers build on it: `formatMoneyFigure` for the week card's figures and changes (exact whole dollars under $10,000, "$2,080", "▲ $60"; compact from there), and `formatMoneyScale` for `BurnUp`'s budget label and axis ticks (millions from $1,000,000, two places toward zero, "$1.11M"). `formatMoneyCompact` itself stays as it is: Rounds & budget's Remaining line relies on it.
- Captured, provisional (C1): `formatDollarsLocale`, `formatSignedDollarsLocale` (the forecast's browser-locale dollars) and `formatRoundDollars` (Today's rounded dollars) in `kit/moneyFormats.ts`, each moved verbatim from its page. Never use one for new work; new code uses `formatMoney` and the `kit/money.ts` helpers. C2 merges them.
- **The standard tile is `StatTile variant="metric"`** (Analytics pages reach it through `MetricCard`): a 14px label, a 24px figure, one line under it. An optional small grey `icon` sits before the label; an icon never gets its own row. Every new figure tile is this one.
- **A result's few figures in a dialog are a `FigureStrip`** of `StripFigure`s (`kit/FigureStrip.tsx`; the solver's results window, owner, 2026-12-26): one tight row on the green band, edge to edge under the title, with no box round a figure. At most four, in short words; it never becomes two rows.
- **A figure on the green band is a `BandFigure`** (`kit/Tiles.tsx`): 20px on the Sessions and Weekends bands, the household band's size (its own is 18px on a phone; owner, 2026-12-23).
- Captured, provisional (C1): `ChartFrame`, `ChartEmpty` (`kit/ChartFrame.tsx`), each exactly as it looked; new code uses `FoldCard`, `FigureCards` and `HeroCard` where they fit, and these exports rather than drawing its own.
- Captured, provisional (C1): `Card`, `CardHead`, `FoldSection`, `PanelBand`, `PanelFold`, `ListFold` (`kit/CardSurface.tsx`), each exactly as it looked; `ListFold` is for a list that asks for nothing (Geo Data's Saved Name Changes); a card or panel surface is a `Card` (its `surface`, `pad` and `tint` name the look), never a raw `card-lodge`. Popovers, dialogs and state boxes keep their own kit pieces.
- **A box of white cards that sits on a white card is `Card surface="paper"`** (`KIT_PAPER`, off-white, rule 14); its sticky head repeats `KIT_PAPER` so cards slide under it.
- **Two columns of cards joined by lines are paired cards** (`kit/PairedCards.tsx`): `PairCard` (`plain`; `attention`, filled amber, asks for something; `watch`, edged amber, asks for a look; `quiet`, greyed, asks for nothing; `lit` while its line is under the pointer), `PairFrame` round several parts of one thing, `PairGhost` for the slim dashed row a line passes through, and `PairTag` for the word on a line (`group`, a split or a merge, is berry). A rename's tag is `neutral`, never blue. The page draws the lines.
  - `more` puts a "…" button on a `PairCard`'s corner, seen with the pointer on the card and always on a `quiet` one. It sits on the card's own face (`--glow-face`), so an amber card shows no white patch. `disabled` switches it off while a save runs.
  - `pointed` rings a card in amber while the pointer is on its item in the side queue, so staff see which card an item means.
  - `drag` takes what the drag library listens with, and `lifted` dims the card being dragged. `drop` marks what may take it: `open` is a dashed green outline, and `over`, where a drop would land, is a green face with a solid one. A press on a card's own button never starts a drag, and still reaches the page (`kit/dragFrom.ts`), so an open menu closes. `DragTag` (`kit/DragTag.tsx`) follows the pointer with the card's name and what a drop would do, amber until something takes it, then green.
- **What is left to do beside the page it belongs to is a side queue** (`kit/SideQueue.tsx`), never a banner over the page.
  - `QueuePanel` has a title, a count that pops when it changes, and a fold button. `QueueItem` is `attention` (amber edge, asks for something), `watch` (dashed, asks for a look, with a `kick` line saying why, and its `kickIcon`) or `quiet` (grey). It has a grip only when it can be dragged, and a `hint` when staff may wonder why it cannot.
  - `QueueSection` is a second, quiet list under the first. `QueueDone` replaces a list with nothing left.
  - Folded, it is `QueueRail`: 56px, one `QueueChip` of two letters per item, and how many wait from `earlier` with their own `earlierIcon` and `earlierTitle`; a click anywhere opens it. The page decides what is on the list and when it is open.

## 14. Sessions and programs

**The session vocabulary has three forms and is owned by `utils/sessionName.ts`** (ruled in #2790; there is no fourth, and every call gives the session's type):

| Form | Example | Use |
|------|---------|-----|
| Tiny | FC1, S2, AG 2, WW | Requests' Session column (`aidTinyName`) |
| Short | Session 2, AG 2 (7-8), Family Camp 2 (no subtitle) | Other one-line cells (`aidSessionName`: tiny for Family Camp, short for the rest) |
| Full | As that year's `camp_sessions` record stores it | Every cell's title, and household headings |

- **The short and tiny names are stored per season** (`camp_sessions.short_name`, `tiny_name`), so every call also gives the season the session belongs to: last year's on a comparison takes last year's year. A session without one reads by the old rule up to 2027 (`utils/sessionNameRule.ts`) and as CampMinder has it from 2028.
- **Two sessions of one season that would print the same both use the next longer form**, tiny then short then full; a name staff gave stays (`utils/namesApart.ts`; `seasonNamer`, and `aidTinyNamer` in Camperships). Never write that check again on a page.
- **Statistics › Session rows** show the full name when it fits on one line, and the short form otherwise (`aidCellShortName`, `reports/SessionNameCell.tsx`).
- **Counselor and Specialist In-Training show as one "SCIT"** in Camperships only (`SCIT`, `components/camperships/sessions/sessionShort.ts`). The app-wide vocabulary is untouched.
- **A Family Camp short form never carries a subtitle**, because themes move between numbers year to year.
- **Several sessions listed together use one order:** `orderSessions` (`utils/sessionOrder.ts`, mirrored by `bunking/session_order.py`). This applies to tables, pickers, CSVs and the Rules card, on whatever subset the page shows.
- **Program words** are the shared family words: At Camp, Quests, Teen Programs, TBM, Family Camp and Adult Weekends, grouped under their pool (`requests/programLabel.ts`, `hooks/camperships/useAidProgramNames.ts`). Never write a program's name by hand.

## 15. Words, explanations and accessibility

- **Staff words:**
  - "the dashboard", never "Kindred";
  - "check" and "Mark Posted", never "tick";
  - Title Case for action buttons, ending "…" when they open something;
  - sentence case for pills and sentences (`sentenceCase`, `kit/words.ts`);
  - CM in chips, CampMinder in sentences;
  - **no internal ids** (D123, RPT-9, O-930-1) in any staff-facing text.
- **Explanations** use `Does` (a callout on its own line: a bold lead, → and the result) and `Effects` (one effect per line). Both live in `kit/Effects.tsx`.
  - Use the symbols ✓ done, ○ left for staff to check by hand, ⚠ needs a look, and → what to do next. Use · as the separator in labels.
  - Never chain clauses with colons.
- **Money** renders through `Money` and `MoneyCompact` (`kit/MoneyText.tsx`), and `ReversedAmount` (`kit/MoneyText.tsx`). Never format a figure by hand. It shows whole dollars (`formatMoney` in words) on screen and in Copy; every sum, comparison and Download CSV keeps the cents, and a total is the exact sum rounded once, never a sum of rounded lines. `Money exact`, `formatExactMoney` and `totalFormat: 'exact-money'` keep the cents where a figure is matched to CampMinder: the Money tabs, Grants, a family's grants and postings, the CampMinder aid column of Form intake and, on Rounds & budget, the CampMinder aid on no request line with the lines it opens onto, Mark Posted's button, and a sentence that says what CampMinder holds or how far apart it is ("CampMinder shows $864.72; short $0.28"). Words that go into a file as text get `formatExactMoney` for the file. Figures shown to be told apart (an old value and its new one, two choices) take `moneyApart`, which keeps the cents when they are all that differs; a line drawn only because there is a gap takes `formatMoneyGap` ("less than $1", never "$0"). Figures drawn as a sum with operators (the household band, `HouseholdTotals`, and a full-cost award's lines on the request card) stay in whole dollars only while those add up; otherwise every figure in the sum is exact (`BandFigure`'s `exact`).
- **Accessibility is opt-out here.** Follow `frontend/CLAUDE.md` § "Accessibility — deliberately minimal": add `aria-label` / `role` only as a test query handle, and add no `sr-only`, `aria-live` or extra keyboard handlers. Native `title` tooltips are the one affordance this guide requires everywhere (§8).


## 16. Gender identity

**Every chart or table that splits by gender identity takes its order, groups, names and colours from `kit/genderIdentity.ts`** (#2898), so a label wears one colour on every page. Analytics adopts these tokens (option 3 below), together with `Segmented` for its Gender picker and `DefinitionNotes` for its notes.

- **Labels** are the ones the API sends (`bunking/gender_identity.py`): CampMinder's Gender Identity options, "self-described" for a write-in and "not given" for no answer at all. `genderDisplayName` capitalises those two for staff ("Self-described", "Not given"). Camperships' own words are unchanged.
- **Order** is `GENDER_IDENTITY_ORDER`, the same as Camperships'. Sort with `sortByIdentityOrder`, never by size.
- **Groups.** A chart with little room (stacked bars, Trends' lines and table, Velocity's lines) folds labels into the five `GENDER_IDENTITY_GROUPS`: Girl/woman, Boy/man, Non-binary, Another identity (`ANOTHER_IDENTITY_MEMBERS`: both transgender labels, Agender, Not listed above, Self-described) and No answer (Prefer not to answer, Not given). `identityGroup` maps a label to its group. A grouped chart says under it what Another identity holds. Donuts, comparison tables, Retention, the drill-down and the CSV list every label.
- **Colours** are named tokens: `GENDER_GIRL_WOMAN`, `GENDER_BOY_MAN`, `GENDER_NON_BINARY`, `GENDER_TRANSGENDER_GIRL_WOMAN`, `GENDER_TRANSGENDER_BOY_MAN`, `GENDER_AGENDER`, `GENDER_NOT_LISTED`, `GENDER_SELF_DESCRIBED` and `GENDER_ANOTHER_IDENTITY`. The two non-answers are greys that change with the theme: `GENDER_PREFER_NOT` and `GENDER_NOT_GIVEN` (`--gender-prefer-not`, `--gender-not-given` in `index.css`). Look a label up with `genderIdentityColor` or `GENDER_IDENTITY_COLOR`. The binary Gender field's F and M wear Girl/woman's and Boy/man's colours.
- **Another identity is hatched** on a bar or swatch (`GENDER_HATCH_IMAGE`, `genderHatched`) and dashed as a line, because it folds several identities.
- **The Gender field** reads "Girls" and "Boys" (`GENDER_FIELD_LABEL`) wherever a chart still reads it: Velocity's split defaults to it, because cabins fill by it.
- **No identity answer.** Analytics counts such a camper by the Gender field (owner ruling 58) and says how many in a visible numbered line under the chart, plus a page-foot note. There is no note when the count is 0. The lines are in `components/metrics/genderIdentityNotes.tsx`.


## Avatars

- Captured, provisional (C1): `Avatar` (`user`, `navBar`, `navMenu`), `InitialTile` (`kit/Avatar.tsx`); new code uses them until C2 settles a final piece.

## Timelines

- Captured, provisional (C1): `TimelineGrid`, `TimelineRail`, `TimelineDot` (`kit/Timeline.tsx`); new code uses them until C2 settles a final piece.
- **A `TimelineGrid` row may carry a control** (`TimelineRow.action`): it draws on its own line under the cabin, left-aligned with the cabin's name, and the cabin wraps instead of truncating. Give it only to a row with no status or "Now" badge.
- **A session across seasons is a `SeasonTimeline`** (`kit/Timeline.tsx`): the same rail, one row per session with its year on the first, the open one boxed, and a dashed-ring row "Not in <year>" where a season has none. The page names the season it is now (`currentSeason`): that row is green and the others are dimmed, and without it no row looks current. The small line breaks between its parts, never inside a date. The rows' flags and badge are kit chips passed in; no blue "was ..." chip marks an older session.

## Session landers

- Captured, provisional (C1): `LanderGroup`, `LanderStatusHead`, `LanderRow` (its `figures` slot), `LanderFigure`, `LanderFigureStrip` (`kit/Lander.tsx`); new code uses them until C2 settles a final piece.

## Key/value rows

- Captured, provisional (C1): `KeyValueRow` (`debug`, `stacked`, `split`), `KeyValueList`, `KeyValueGroup`, `KeyValueBlock` (`kit/KeyValue.tsx`); new code uses them until C2 settles a final piece.

## Disclosures

- Captured, provisional (C1): `DisclosureSection`, `DisclosureButton`, `DisclosureDetails` (`kit/Disclosure.tsx`); new code uses them until C2 settles a final piece.

## Keycaps

- Captured, provisional (C1): `Keycap` (`kit/Keycap.tsx`); new code uses it until C2 settles a final piece. Its `key` look is final: one key in a legend line.

## Split panes

- Captured, provisional (C1): `SplitPane` (`kit/SplitPane.tsx`); new code uses it until C2 settles a final piece.

## Inline pager

- Captured, provisional (C1): `PagerInline` (`kit/PagerInline.tsx`); new code uses `Pagination` unless it needs the inline count-and-chevrons form.

## Charts and legends

- Captured, provisional (C1): `VerticalBarChart`, `VerticalGroupedBarChart`, `VerticalStackedBarChart`, `HorizontalBarChart`, `StackedHorizontalBarChart`, the axis, gridline, hover and tooltip parts of `kit/charts/chartUtils.ts`, `ChartTooltipCard`, the bars in `kit/charts/Bars.tsx` (`TrackBar`, `RatioBar`, `FillMeter`, `DivergingBar`, `SpendMeter`), `ChartLegend`, `KeyRow`, `KeySwatch`, `HeroKeyRow`, `HeroKeyButton` (`kit/Legend.tsx`), and `LegendGuideButton`, `LegendGuideEntry` (`kit/LegendGuide.tsx`); new code uses `SwatchLegend` and `HeroBar`, the final pieces, where they fit.
- Every colour a module hands a chart comes from `kit/charts/chartLook.ts` (`CHART_HUE`, `CHART_INK`, the palettes and tones), held there by the `chartColor` ratchet. Recharts compositions stay module code that reads those values; the kit charts' own default colours are left for C2. Consolidation is C2.

- **Seasons laid over each other are `SeasonTotalChart` and `SeasonWeekChart` with a `SeasonTable` beside them** (`kit/charts/SeasonCharts.tsx`, `SeasonTable.tsx`; owner, 2026-12-26), as Trends > Velocity and Trends > Cancellations share them through `components/velocity/VelocitySeasons.tsx`. The first draws a running total by registration day, or with `gap` how far one season is ahead of another (`upIsBad` where more is worse: more reads red); the second draws this season's weeks as columns and the others as a short line over the same week. There is no card at the pointer: the chart says which day it is on and the table shows that day. A drag across zooms. A day that matters on another season's line is a ring there (`rings`, in the line's colour): one of them has words, which `placeWords` keeps off every line, flag and name, and the page says once what a ring is, after a `SeasonRingKey`.
  - A season's colour goes by how many seasons back it is (`seasonColor`, the `--season-*` tokens in `index.css`), so ticking another season moves no colour. A dash means an earlier season, and is used only where the colour already means a gender.
  - The card's first line is what the chart says, in words: `ChartFrame head="headline"`.

## States (loading, empty, failed)

**Every spinning mark, loading block, query guard, and every line or panel that stands in for a region that is loading, failed or empty, comes from the kit:** `kit/States.tsx` and `kit/QueryGuard.tsx`. The `rawSpinner` ratchet holds raw spinning marks at zero outside them.

- **Loading, empty and failed are each ONE look, large and centred, in every module** (owner, 2026-12-23, #3801). The page brings its own icon, words and button.
  - `LoadingBlock`: a 28px mark with the words under it. `cover` lays it over what is still on the page.
  - `EmptyPanel`: icon, title, detail, note, button. A long sentence is split into a title and a detail.
  - `ErrorPanel`: the same panel in red. A failed read uses `LoadError` ("Try again" when the page can refetch), and `QueryGuard` draws all three for a query.
  - `frame={false}` drops the panel's own border where a card or dialog already draws the box. Nothing else changes.
- **A page that shows its data keeps it when a later refresh fails** (owner, 2026-12-26), under one small red line: `FailedLine`, "The last refresh failed, so this may be out of date. Try again". `QueryGuard` and `Busy` draw it: pass the read's own `error`, never `data ? null : error`. A guard inside a guarded page draws no second one while the page's own stands: that line's Try again asks for both. With words of its own the same line names something small that could not be read, such as a picker's list. On a page that compares two years it names the other year when that one was never read ("Couldn't load 2025, so nothing is compared. Try again"): the season on screen stays, as one season (`utils/failedReads.ts`, which gives the line's words and its Try again). The panel is for a first load that failed.
- **A count shows no number until its read is in**, never 0.
- **A one-line note inside a card, a picker, a row or a fold stays a line: `StateLine`** (muted, `tone="error"`, or `tone="inherit"` for the ink around it on a coloured ground; `small` for 12px; `loading` puts a small mark before the words). A region on its own (a page, a tab, a dialog's body, a table) is a panel.
- `Spinner` is the one turning mark: `inherit` inside a button, `primary` on its own.
- Provisional still: `Busy`, `FullPageSpinner` and `PageSkeleton`.

## Overlays (dialogs, popovers, toasts, drawers)

- Captured, provisional (C1): `DialogFrame` (`kit/DialogFrame.tsx`); `PopoverCard`, `MenuPanel`, `menuItemClass`, `menuDividerClass`, `ConfirmPopover`, `CursorCard`, `HoverTip`, `HelpMarkTip`, `TipCard`, `DarkTipCard`; `toast` (`kit/toast.ts`), `KitToaster`, `askConfirm` (`kit/confirm.ts`); `SlideInPanel` (`scrim` draws a visible scrim whose click closes it; off by default), `SlideOverFrame`, `AsideDrawer`, `PullTabDrawer`, `SideSheet`, `SideSheetTitle`. Each keeps the frame it had; what sits inside stays with its own family. **A change that can be taken back shows `showUndoToast`** (`kit/undoToast.tsx`): one fixed toast id so a newer one replaces the older, 5 seconds by default, and an Undo button that disables itself on its first click and takes the toast down. New code uses `Modal` for a dialog and `Tooltip` for a hover tip, sends toasts through `kit/toast` and confirms through `askConfirm` (the `toastImport` and `windowConfirm` ratchets hold direct imports and native confirm boxes at today's count), and draws any other overlay with these exports until C2 settles final pieces.
- **A dialog that opens with a sentence under its title uses `DialogHead`** (`kit/DialogHead.tsx`; owner, 2026-12-27: "the modals should keep some style") as the `Modal`'s `header`: a serif title and the sentence on its tone's colour, which fades across the head from edge to edge, with a white icon in a solid square that glows. The colour has a meaning, never a decoration:
  - Where a check or a run came out: `stop` red when something must be done, `warn` amber when something wants a look, `ok` green when all is well, `note` sky when it only tells. It changes with the result (Check Bunking, Pre-Check, why Optimize failed).
  - Where a dialog asks: `warn` amber when it warns before a change, `note` sky when it only asks or lets you pick (Session lineages, Geo Data's undo). Never `ok`: green says that all is well.
  - Dark mode has a dark shade of the same colour. Grey is too weak on it, so every word in the head is in full ink (`StateLine tone="inherit"` for a line that loads there). `action` is a second button left of the close button.
- **A dialog that can grow taller than the screen keeps its title and buttons in view, and only its middle scrolls:** the `Modal`'s `scrollable` with a `footer`, or, where the body draws its own buttons because they read its state (the Merge and Split Requests windows), `ModalBody` around the rest. An error goes beside the buttons, not at the top of what scrolls. A long note in it gets `KIT_NOTE_SCROLL` (owner, 2026-12-28): five lines, then its own scroll bar, so what comes after the note is in view too. A short note looks as it does without it.
- **A line or two of facts under a dialog's title is the `Modal`'s `subtitle`** (when it was made, how many it lists), under the plain `title`.
- **Two sides compared are a sides list** (`kit/SidesList.tsx`; owner, 2026-12-26, look review 4: "The list says it"): `SidesList` names the two sides once over their columns, `SidesGroup` is a kind of difference whose coloured heading carries its count, and `SidesRow` is one line, who or where and then what each side has. No tile counts the kinds, no pill repeats a row's kind, and no arrow stands between two places. What differs comes first; what agrees comes last and starts closed, opened from anywhere on its heading. A kind nobody is in has no heading. Long words wrap. Compare with CampMinder and Push write-ins use it, the second also without sides, for what a push did.
- **Before and after are next to each other** (`kit/BeforeAfter.tsx`; same ruling, "Beside the list"): one line a figure, the arrow is its direction and the colour says better (green) or worse (red), which the caller decides; an unchanged figure, or one with nothing to judge it against, is plain. `alarm` makes a side red when its figure asks for action, changed or not (families to call); the arrow keeps its own colour. The counts behind a share go on a small line under it. Compare plans keeps it beside its list, in view while the list scrolls.
- **Picking one match from many is a match list** (`kit/MatchList.tsx`): `MatchSearch` (36px, full width), `MatchHead` per section, and a `MatchRow` each, with why it fits in words and how well as a meter. A row says "Best match" or "Current link" in a tag; `active` is the row the arrow keys are on. The dialog owns the keys and the order.
- **A few answers that each need explaining are `ChoiceRow`s** (`kit/ChoiceRow.tsx`): a radio in a box, all of it clickable, with a `tag` on the one that is so now.
- **A menu whose items need a line of explaining uses `MenuRow`** (`kit/MenuRow.tsx`) in a `PopoverCard`, with a tick (`on`) when it is already so. A menu under a button at the end of its row opens `below-end` (`useAnchoredOverlay`), right edges in line.
- **Trading one space's people for another's is `SwapDialog`** (`kit/SwapDialog.tsx`): "Swap Cabin 7 with…", one radio row per space with who is in it, and Confirm swap. The board picks, orders and words the rows and does the swap; `long` scrolls the list when it can outgrow the window, and `group` heads each run of rows with its part of camp.
- **`ConfirmPopover` lists what else changes** with `items`, one line each, in a 300px card; without them it stays 220px. The `message` says the change itself, and `itemsLabel` says what the list is.
- **A side panel about a person or a family is a `SlideOverPanel`** (`kit/SlideOverPanel.tsx`): the head and the foot stay put, the strip and the sections scroll, and it closes the way `useSlideInClose` says. Its parts are in `kit/PanelHead.tsx`: `PanelHeadSubject` (letter tile, name, a line of facts; `PanelFacts` draws the line, and a blank fact brings no dot), `PanelFactStrip` with a `PanelFact` each (`amber` for something staff should notice), and `PanelFoot` (the panel's links, then Close). The adult weekend guest's, Family Camp's and a Jotform write-in's panels are built from it.
- **History in a side panel is one line a season** (`TimelineGrid`, `compact`): `endAction` puts a control at the end of the line, `noCabin` says why there is no cabin with no house icon, and `wrapCabin` wraps a lodging name, whose end is the room.
- **`SlideOverFrame`** is the frame under it, and the summer camper panel's, whose strip is the same `PanelFactStrip`. `backdropInteractive` makes the click-outside layer catch the click, for a panel opened over a dialog; off by default. **`useSlideInClose`** is how a weekend side panel closes (Escape, a click outside, the caller's `requestClose`, the slide out): `SlideInPanel` uses it, and so does a panel that draws its own frame.
- **`SlideInPanel`** takes a `kicker`, a small line above the title for what kind of thing it is, and `wide` (460px instead of 416px) for a body with a row of buttons or a timeline.

---

## Adding to the kit

1. **A pattern the kit lacks goes into `kit/` first, with its tests.** Then it gets a rule here naming the export. A page never grows a private near-copy of a picker, toolbar, table, CSV button or chip.
2. **Tokens live in `kit/tokens.ts`**, except the gender identity colours, which live with their order and groups in `kit/genderIdentity.ts` (section 16). Exports marked `@deprecated` (`KIT_BTN_TOOL`, `PILL.emerald`) exist only so older call sites keep rendering correctly. New code never uses them.
3. **Visual changes hold for the owner.** Every Camperships screen has an approved mock. A change matches that mock and this guide before it is called merge-ready, and anything with visual impact waits for the owner's eyes before merge.
4. **Change a rule here, not in one place.** If a rule turns out wrong, change it in this document and the kit together. Never work around it on a single page.

## The app-wide kit

Owner rulings, 2026-12-10 (they replace the earlier "three futures" for other modules):

- **Same parts and same look, everywhere.** Summer, Family Camp, Analytics, admin and Camperships all build from `frontend/src/kit/`. The look is settled once, for every module, in a look-setting pass with mocks across the modules (including a Camperships page and dark mode), then applied.
- **A module that needs something different gets a named variant in the kit, never a module kit.** Add a prop when the difference is mostly look or options (a heading kind on a report table); add a sibling component when it behaves differently (a heatmap table beside `DataTable`). The variant lives in `src/kit/` with its tests, so every divergence is visible in one place.
- **A module is compliant when every part of it has been decided and uses the kit.** Each UI pattern on its screens has a recorded decision naming the kit export it uses, and nothing raw stands in for one. The more that is app-wide, the better.
- **No module keeps a common folder** (owner 2026-12-17): every look is a kit export, even one only Camperships uses; aid words and maps stay in Camperships folders named for what they are, and `shell/` holds the aid band, tabs and notes.
- **The kit depends on no module.** `kit/kitBoundary.guard.test.ts` fails on a kit file that imports from a module folder (`components/`, `pages/`, `layouts/`, `config/`, `hooks/`, `contexts/`, `services/`, `providers/`, `tours/` or `help/`), a dynamic `import()` included.

**The ratchet.** `kit/kitRatchet.guard.test.ts` holds every app file, kit pieces included, to its count of raw parts in `kit/kit-ratchet-baseline.json`. CI (`scripts/ci/check_kit_ratchet_baseline.py`) keeps each measure's total from rising against main. A cleanup lowers the count in the same PR (`KIT_RATCHET_WRITE=1 npx vitest run src/kit/kitRatchet.guard.test.ts` rewrites it). Camperships stays at zero native selects and Listboxes. A raw part is counted only once the kit offers its replacement:

| Measure | Counts | Use instead |
|---------|--------|-------------|
| `nativeSelect` | each `<select>` | `Picker` |
| `listboxImport` | a Headless UI `Listbox*` import | `Picker` / `PickerMulti` |
| `rawTable` | each `<table>` | `DataTable` (`totalFormat` for counts and percentages) |
| `csvBypass` | a `downloadCsv(` call without the kit CSV button | `CsvButton` |
| `darkUnpaired` | a light palette colour (`bg`/`text`/`border`/`ring`/`divide`/`outline`/`fill`/`stroke`, a Tailwind family or white/black) with no `dark:` partner of the same prefix and family in its class unit (JSX attribute, call, or template) | a kit token (`kit/tokens.ts`, `kit/kitStyles.ts`) or a `dark:` partner |
| `nativeDetails` | each `<details>` | `DisclosureDetails` |
| `rawKbd` | each `<kbd>` | `Keycap` |
| `rawDl` | each `<dl>` | `KeyValueList` |
| `chartColor` | a string literal that opens with a colour (hex, `hsl(`, `rgb(`) in a file that imports Recharts or `kit/charts/` | `kit/charts/chartLook.ts` |
| `rawSpinner` | each `animate-spin` | `Spinner`, `LoadingBlock` |
| `rawCard` | each `card-lodge` class token | `Card` (popovers, dialogs and states use their own pieces) |
| `handStyledButton` | each `<button>`, `<a>`, `Link`, `NavLink` or Headless UI button whose `className` paints (a face, edge, corner or type class), read through the file's own consts, maps and functions, or whose class comes from a module file; placement, layout and padding are free | a kit button, link or tab look with placement classes only |
| `handStyledBox` | each class string outside `kit/` that rounds, pads and paints a box (a hand-made tile, chip, pill, card or panel) | `Card`, the kit tiles, `Chip` and the pills, `PopoverCard`, the `kit/States` panels |
| `provisional` | provisional registry entries, per registry file and family | a final kit piece (C2); a family's count only falls once it is captured |

`handStyledButton` and `handStyledBox` skip `kit/`: a look no kit piece covers is added to the kit, never to a module. An exported kit component needs a registry entry, but a class constant added to `kit/` does not, so review watches those. Review also covers what the two cannot see: a box split across several elements or built from a named const plus a tail (`cn(BASE, 'p-2')`), a component that takes its paint as a prop, a tag chosen at run time (`<Tag>`, `as="button"`), classes added with `.push()`, and a box in a map that a button also reads by a dynamic key.

Raw type sizes, raw colours themselves (only their missing dark partner counts today), spacing, corners and pixel-exact values join after the look-setting pass; checkboxes, radios, toggles, confirms, toasts and charts join once the kit has them.

### Capture and consolidation (C1/C2)

The registry (`kit/registry/`, one file per family plus `seed.tsx`, combined in `kit/registry/index.ts`) holds one entry per kit component and look, each with a specimen rendered from fictional data. An entry is `final` (a settled kit piece) or `provisional` (a look captured as-is from a module in C1, to be merged into a final piece in C2), and a family joins `CAPTURED_FAMILIES` when its registry file lists it in `captured`. A capture is proved twice: DOM fixtures of every migrated call site (`kit/capture/renderSnapshot.ts`, `kit/capture/fixture.ts`) show the markup is unchanged, and `frontend/scripts/kit-css-proof.sh` shows the production CSS digest is unchanged. The dev server's `/kit-gallery.html` (`kit/gallery/`) shows every entry in light and dark with its measured type, padding, corners and colours. `frontend/scripts/kit-fingerprint.ts` lists near-identical looks across families as C2 candidates.
