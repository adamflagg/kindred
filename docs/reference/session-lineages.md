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

This document is the contract: the file format, what a boot does, how a reader
resolves a session, the audit, and the yearly routine. It deliberately
contains **no real ids, session names or counts**.

---

## The database is the master copy

The links are staff data. They live in the `session_lineages` table, are changed
on [Manage › Session Lineage](#the-page), and are kept by
database backups like everything else staff enter. Nothing overwrites them at
boot, so restarting, deploying or rolling back a release leaves them as they are.
A rollback to a build from before this change is the exception: that build makes
the table equal to the file baked into it and deletes every other row.

## Why the rows are private

This repository is public, and the rows name real sessions and real programs. No
migration or fixture may hold them. The file that first filled the table,
`config/session_lineages.json`, is gitignored here and carried in the private
`kindred-local` repo; the committed `config/session_lineages.example.json` shows
its format with fictional data.

## Why a boot seeder and not a migration

A migration would publish the data. A boot fills an **empty** table from the
private file where there is one, so a new development database starts with links.
Once the table has a row, the file is never read again and editing it changes
nothing.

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

## What a boot does

`pocketbase/lineage` (`SeedIfEmpty`) runs on every boot, before the server serves
anything. It never stops the boot.

| Table | File | Result |
|-------|------|--------|
| any | **Absent** (every deployed image, a clone without the private config, CI) | INFO `session lineage file not found; table left as is`, with the row count. |
| Has rows | **Present**, valid or not | INFO `session lineage file ignored; the database is the master copy`, with the row count. The file is not opened. |
| Empty | **Valid** | One transaction writes a row per file row. INFO `session lineages seeded` with the count and the first 12 characters of the file's sha256. |
| Empty | **Not usable** (unreadable, unparseable, wrong type, empty `rows`, a broken rule) | One ERROR, and the table stays empty. The error names the row index, the field and the rule, never a value from the file, because CD prints PocketBase logs into a public Actions log when a deploy fails. |

With an empty table, sessions still pair by a kept id, and a renamed session
reads as new; the audit warns about it.

The seeder looks for `/app/config/session_lineages.json` (no image carries it; a
mount can put it there), then `./config/session_lineages.json`, then
`../config/session_lineages.json`. An image has no working directory, so there
the last two both mean the `/config` volume.

## The audit

After the seeder, and again after every successful `sessions` sync, the audit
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
a closing INFO line carries the counts. `GET /api/custom/lineage/audit` returns the same findings (for administrators, as the page that reads it; it returns session ids and names from `camp_sessions`, never file values, and only a count of rows without a session). Admin > Sync's Sessions card reads it for one thing only: an amber **No session links are saved** line when the table is empty. It lists no unmatched sessions; the log WARNs above are where they are named. "Reviewed" means a row exists. To
record that a new session is genuinely new, add a row for it with its own key.

## Who reads it

**Summer metrics** (`api/utils/session_metrics.py`): a picked session is
`SessionPick(year, cm_id)`, the season whose list it was picked from and its id.
`match_lineage_in_year` finds it in any other season, and every page that
compares seasons goes through it: the scope of every pick-a-session page, Today's
rows, Velocity's prior line and session summaries, Forecast's rows, and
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
cabin to its parent, and stays is not cancelled on that row. Every "cancelled"
figure of a page follows this, not only its rows (owner, 2026-12-28): all of
Registration > Cancellations, Total Cancelled on Overview, Cancelled on Today,
Cancelled and Cancel % on Trends > Overview, and the lists behind them, through
`who_left` (`api/services/reconstruction.py`). Someone who also left another
session counts, for that session. Velocity folds every season it reads the same way: each
person is one stretch per row, from their earliest registration on any of its
sessions to their last cancellation there, and only when they end with no enrolled
record on it. So its session summaries (one per current row), current by-session
table, Enrolled view and cancellation curve all count people who left. Its
Applications view counts each applicant once per row, and nobody comes off it, and
a summary includes last year's embedded sessions added to its row
(`docs/architecture/metrics-module.md`). Every line reads the campers' own records,
so they fold in every season. The Enrolled total is the exception: a camper enrolled
in two parts of a program holds two places in it, as in Session fill's total.

**Analytics Today and Forecast compare a split together too, but keep its rows.** When several sessions this year
continue one of last year's, `pair_split_sessions` (`api/services/season_pairing.py`) groups them with
`lineage_row_map` and puts one comparison on one part's row: the campers in every part, each once
(`compared_enrolled`), against last year's session, each camper once there too. The other rows name that
row (`split_with`) and never read "new this year". Each part keeps its own row, since beds, open places and
waitlist belong to a session. A picked length only hides rows (`docs/architecture/metrics-module.md`): a split whose
parts run different lengths keeps its comparison on the same row, so the other length's part still reads "counted
with" it. Any other filter that hides a part does not change the comparison either, and a pick of one
part lists them all, as the headline counts them. Parts that each have a match of their own (both ids kept
from last season) compare one by one.

**A merge counts last year's campers once across its sessions.** Two sessions last year, one this year: a camper who
held both halves counts once (`campers_once_per_row`), in the row, its cabin groups and, for a pick, the summer
card (Pace counts places, so there they count twice). The figure's tooltip lists each half by its own count and takes the repeats off on a last line ("in more than
one"). Between rows Session fill still counts camper-sessions: a camper in two sessions no link joins counts in each,
and so twice in the all-sessions total.

Forecast's 2yr Prior pairs the season before last with this year the same way. The totals on both pages count places, so
a camper in both halves of a merge is on one row once and in the total twice; a muted row says so.

With one part picked, Today's summer card, Overview and Geo count every part too, each camper once, and so do the
lists behind them: they send `all_parts=true` to `/api/metrics/registration` and `/api/metrics/drilldown`. Without it those
two count the picked session alone. For the compare year, Today, Overview, Geo, Cancellations and Trends > Overview's same-day
line send the pick's own id with `picked_in`, its season, and the server finds the sessions there: every part, plus the
embedded sessions added to it (`pick_in_season`). Trends > Overview's earlier seasons are read the same way
(`scope_across_seasons`). Overview's Session Details puts a picked split's one comparison on one part's
row, in Today's words. With no session picked it asks `GET /api/metrics/session-pairs` for the sessions a split or
a merge links, and shows them as Today does: a split on one row ("84 together with Session 3 South", "counted with
Session 3 North"), a merge with each of last year's campers once and its breakdown on hover. Last year's embedded
sessions that nothing this year matches are added to the session whose dates contain them, as Today adds them
(owner, 2026-12-22): the row's figure includes them, with the same dotted breakdown, and they have no "not offered"
row of their own. A camper in both a session and an embedded one added to it counts in both, on Today and here. The
server reads Today's own pairing (`season_pairing.pair_season`, `read_season`, `prior_figure_for_session`), at the registration day Overview's own
comparison uses (the same day while the season is live, last year's final after). Only last season is paired: for any
other compare season, or a season with no usable registration dates, the page keeps its one-to-one pairing. A split with a part the table does not show is left to the one-to-one pairing. Plain links and
sessions with no link are not listed and do not move. The scope line under the
title names every part on the pages that count them (`MetricsLayout.tsx`, `usePickedParts`).

**A session that ran in parts both years compares each part with its own.** The server lists no such session, because
nothing is added up: the page's own pairing (`pairSessions`) gives a last-year session to the row that kept its id, else
to the lowest id (`partThatTakes`), as Today does. Session Details and Session Enrollment Comparison both read it. A part
nobody is in yet is added at 0 (`sessionsAtZero`), so the part beside it never takes both of last year's. Retention's two
session charts follow the same rule (`sessionPairKeys`): when every part that runs, with campers or not, has a session of
its own last year, each bar's change is against its own; when one has none, or its own was cancelled, every part's change
is against last year's campers of all of them together.

**The frontend** pairs seasons through the same table, served by
`GET /api/metrics/session-lineages` (signed-in staff, like every metrics page):
one entry per session, `{year, cm_id, key, role, position}`, in the resolver's
order, never the row's note or reviewed name. The server computes each key and
position, so there is no TypeScript copy of the rule; `useSessionLineages` and
`utils/sessionLineage.ts` only compare them. Overview's session comparison,
Cancellations and Waitlist with Compare on, Retention's session bars, a stale
`?session=` link and Manage › Registration's Copy from last year read it (its session
fees pair through the same map as its grades and goals, over every type);
Velocity, Today and Forecast read the server's own match. Cancellations and Waitlist pair one-to-one
(`pairSessionsOneToOne`): a row takes at most one row of the compare season, and
a second one stays its own row, marked GONE.

**NEW and GONE mean the session has no match, not that it is at 0.** A breakdown has a row only for a session somebody
is in, so on these pages a session both seasons ran can be missing from one of them: a teen program nobody has enrolled
in yet, a quest with no cancellations, a session that had nobody by the same day last season. For each row left without
a match, `sessionsWithNobody` looks for a session the other season ran (its own session list, in the page's types,
length and picked session, never one CampMinder has retired) that matches by lineage, or by teen program type where the
rows have a type, and adds it at 0. The row then shows its change. NEW, GONE and "not offered" are left for a session
one season did not run. The added rows go to the comparison tables and Session Details only: no chart, no length table,
and no capacity in the Total row. On Cancellations and Waitlist, Session Details lists the comparison table's own rows
(`pairedSummaryItems`' `rows`), so the two always name the same sessions, also when nobody is on any of them this
season. With a length picked, a session that runs at another length this season reads "another length in 2027" in
Session Details, Overview's too, not "not offered". The comparison tables say the same in place of GONE, and "another
length in 2026" in place of NEW for a session last season ran at another length (`otherLengthWords`). Tables of grades, genders and other categories match by name and
still read a 0 as NEW or GONE.

Velocity keeps one prior summary per current row and never adds two. While the
map loads, a page shows its loading state; if it fails, an error line with Try
again. The two session lists behave the same way on Overview, Cancellations and
Waitlist: a comparison that arrives before them stays dimmed under "Loading",
and a list that failed gives the error line. Nothing falls back to names.

The answer is cached, as metric responses are (the API's in-memory metrics cache,
two hours). Each saved edit asks the API to clear what `session_lineages` feeds,
which `EDIT_WRITES` (`api/constants/sync_job_writes.py`) names: the metrics cache.
No other cache scoped by table is cleared. `POST
/api/metrics/cache/invalidate?sync_type=session_lineages` does the same by hand,
for an edit whose reply says `cache_cleared: false`.

## The page

Manage › Session Lineage (`frontend/src/components/lineage/`, `registration.manage`)
shows each season beside the one before it, with a line between linked sessions and
a list of those still to link. `hooks/lineage/useLineageEdit.ts` saves an edit: it
plans, asks first when an older pair of seasons or another session is touched, saves,
and offers Undo for five seconds. Only `hooks/lineage/` may call the save.

A link never changes how many people a season had. It changes which earlier session a
number is compared with, and which sessions share one row:

| Edit | What moves |
|---|---|
| Link, Change link | The session is compared with the linked one, where it read as new or was compared with another. A session linked there before may lose its comparison; the page says so first. |
| New this year, Not the same session, Unlink | The session has nothing to compare with and reads as new; last season's reads as gone. |
| Keep the link | Nothing. It stores the link already in use. |
| Two sessions linked to one | They count as parts of one program: one row, each person once, and a move between the parts is no cancellation. A by-session row can move within a season too. On Today each part keeps its row, and one comparison covers them all. |
| Mark placeholder, Mark duplicate | The session is compared with nothing and leaves that year's price table, and the weekend lists unless someone signed up for it or a cabin row names it. |
| Count it toward the season before | It is compared one season earlier. |

After a save the page invalidates every browser query, because those numbers are read
under many keys. When the reply says `cache_cleared: false` it first asks the API to
clear its cache itself.

## The lineage API

All three need `registration.manage`. Manage › Session Lineage calls them.

**Read and plan** (`api/routers/session_lineages.py`).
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

**Save** (`pocketbase/lineage/edit.go`). `POST /api/custom/lineage/rows` takes
`{edit, undo, subject: {year, cm_id}, revision, rows}`: `rows` and `revision` are a plan's, passed on untouched, `subject` is
the session the person edited and `edit` is a word for what they did (at most 40 characters). It checks the rows, writes
them and one `session_lineage` admin audit row in one transaction, then clears the cache. It answers `{changes, revision,
cache_cleared}`: each row before and after, and the table's version after the edit.

- A `revision` that is not the table's current one is 409, and nothing is written: any link changed since the plan. Plan
  again.
- An undo sends each change turned round (`expect` is the after image's `updated`) with `undo: true` and the save's
  `revision`. It too is 409 once any link has changed, because someone may have filled the place it would put back.
- A row that breaks a rule, or names a session that is not live, is 400 with the reason.

## Checking the rows

A file's syntax and rules, the same as the seeder (exit 1 on any problem, 0 with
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

A deploy carries no links: the file is in no image, and `.dockerignore` keeps it
out of the build context. It reaches only a development checkout, where
`scripts/setup/setup-local-config.sh` and `scripts/worktree/new.sh` symlink it
into `./config/`.

A brand-new installation starts with an empty table. Link its sessions on
Manage › Session Lineage, or restore a database backup.

## Synthetic data

The committed synthetic database must never hold lineage rows.
`scripts/setup/synthetic/build_synthetic_db.py` empties `session_lineages`
directly, and `scan_leaks.py` check 12 (`nonempty_session_lineages`) fails if
any row survives.

## The yearly routine

In October, after CampMinder creates the next season and the season rolls, someone
with `registration.manage` opens Manage › Session Lineage and works down the "To
link" list: link each session to the one it continues, or say it is new this year.
The list is done when it is empty. It also holds a linked session whose name
changed since someone last looked.

A maintainer then runs `check_session_lineages.py` against a copy of the database.

Do not edit the private file: a database with links in it never reads it. A
mid-season correction takes the same path.
