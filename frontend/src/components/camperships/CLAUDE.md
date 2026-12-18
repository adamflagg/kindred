# frontend/src/components/camperships/

Camperships (`/aid`) follows the app's **required design language**: `docs/reference/design-language.md`. Read it before you add or change any Camperships UI. It maps each rule to the kit export that implements it. The app-wide kit is `frontend/src/kit/` (primitives and tokens; `src/kit/tokens.ts` is the one type scale). Camperships keeps no `common/` folder (owner 2026-12-17): its looks are kit exports (`ReportTable`, `HouseholdChip`, `HouseholdLinkChip`, `Meter`, `BurnUp`, `WeekCard`, `REQUEST_STRIP`), and its logic lives in folders named for what it is (`view/`, `sessions/`, `editor/`, `receipt/`, `marks/`, `export/`). `shell/` holds the aid band, tabs and notes.

## Rules

- **MUST use the kit primitives.** Use `Picker` / `PickerMulti` for every select, and `KIT_DATE` for dates. Use `Toolbar` or `DataTable`'s toolbar slots for toolbars. Use `DataTable` / `ReportTable` for tables, `CsvButton` / `CopyButton` for downloads, `StatusPill` for chips, `Segmented` for either/or filters, and `EditorForm` and its parts for editors. Notes go through `DefinitionNotes` (6 at most), and truncated text through `Cut` (always titled).
- **No one-off pickers, toolbars, tables, CSV buttons or chips.** That includes a native `<select>`, a hand-rolled Listbox, a toolbar `<div>` above a table, or a pill class composed by hand. The kit ratchet (`src/kit/kitRatchet.guard.test.ts`) holds Camperships at zero native `<select>`s and Headless UI `Listbox`es, and the rest of the app to a baseline that only shrinks. A picker of household or camper names takes `fill`; other pickers stay compact unless the mock draws their box (Cancel reason's 330px).
- **Editors: white on not white, green on white.** `EditorForm` is the white card on the page, an opened row's cream or a popover. Inside a white card or table (every household editor, the household's grant editors, To place's Reopen…) pass `onWhite` for the band tint. It is one card: never a second editor style or a hand-copied class string. Season › Rules' grouped single-column editor is the one documented layout exception.
- **Take sizes and colours from `src/kit/tokens.ts`**, never a raw `text-*` size or a Tailwind colour where a token exists. Do not use exports marked `@deprecated`.
- **A new pattern goes into `src/kit/` first, with tests**, and gets a rule in the design-language doc naming the export. Only then does a page use it.
- **Match the approved mock and the design rules before calling a PR MERGE READY.** Anything with visual impact still holds for the owner's eyes before merge.
- **Words:** "the dashboard", Title Case action buttons, sentence-case pills, CM in chips and CampMinder in sentences, and no internal ids (D123, RPT-9) in staff text. Session names come from `sessions/sessionShort.ts`, never a raw `session_name`.
- **Accessibility stays opt-out** (`frontend/CLAUDE.md`). A native `title` on truncated text is required. ARIA attributes are added only as test handles.

## How it relates to the rest of the app

The kit is the app's, not Camperships' alone: every module builds from it, and a module that needs something different gets a named variant in `src/kit/`. The rule is in the doc's "The app-wide kit" section.
