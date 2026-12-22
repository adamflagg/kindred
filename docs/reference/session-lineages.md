# Session lineages

CampMinder ids are not stable across seasons. A summer session is renamed and
gets a new id, a weekend program keeps an id but is renumbered, and an id is
sometimes reused by a different program. A **lineage** is the stable name for
"the same session" across seasons. Every feature that compares one season with
another (metrics, the solver's prior-year input, the lodging card) asks the same
resolver, so they all give the same answer.

The `session_lineages` collection holds only the **exceptions**: the sessions
whose link to an earlier season cannot be worked out from the ids. Everything
else resolves by rule (see [The read rule](#the-read-rule)).

This document is the contract: the file format, what the boot loader does, how
a reader resolves a session, the audit, and the yearly routine. It deliberately
contains **no real ids, session names or counts**.

---

## Why the rows are private

This repository is public. The rows name real sessions and real programs, so
they live in `config/session_lineages.json`, carried in the private
`kindred-local` repo. The file is gitignored here. The committed
`config/session_lineages.example.json` shows the format with fictional data and
is also the anchor that keeps the Dockerfile's `COPY` glob matching.

## Why a boot loader and not a migration

A migration would publish the data. It would also run once, so a correction
would need another migration. The loader reads the file on every boot and
makes the table equal to it, so editing the file and restarting is the whole
change.

## The file

```json
{
  "format_version": 1,
  "rows": [
    {
      "year": 2025,
      "session_cm_id": 9100001,
      "lineage_key": "MAIN:session-a",
      "role": "member",
      "lineage_season": 2024,
      "note": "free text",
      "reviewed_name": "Session A"
    }
  ]
}
```

| Field | Rule |
|-------|------|
| `format_version` | A positive integer no newer than the build reads (currently 1). |
| `rows` | Must not be empty. |
| `year` | 2000 to 2100. |
| `session_cm_id` | At least 1. One row per `(year, session_cm_id)`; a repeat is refused. |
| `lineage_key` | `PREFIX:slug`, matching `^[A-Z][A-Z0-9]*:[A-Za-z0-9-]+$`, at most 64 characters. `ID:<cm_id>` is allowed. |
| `role` | Optional; defaults to `member`. |
| `lineage_season` | Optional; must be `year - 1` or `year + 1`. |
| `note` | Optional, at most 500 characters. |
| `reviewed_name` | Optional, at most 200 characters. The name the session had when a person reviewed it; the audit flags a later rename. |

Unknown keys (and a `_notes` key, which is prose that travels with the data) are
never an error. Unknown keys are logged as one WARN naming the keys, so a newer
file does not stop an older build.

### Roles

| Role | Meaning |
|------|---------|
| `member` | The session is one position of its lineage. The default. |
| `part` | Several sessions together are one program this season; consumers count it as one program, each person once. |
| `placeholder` | An empty shell created in advance. It asks for nothing and is never a target. |
| `duplicate` | A second copy of a session. Same treatment as a placeholder. |

`placeholder` and `duplicate` rows are markers rather than lineages, so they may
name a session of any type (a holder session that never takes a price, say, even
when it is not a lineage type), and the check script does not flag them there. A
marker row for a year also keeps that session off Manage › Registration's price
table. A `placeholder` marker carries forward: a session with no row of its own
in a season is still a holder there when last season's session with the same
CampMinder id and the same session type was a placeholder, and so on back. A row
of its own in a season (any role) ends the chain, and so does a season where the
id is missing or its type changed. A `duplicate` marks its own season only and
never carries: CampMinder reuses the id for the real session the next season.

### `lineage_season`

The season a session occupies in its lineage's chain when that is not its own
`year`. It exists for the **winter retreat**, which is filed one season later
than the winter it belongs to. It is not a way to join two seasons across a gap.

## The read rule

For a session in scope, a reader takes the first of these that applies:

1. **A row** for `(year, session_cm_id)`: its key and role, at position
   `lineage_season` if set, else `year`.
2. **Inheritance**: the same `session_cm_id` exists in `year - 1`, is not
   retired, and has the **same `session_type`**. It inherits that session's
   key (role `member`, position `year`). The same-type condition keeps an id
   that CampMinder reuses for another program apart.
3. **Otherwise** `ID:<session_cm_id>`, role `member`, position `year`.

Consequences worth knowing:

- An `ID:` key pairs only sessions of one `session_type`.
- **Linking a rename needs the earlier session to carry the same key.** A row
  with a named key on the new id alone pairs with nothing: its `prior` is
  empty. Either give the earlier id's run the same key (a row at the start of
  that run), or key the new row `ID:<old id>` (this pairs only within one
  `session_type`). The checker prints an information line for a named key
  whose lineage has no prior.
- Inheritance never crosses a season where the id is absent or retired. An id
  that returns after a gap keeps `ID:<id>` and has no prior over the gap; no
  row is used to bridge it.
- A placeholder or duplicate asked for "the same session last season" returns
  nothing and is never returned as a target.
- Scope is the types `main, embedded, quest, scit, tli, teen, bmitzvah, family,
  adult`. `ag` and `family_adult` fold into a parent session and are never a
  lineage. Every other type, and every retired session, is out of scope.
- A weekend program chains by number only. Themed throughlines are a possible
  later addition.

The resolver is `bunking/session_lineage.py`; its cases are pinned in
`tests/fixtures/session_lineage_cases.json`.

## What the loader does

`pocketbase/lineage` runs on every boot, before the server serves anything.

| File state | Result |
|------------|--------|
| **Absent** (a dev clone, CI) | INFO `session lineage file not found; table left as is`. The table is untouched and boot continues. |
| **Present but invalid** (unparseable, wrong type, empty `rows`, a broken rule) | **Boot fails** and the table is left untouched, so it keeps the last good boot's rows. Each error names the row index, the field and the rule, never a value from the file, because CD prints PocketBase logs into a public Actions log when a deploy fails. |
| **Valid** | One transaction makes the table equal to the file: upsert by `(year, session_cm_id)`, delete rows the file does not name. INFO `session lineages loaded` with `created`, `updated`, `deleted` and `unchanged` counts and the first 12 characters of the file's sha256. |

The loader looks for `/app/config/session_lineages.json` (the image), then
`./config/session_lineages.json`, then `../config/session_lineages.json`. An
empty `rows` is refused rather than treated as "delete everything".

## The audit

After the load, and again after every successful `sessions` sync, the audit
looks at the live sessions of every season from the previous one onward (that
includes next season once CampMinder creates it in October) and logs what no
row has reviewed. It only logs; it never stops a boot or a sync.

| Kind | Meaning |
|------|---------|
| `unreviewed_new_id` | An in-scope session with no row whose id did not exist last season. |
| `unreviewed_renamed` | No row, same id and type as last season, different name; or a row whose `reviewed_name` no longer matches. |
| `unreviewed_type_changed` | No row, same id, but the type differs from last season. |
| `unreviewed_inherited_offset` | No row, but the session inherits a key from last season's row, and that row carries a `lineage_season` shift. The inheriting session sits at its own year and ignores the shift, so it can collide with whatever already sits there. |
| `length_changed` | Same id and type, different length. A session over 100 nights on both sides may differ by 2; anything shorter must match exactly. Counted, not warned. |
| `row_without_session` | A row naming a session that does not exist or is out of scope. Counted, not warned. |
| `not_loaded` | The table is empty: WARN `session lineages not loaded; renamed sessions read as new`, once. |

Each unreviewed finding is one WARN with `year`, `cm_id`, `name` and `kind`;
a closing INFO line carries the counts. `GET /api/custom/lineage/audit` returns the same findings (gated on `bunking.manage`; it returns session ids and names from `camp_sessions`, never file values, and only a count of rows without a session). Admin > Sync's Sessions card reads it for one thing only: an amber **Session matching list not loaded** line when the table is empty. It lists no unmatched sessions; the log WARNs above are where they are named. "Reviewed" means a row exists. To
record that a new session is genuinely new, add a row for it with its own key.

## Who reads it

**Summer metrics** (`api/utils/session_metrics.py`): a picked session is
`SessionPick(year, cm_id)`, the season whose list it was picked from and its id.
`match_lineage_in_year` finds it in any other season, and every page that
compares seasons goes through it: the scope of every pick-a-session page, Today's
rows, Velocity's prior line and session summaries, Forecast's row priors, and
Retention's pick. A pick of one `part` reaches every part at that position (a
program in parts is one program), so several sessions can answer. A session with
no row and a new id reads as new, whatever its name: name matching is gone, and
the audit's log WARN names the session so a row can be added.

**By-session rows count people, so rows are never added together.** One person
can sit in two parts of one program, or in an AG cabin and its parent session,
so summing two rows can count them twice. `lineage_row_map` gives every session
the row it is shown on: the parts at one lineage position share one row (the part
whose id carries on into the next or previous season under the same key, else
the lowest id), and an AG cabin goes on its parent's row. Cancellations and
Waitlist return one row per program per season and count each person once per
row; their compare figure is the one matching row of the other season, and a
by-session bar's list is the whole row (every part, with the AG cabins).

**Moving within a row is not a cancellation** (owner ruling: "moving within TLI
does not count as a cancel"). A person counts as cancelled on a row only when they
hold no enrolled record on any of its sessions, and they leave it on their last
cancellation there: someone who moves from the parent to a route, or from an AG
cabin to its parent, and stays is not cancelled on that row. The page's Total
Cancelled card still counts every cancelled person, as before; only the rows (and
a bar's list) apply this. Velocity folds every season it reads the same way: each
person is one stretch per row, from their earliest registration on any of its
sessions to their last cancellation there, and only when they end with no enrolled
record on it. So its prior line, session summaries (one per current row), current
by-session table and cancellation curve all count people who left. A season
Velocity reads from stored weekly snapshots has only counts, so its parts still
add there, and its cancellation curve still counts a move within the program.

**Analytics Today compares a split together too, but keeps its rows.** When several sessions this year
continue one of last year's, `pair_split_sessions` (`api/services/today_service.py`) groups them with
`lineage_row_map` and puts one comparison on one part's row: the campers in every part, each once
(`compared_enrolled`), against last year's session, each camper once there too. The other rows name that
row (`split_with`) and never read "new this year". Each part keeps its own row, since beds, open places and
waitlist belong to a session. A filter that hides a part does not change the comparison, and a pick of one
part lists them all, as the headline counts them. Parts that each have a match of their own (both ids kept
from last season) compare one by one.

**A merge counts last year's campers once across its sessions.** Two sessions last year, one this year: a camper who
held both halves counts once (`campers_once_per_row`), in the row, its cabin groups, Pace and, for a pick, the summer
card. The figure's tooltip lists each half by its own count and takes the repeats off on a last line ("in more than
one"). Between rows Session fill still counts camper-sessions: a camper in two sessions no link joins counts in each,
and so twice in the all-sessions total.

With one part picked, Today's summer card, Overview and Geo count every part too, each camper once, and so do the
lists behind them: they send `all_parts=true` to `/api/metrics/registration` and `/api/metrics/drilldown` (on both
seasons, so a picked merge reads both of last year's sessions). Without it those two count the picked session alone,
which is what Trends' same-day line still does. Overview's Session Details puts a picked split's one comparison on
one part's row, in Today's words; with no session picked it pairs each session by itself. The scope line under the
title names every part on the pages that count them (`MetricsLayout.tsx`, `usePickedParts`).

**The frontend** pairs seasons through the same table, served by
`GET /api/metrics/session-lineages` (signed-in staff, like every metrics page):
one entry per session, `{year, cm_id, key, role, position}`, in the resolver's
order, never the row's note or reviewed name. The server computes each key and
position, so there is no TypeScript copy of the rule; `useSessionLineages` and
`utils/sessionLineage.ts` only compare them. Overview's session comparison,
Cancellations and Waitlist with Compare on, Retention's session bars, a stale
`?session=` link and Admin › Populate from previous year read it (its session
fees pair through the same map as its grades and goals, over every type);
Velocity and Today read the server's own match. Cancellations and Waitlist pair one-to-one
(`pairSessionsOneToOne`): a row takes at most one row of the compare season, and
a second one stays its own row, marked GONE. Velocity keeps one prior summary per
current row and never adds two. While it loads, a page shows its loading
state; if it fails, an error line with Try again. Nothing falls back to names.

The answer is cached, as metric responses are (the API's in-memory metrics cache,
two hours). Today the table changes only when PocketBase boots, and a boot does
not clear that cache; `POST /api/metrics/cache/invalidate` clears it at once. The
edit route that saves a planned edit is built but not registered yet. It asks the
API to clear what `session_lineages` feeds, which `EDIT_WRITES`
(`api/constants/sync_job_writes.py`) names: the metrics cache. No
other cache scoped by table is cleared.

**The lineage explorer's API** (`api/routers/session_lineages.py`, both `registration.manage`; no screen calls it yet).
`GET /api/session-lineages/explorer` serves every session from 2022 on with its link, its state (`linked`, `to_link`,
`new`, `marker`, or `first` for the first season) and whether a person should look at it. `POST /api/session-lineages/plan`
answers what one edit would write and what else it would change, or 422 with the reason it cannot be made. Neither writes,
and neither is cached. Both read SQLite even with `METRICS_SQL_ENABLED` off: PocketBase's Python client cuts the
milliseconds off `updated`, and a plan names each row's exact version.

Both read links more strictly than the metrics do in one place: a `placeholder` carried from last season with no row of
its own is not a link. The read rule calls such a session a member, so the metrics can still pair with it; the explorer
and the planner look past it, as they do past one with a row, to the newest earlier real session, or find none. Besides the
sessions whose link moves, a plan lists in `also_moves` another session that keeps its link but stops being compared with
it year over year, or is compared again, with a sentence saying so.

## Checking the file

Syntax and rules, the same as the boot loader (exit 1 on any problem, 0 with
only warnings):

```bash
cd pocketbase && go run ./cmd/lineage-check ../config/session_lineages.json
```

Meaning, against a database's real sessions and the Python resolver:

```bash
uv run python scripts/check_session_lineages.py --db <data.db> [--file config/session_lineages.json] [--from YEAR]
```

Leave out `--file` to check a database's own `session_lineages` rows instead (an empty or missing table exits 2, not 0).

It reports a row that matches no live session, a `lineage_season` that no
reader looks at, two `member` sessions at one position, and (as information)
lineages whose length changed and rows whose named key has no prior.
`--from` defaults to the latest season in the database minus one, while the Go
audit starts at the primary season minus one; between CampMinder creating next
season and the October roll the two can start one season apart. The database is opened read-only. Its output
stays on the terminal, because it names real sessions.

## Delivery

```text
kindred-local/config/session_lineages.json
   |  dev: symlinked into ./config/ by scripts/setup/setup-local-config.sh
   |       and scripts/worktree/new.sh
   |  CD:  cd.yml private_paths for the pocketbase image (REQUIRED)
   v
config/session_lineages*.json  --COPY-->  private PocketBase image: /app/config/
```

`private_paths` for the PocketBase image lists the file, so a CD run without
it fails instead of shipping an image that boots with an empty table.
`scripts/build/docker-build.sh` turns the dev symlink into a real file for a
local image build.

**After editing the file, dispatch CD with "rebuild all" before the next
release**, so the image carries the new file. The weekly scheduled CD rebuilds
every image anyway; dispatching just avoids waiting for it.

## Synthetic data

The committed synthetic database must never hold lineage rows.
`scripts/setup/synthetic/build_synthetic_db.py` empties `session_lineages`
directly, and `scan_leaks.py` check 12 (`nonempty_session_lineages`) fails if
any row survives.

## The yearly routine

In October, after CampMinder creates the next season and the season rolls:

1. Read the audit WARNs. Each one is a session no row has reviewed.
2. For each, add a row to `kindred-local/config/session_lineages.json`: link a
   renamed session to its lineage (the earlier id's run needs a row with the
   same key, or key the new row `ID:<old id>`; see
   [The read rule](#the-read-rule)), record a session as reviewed (new), mark
   parts, mark placeholders and duplicates, and set `reviewed_name`.
3. Run `lineage-check`, then `check_session_lineages.py` against a database.
4. Commit `kindred-local`, restart dev PocketBase to confirm it loads.
5. Dispatch CD (rebuild all) so the next release carries the file.

A mid-season correction takes the same path.
