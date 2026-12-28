# Session Types and Bunking Structure

## Three Session Types (Summer Camp)
Summer camp tracks three types of sessions in the `camp_sessions` table:

| Type | Description | Duration | Parent Relationship |
|------|-------------|----------|---------------------|
| **main** | Standard sessions (Session 1, 2, 3, 4) | Full session | None (is a parent) |
| **ag** | All-Gender sessions | Full session (same as parent main) | Links to main session |
| **embedded** | Standalone partial sessions (2a, 2b, 3a, etc.) | Partial dates | None (fully independent) |

## Query Pattern for Summer Sessions
```typescript
// Landing page: Show main + embedded separately (AG stats fold into main, see below)
filter: `(session_type = "main" || session_type = "embedded") && year = ${currentYear}`

// Session dropdown: Same as landing page, sorted logically (1, 2, 2a, 2b, 3, ...)
```

## Embedded Sessions Explained
Embedded sessions are **fully independent** sessions that happen during partial date ranges. They use the **same physical cabins** as main sessions but during **different time periods**.

**Planned beds** (what the board and the solver fill; never a session's capacity on an Analytics page, which is its
Max, below):
- Beds = `bunk_plans count × defaultCapacity` (from config, typically 12)
- Each `bunk_plan` represents "work to do" - a camper assignment slot
- No overage logic - always use the standard capacity from config

**Goal, Max and placed** (#2942, owner 2026-12-23), all compared with enrolled campers only:
- **Goal**: the budget's enrollment target (`budget` config, `participant_goal`)
- **Max**: the most campers staff would enroll, typed on Manage › Registration (`session_availability` config,
  `capacity_override`), never below the goal. Not camp's physical limit. A session's adds its AG cabins', and SCIT and
  TLI have one for the program. None typed reads "Max not set": a bunk plan never stands in for it. A typed 0 is
  a blank too, except an AG cabin's, where it is no places: its session keeps its own Max
- **Placed**: enrolled campers with a cabin. It says nothing of capacity
- One rule, `api/services/session_max.py`, read by Overview, Today, Availability and Forecast

## AG (All-Gender) Sessions
- Run the full duration of their parent main session
- Campers are ONLY bunked in cabins marked as `gender = "Mixed"` (the actual DB value)
- AG bunks are named with `AG-` prefix (e.g., AG-8, AG-10)
- **AG stats combine with their parent main session** on landing page: its total, placed, cabins and new / returning.
  Its boys and girls do not: AG campers have a third figure there, as on the board (`frontend/src/utils/camperArea.ts`)
- **No AG area dropdown when viewing embedded sessions** (AG is main-only)

## Bunk Plan Structure
- **Main sessions**: Have `bunk_plans` for non-AG bunks only (B-*, G-*)
- **AG sessions**: Have their own `bunk_plans` for AG bunks (AG-*)
- **Embedded sessions**: Have `bunk_plans` for their specific bunks (independent)

## Database Relationships
- `camp_sessions.parent_id`: a CampMinder ID, set by the sessions sync (`pocketbase/sync/sessions.go`) for three types:
  - **ag** — the main session with exactly the same start and end dates;
  - **embedded** — the longest session sharing its start or end date (the date-overlap pass);
  - **family_adult** — the Family Camp weekend it belongs to (see below).

  Every other session has none. A session that no longer finds a parent loses the stored one, except in a
  closed season, which keeps it, and where an Adult Reg session fits several weekends and the stored one is
  among them.
- `camp_sessions.session_type`: Distinguishes main, ag, embedded (and the non-summer programs)
- `bunks.gender`: `'M'`, `'F'`, or `'Mixed'` determines which area dropdowns show which cabins

**Note**: an embedded session's parent_id records the overlap only. Embedded sessions are still bunked and counted
independently.

## Family Camp: `family` and `family_adult`
- **family** — a Family Camp weekend (CampMinder's Family Camp group), registered by a family with children.
- **family_adult** — an **"Adult Reg: …"** session (kindred#3213). From 2027 CampMinder files one beside each Family Camp
  weekend, in the Adult Programs group. Adults beyond a family's first two, and adults with no children (empty nesters,
  paper registrations), register there. They are **adult-only Family Camp attendees**, not an adult weekend.
  - **Classified by name**: a name starting `Adult Reg:` is `family_adult` on both the group path and the name fallback.
  - **parent_id** is the paired weekend's cm_id. Pairing goes by the "Family Camp N" number in the name, then by the
    exact name after the prefix, and only then by identical dates, when exactly one weekend matches. Otherwise it is left
    empty and logged. Names come first because CampMinder's 2027 setup gives one Adult Reg session the next weekend's
    dates.
  - **Counts as Family Camp** (owner ruling 2026-10-14) for the camper journey, the daily person custom-values cohort,
    and Camperships (aid is `family_camp`; an unclaimed one takes its weekend's rules program; a household's Family
    Camp aid request resolves to the paired weekend when Adult Reg is its only enrollment,
    `api/services/financial_aid_session_resolver.py`). `counted_session` there is the one rule every aid read uses:
    cancelling the Adult Reg registration cancels the weekend's request, and CampMinder aid posted on the Adult Reg
    session is on the weekend's request. An unpaired one counts as itself.
  - **Its fee is its weekend's** (owner, 2026-12-23): the weekend's fee per adult (`family_rate_standard`), wherever a
    session's fee is read for pricing, whatever price is stored on it. A weekend with no fee gives none. The prices
    endpoint refuses a fee on one, and Manage › Registration gives it no box. One that matches no weekend (no
    `parent_id`, or a weekend that is retired or a holder) keeps its own stored price and its own box. The rule, and
    the AG one it follows (an AG session's fee is its main session's), is `bunking/session_fees.py`; the season-facts
    answer names the paying session as `inherits_from`.
  - **Takes Jotform intake** (owner re-ruling 2026-10-14): each Adult Reg session gets its own tab on Weekend › Setup › Jotform,
    beside the adult weekends (`JOTFORM_SESSION_TYPES`, `api/services/jotform_repository.py`), and its filings
    are matched against that session's registrations as an adult weekend's are. With no weekend board to hold a Requests
    tab, its queue is reviewed on the Jotform tab itself. A regular `family` weekend takes no Jotform.
  - **Shares its paired weekend's lodging board** (owner ruling 2026-10-14, OD-52): Adult Reg has no board of its own,
    but its enrolled adults appear on the Family Camp board the session's `parent_id` names. An adult whose household has
    people at the weekend joins that family's card (and counts as a bed); anyone else gets an own card, flagged
    `adult_reg`, with sharing "not asked". An own card is Returning on its household's Family Camp history or on an
    adult's own earlier adult weekend or Adult Reg; a family card never reads the adult's (owner ruling 2026-12-21). Read by `LodgingRepository.fetch_adult_reg_attendees`. The
    exported Family Camp roster places them the same way (`pocketbase/sync/family_camp_roster_adult_reg.go`, owner ruling
    2026-12-23). Adult Reg stays out of
    the adult board, the weekend list and summer metrics.

## Frontend AG Detection Best Practices
- Use `session.session_type === 'ag'` to detect AG sessions (not name string matching)
- Use `session.session_type === 'main'` to determine if AG area should be shown
- Use `bunk.gender?.toLowerCase() === 'mixed'` to detect AG bunks
- Bunk names starting with `AG-` are AG bunks (reliable naming convention)
