# Metrics Module

Analytics dashboard for camp enrollment, retention, and trends. Separate from the bunking/solver pipeline.

## Architecture

```text
Frontend Pages → React Query hooks → FastAPI Router → Domain Services → MetricsRepository → PocketBase
```

**Backend** (`api/`):
- **Router**: `routers/metrics.py` — single router at `/api/metrics` with 17 metric endpoints, plus `POST /cache/invalidate`
- **Services**: One per metric domain, receive a repository via constructor injection
- **Repository**: `services/metrics_sql_repository.py` (`MetricsSQLRepository`, direct SQLite reads of PocketBase's database) by default; `services/metrics_repository.py` (`MetricsRepository`, the PocketBase HTTP API) when `METRICS_SQL_ENABLED` is not `true` (`_create_repository` in `routers/metrics.py`). Both return objects keyed by `cm_id`
- **Threads**: a page is computed off the API's event loop. The route reads the metrics cache, hands the whole computation to a metrics thread (`compute_off_loop` in `routers/metrics.py`, over `run_in_metrics_thread` in `services/metrics_sql_connection.py`: two threads, each with its own read-only SQLite connection) and stores the result. A new route does the same, and is added to `READS` in `tests/unit/api/test_metrics_event_loop.py`
- **A read that failed is never an empty answer**: both repositories raise it, and the route answers 502, so the browser asks once more (`PocketBaseRoute`; a SQLite file that could not be read counts too, our own wrong SQL does not). Where this season's figures stand without the part that failed, the service goes on and names it in the answer: `not_loaded` (Forecast and its programs), `prior_unavailable_reason` with `season_dates_unreadable` or `registration_dates_unreadable`, `has_cancellation_data: false` (a year on Trends), `dates_unread` (the earlier seasons Trends' retention is not compared with). The page says so in one line, its files say it too, no figure or word is made up in its place (no NEW, GONE, "no match", "not set"), and `MetricsCache.set` never keeps such an answer.
- **Schemas**: `schemas/metrics.py`, `schemas/velocity.py`, `schemas/forecast.py`, `schemas/day1.py` — Pydantic response models

| Service | Endpoint | Purpose |
|---------|----------|---------|
| `retention_service.py` | `/retention` | Two-year comparison, all demographic breakdowns |
| `registration_service.py` | `/registration` | Single-year enrollment by gender, grade, session, demographics |
| `velocity_service.py` | `/velocity` | Week-over-week enrollment curves with prior year overlay |
| `forecast_service.py` | `/forecast`, `/forecast/week-options` | Budget goals, revenue projections, by session and by program length |
| `forecast_programs.py`, `family_camp_people.py` | `/forecast/programs` | Forecast's weekend and Bay Area programs, apart from every summer number |
| `day1_service.py` | `/registration/day1` | Enrollments signed up for in the first 24 hours of each registration tier (opening day to 9am the next morning) |
| `cancellation_service.py` | `/cancellations` | Prior status + re-enrollment analysis |
| `waitlist_service.py` | `/waitlist` | Four-category waitlist analysis |
| `historical_service.py` | `/historical` | Multi-year trends (default 5 years) |
| `retention_trends_service.py` | `/retention-trends` | 3-year retention transitions |
| `drilldown_service.py` | `/drilldown` | Chart click-through to attendee lists |
| `session_availability_service.py` | (separate router) | Enrolled campers against each session's typed Max (`session_max.py`). The page leaves out an all-gender cabin that is over and that nobody was enrolled in or waiting for |

**Shared utilities**: `breakdown_calculator.py` (generic retention/registration aggregation), `extractors.py` (demographic field extraction), `session_context.py` / `session_utils.py` (session type filtering), and `api/utils/session_metrics.py`, the one session resolver every metric uses (#3210): session-type constants, the summer teen window, AG parent folding, and `SessionPick` / `match_lineage_in_year` / `resolve_scope_ids`, which find a picked session in another season by its session lineage (`docs/reference/session-lineages.md`): a kept id, or a lineage row for a renamed one. Today's rows, Velocity's prior line and session summaries, Forecast's rows and Retention's pick all pair seasons through it. `/registration` and `/drilldown` count a picked session alone unless asked for `all_parts` (Today, Overview and Geo ask), which counts every part of a session that runs in parts. Overview's Session Details with no session picked asks `GET /api/metrics/session-pairs` (`overview_pairs_service.py`) for the splits and merges, built from Today's own matching functions, so each camper counts once and the words, folds and breakdowns match Today's. The frontend pairs seasons by the same table through `GET /api/metrics/session-lineages` (`useSessionLineages`, `utils/sessionLineage.ts`), with no copy of the rule in TypeScript. Metric responses, that one included, are cached; nothing clears the cache when the lineage table changes (today it changes only at PocketBase boot).

## Frontend (`frontend/src/pages/metrics/`)

Three sections via `MetricsLayout.tsx` with sticky two-level navigation. Above every page the layout shows a scope line saying what the page counts (`scopeLine.ts`) and a freshness chip (`AnalyticsFreshness`, `useAnalyticsFreshness`). A season with no enrollment rows yet (`useSeasonHasRows`) shows one line instead of the page (`SeasonEmptyState`, e.g. "No enrollments yet for 2027 — view 2026"), #3219:

| Section | Pages |
|---------|-------|
| **Registration** | RegistrationOverview, GeoAnalysis, WaitlistAnalysis, SessionAvailability, ForecastPage, CancellationAnalysis, Day1Page |
| **Retention** | RetentionOverview, SessionFlowPage (Sankey), BunkRetentionPage (heatmap), StaffCabinAnalysisPage |
| **Trends** | TrendsOverview (multi-year), VelocityPage, CancellationVelocityPage |

**Two session pickers** (`MetricsSessionSelector`): Who (All Summer, At Camp and its sessions, Quests and each quest, Teens, SCIT, TLI; no lengths) and Length (All lengths, then each length a live camp session runs in the viewed season, plus the one picked). The URL is unchanged, so saved links work: `?duration=3-week` with no view means At Camp and 3 Week; Who reads At Camp and Length reads 3 Week. Length works with At Camp only. For All Summer, Quests, Teens or a teen program it is greyed and reads "Length: At Camp only"; with one camp session picked it is greyed and reads that session's own length ("Length: 2 weeks"; `lengthScopeOf` and `metricsControls().length`, the app's reason-inside-the-control pattern). Picking anything but At Camp in Who clears the length, because every setter in the context deletes `duration`; Length's All lengths is `setViewMode('sessions')`. A link that names a session or a teen program beside a length reads as the session or program, as the pages count it (`metricsFilter` already sends no length beside a session); a link that names a view beside a length reads At Camp and that length, because `activeSessionTypes` counts a length as At Camp whatever the view says. The same words feed the title line, the print header and Retention's "follows": `scopeWords` in `pages/metrics/scopeLine.ts` ("2027 · At Camp · 3 Week", "follows 2026's At Camp 3 Week campers"). A camp session or quest reads by the short name stored for it that season, else CampMinder's (`pickedSessionName`, `utils/sessionName.ts`), in the picker and everywhere the pick is repeated: the title line, the print header, Today's title and Session fill, the parts of a split (`usePickedParts`), the "To compare fairly" line and Session Flow's boxes, each side by its own season. The URL keeps the CampMinder number. The open Length list says how each pick compares with the season the page sets this one against (Compare's year on Registration while it works, else last year). On Today and Forecast it says each session keeps its own match and the length as a whole compares (`lengthOnlyFilters`). Bunk and Staff Analysis do not use the session filter, so they show one greyed face that reads both ("At Camp · 3 Week · not used here"). The kit `Picker` gained `PickerOption.note`, `footnote` and `align="end"` for the Length list, and its `analytics` look is the Season picker's compact size.

**State management**: `MetricsSessionContext` uses URL search params (`session`, `view`, `compare`, `duration`, `teen`, `teen_pipeline`) for session filtering across all tabs. View modes: `sessions` (default, camp types), `quests`, `all`.

**Session lengths** (`duration`): `1-week` (1-7 days), `2-week` (8-14), `2.5-week` (15-18), `3-week` (19-21) and `4-week+` (22 and up), counted in calendar days, first and last included. Defined twice, matched by a test: `get_session_length_category` / `SessionLength` (`api/utils/session_metrics.py`) and `getSessionLengthCategory` / `DURATION_CATEGORIES` (`frontend/src/utils/sessionUtils.ts`). An all-gender cabin has its session's dates, so its length; an embedded session has its own. A length counts camp sessions only, everywhere (owner, 2026-12-22): no Quests, and no teen programs, which change length apart from camp's (27 days one season, 20 the next). `LENGTH_SESSION_TYPES` says so once on each side (`session_metrics.py`, `sessionTypePredicates.ts`; a test holds them equal), and the filter, the length tables, Overview's two length charts and their lists all read it (`session_length`, `hasLength`). With All Summer picked the charts say under them that Quests and Teens are not in them; with Quests or Teens picked there is no length chart. The session filter lists no length that only teen programs run. A saved link to a length the season has no camp session of reads "No 4-week+ program in 2027" on Registration's Overview, Geographic, Waitlist, Availability and Cancellations and on Trends' Velocity and Cancellations (`MetricsLayout`); Today says so itself. Where a teen program of that length does run, the words say it was camp sessions that did not: "No camp session of 4+ weeks in 2027. Teen programs are under Teens." with Teens a link to the same page and seasons with `view=teens` and no length. One helper writes the words for every page and Today (`utils/noProgramIn.ts`); the server says which case it is in `length_teens_only` (on the three responses) and `TodayLengthComparison.teens_only` (`season_ran_teens_of_length`, `season_pairing.py`; a teen program CampMinder no longer returns does not count). All Summer and Teens with no length picked still count the teen programs.

**A length one season did not run** is no program there, never all gain against 0: the registration, cancellation and waitlist responses carry `length_not_run` (a `duration` was asked for and the season has no camp session of it with campers or still listed in CampMinder, `season_ran_length` in `season_pairing.py`, the rule `compare_length` uses). Overview, Geographic, Cancellations and Waitlist then read "No 2.5-week program in 2026" in place of the comparison (`lengthNotRunLine`, "No camp session of 4+ weeks in 2025" where only a teen program ran it), the same way round when this year ran none; Trends does so when last year ran none (its other seasons are series, and a link to a length this year lacks is not gated there). Trends' multi-year series keep drawing a season with none as zeros. Velocity and Trends › Cancellations carry the same two fields on each prior year: one that ran none of the length has no line and no figure, and By Session says so.

**Hooks**: `hooks/useMetrics.ts` — one hook per endpoint (`useRetentionMetrics`, `useRegistrationMetrics`, `useHistoricalTrends`, etc.); velocity has its own (`useVelocity.ts`, `useVelocityChartData.ts`). All use React Query with `keepPreviousData` for smooth filter transitions.

**Components**: `components/metrics/` — `MetricCard`, `BreakdownChart`, `RetentionRateLineChart`, `DrillDownModal`, `ComparisonSummaryTable`, `SessionDetailsTable`, `AnalyticsFreshness`, `SeasonEmptyState`, etc.

## Key Data Dependencies

| Metric | Source Tables |
|--------|--------------|
| Retention | `attendees` + `persons` + `bunk_assignments` + `camp_sessions` |
| Registration | `attendees` + `persons` + `bunk_plans` |
| Velocity, Day 1 | `attendees` for every season, with the day applied from `attendees.created`, the time an unfinished form was sent in (`attendee_status_history`) or the registration form's time (`applications.py`); never the nightly `enrollment_snapshots`. Velocity's Enrolled view: also each camper-session's first charge in `financial_transactions` (`day_enrolled.py`) |
| Cancellation Velocity (Trends > Cancellations) | `attendees` for every season: a cancelled, withdrawn or dismissed record's `enrollment_date` (`LEFT_STATUSES` in `reconstruction.py`, as Registration > Cancellations); never the snapshots or status history, which start in 2026 |
| Waitlist/Cancellations | `attendee_status_history` + `attendees`. Cancellations' days to cancellation and registration month: the day applied, as Velocity and Day 1 read it, with the first charge in `financial_transactions` (`applications.py`). Its lists show that same day as Registered (`CancellationService.applied_days`) |
| Trends (yearly Cancelled, Cancel %) | `attendees` final status `cancelled`, the same count as Overview (decision 10, #3207); never status history, which starts in 2026. A move inside a session is not one (`who_left`) |
| Forecast | `attendees` + `financial_transactions` (the day a camper was enrolled) + `bunk_plans` + `config` (budget goals, session fees) |
| Forecast's weekend and Bay Area programs | `attendees` + `financial_transactions` (the day enrolled, and who was billed an infant's fee) + `persons` + `person_custom_values` (the adults a family says are coming) + `family_camp_adults` + `camp_sessions` (prices) + `config` (goals) |

## Metrics-Specific Patterns

- **Parallel fetches**: Services use `asyncio.gather()` for all independent repository calls; repository uses `asyncio.to_thread()` for synchronous PocketBase SDK
- **Batched queries**: Large person ID sets split into batches: `BATCH_SIZE = 100` in `MetricsRepository` (PocketBase filter length), `500` in `MetricsSQLRepository` (SQLite parameter limit)
- **Session type constants** (`api/utils/session_metrics.py`): `DISPLAY_SESSION_TYPES` (main, embedded, ag, quest, scit, tli — teens gated to the summer window), `BUNK_SESSION_TYPES` (main, embedded, ag — cabin heatmaps only), `SUMMER_PROGRAM_SESSION_TYPES` (main, embedded, ag, quest — counts toward years at camp). Family Camp (`family`, `family_adult`) is never in summer metrics
- **The view, length and picked session choose LAST year's group only** (Retention, owner 2026-12-22): a camper of that group has returned when they are in any summer program this year (camp, quest or teen, with the summer-window gate), whatever is picked. `RetentionService` reads the returned pool from `resolve_cohort_session_ids(..., None)` (the pool "Retention by <last year> Session" and Session Flow already used), `RetentionTrendsService` reads a transition's year-returned-to through `returned_to_ids` (while `cohort_ids`, the group a rate follows and `enrollment_by_year` counts, stays narrowed), and `DrilldownService._gated_returned_person_ids` takes no scope, so a card's list holds its card's people (a picked session narrows every list's base to what the page reads for it: `season_pairing.py`, its lineage match with the embedded sessions added to it). "Returning Campers by Gender" counts the campers who returned, so its click sends `returned_only`. Aged-out rules are unchanged.
- **Every pick has Retention's camp to teen transition** (owner, 2026-12-22, #3659): any summer program this year counts as a return, so a rising 10th grader of an At Camp, Quests, length or one-session group can go on to a teen program. The "Include camp → teen transition" box is usable for every pick (`scopeHasTeens` in `MetricsSessionContext` is always true), `RetentionService`, `RetentionTrendsService` and `DrilldownService` read the flag with no scope test, and Retention by Grade always has its grade 10 point. With the box off every headline is unchanged (grade 10 aged out). A length's group is still camp sessions only (no teen camper in it), and with a length picked "Retention by <this year> Session" lists the teen programs again (`_compare_types`).
- **Trends' Total Change and Avg. Annual Growth with a session or a length picked** read from the first season that ran it (`trendChange`, `pages/metrics/trends/trendChange.ts`): a season before it has no campers, so the first season is not a gain from nothing. With only one such season both cards show a dash and "First season of this session" (or "length"). With neither picked they read the first season shown, as before. The Year-by-Year table follows it: that first season's **vs final** is a dash (`onePick` in `buildYearRows`).
- **Trends' live row waits for its own figure**: while last year's same-day read is loading, failed, or still the last pick's (`isPlaceholderData`), this season's **vs final** cell is blank (`changeWaitsYear` in `buildYearRows`), never against last year's final. A finished season (`prior_basis` `final`) doesn't wait. When that read failed, one line above the cards says the change is not shown, with Try again for that read alone (`failedReads`). The page dims (`Busy`) until both the by-year and the retention reads show the current pick, because the Year-by-Year table mixes them; `steady` keeps the table's sort and the ticked box through it.
- **Two facts a retention answer carries so the page needn't guess them.** `season_live`, on a season's own read: is it still registering? "So far" and "Not yet returned" follow it when last year's read, which also says it, failed. `base_season_total`, on every retention read: the base season's whole summer, whatever is picked. At 0, last year's by-session rates measure nothing (those rows count last year's campers and read 0%), so "Retention by <this year> Session" shows a dash and not a gain.
- **Aged-out logic**: Grade >= 10 excluded from retention base (no eligible session to return to)
- **Demographics**: Use normalized fields when available (`normalized_school`, `normalized_city`, `normalized_congregation`), fall back to raw fields. A school or city list reads the same extractor as its chart, so a camper counted under the name as typed is on that name's list. `normalized_city` always keeps the state the family typed: a town the city list lacks there stays "Venice, CA" and has no map spot until staff give it one, never Florida's. A camper the nightly hasn't named yet gets the town's name as the season is read (`services/home_towns.py`, in both repositories' `fetch_persons`), so a town is never two rows until the next morning. That name is the one the town's other campers have at that moment, also right after staff rename it; a town's first camper gets what the nightly would give
- **Towns abroad**: `by_city` rows carry `abroad`, true when every camper of the row lives outside the US by the household's country. A bare "Dublin" is then International in Regions and has no map spot but a saved one; its name alone would make it the one in the East Bay
- **Synagogue answers that are a sentence about the family** (`services/other_answers.py`): without `metrics.geo` they are one last row, "Other answers", with the count and without the words, on every page, list and CSV. The metrics cache is shared, so it holds the full answer and the route makes each reader's after it. A name staff settled on Geographic Data keeps its row. The word test is `bunking/geo_normalizer/family_answers.py`. The camper page reads `persons` from PocketBase itself, so `pocketbase/geonames/family_answers.go` does the same there, as "Other answer", since a row is one camper (owner, 2026-12-27); both run `tests/fixtures/family_answer_cases.json`
- **Spots of towns abroad** (`GeoService.find_towns_abroad`): the place list holds US towns only, so after a run of Normalize Geo for a synced season each new town abroad is looked up on OpenStreetMap, once. Only the town and its country go out, and only when the name is nothing but a town and all its campers live in that one country. The spot is a `geo_overrides` row with a `nominatim_status` and an `address_country`, which nothing else writes together (`is_nightly_spot`). It approves nothing: the name waits on Geographic Data as before, and a name staff decided about is never asked for. A namesake elsewhere in the country that may be meant gives no spot. The same name in another country is looked up as a town of its own, and a season whose campers with that name live elsewhere, or in more than one country, gets no such spot (`_without_other_countries`). One request a second and 50 a night, both seasons together; without an answer the next nights ask again, for a week
- **The counselors' names** (`services/bunk_staff_service.py`, `GET /api/metrics/bunk-staff`): the staff table is admin only, because it holds pay and contracts. `staff.hiring` gets each cabin's counselors by name, for Staff Analysis and for the box on a Bunk Analysis cabin, and only an admin's answer says who resigned or was dismissed (owner, 2026-12-27 and 28). It asks PocketBase for those fields alone, and isn't cached, so the staff table is not in `METRICS_READ_TABLES`. Bunk Analysis opens for everybody, so it asks only when the user holds `staff.hiring`; without it the box has no counselors
- **AG sessions**: Linked to parent via `parent_id`; metrics for AG fold into parent main session
- **Card and list count the same campers**: each Cancellations card opens a `/drilldown` breakdown that reads the card's own rule. The four "status before cancelling" lists share `classify_prior_status`, and a picked session goes through `resolve_scope_ids`, as the card's does. Status history holds every program's changes, so both read only the changes on the sessions in scope: leaving another session, or Family Camp, is not this one's "Was Enrolled". Re-enrolled follows the pick too: its card counts who came back (from cancelled, withdrawn or dismissed) at any summer or teen session and is enrolled in the picked scope, as its list does. The Waitlist page's lists ask for `all_parts` when a session is picked, so they hold every part of a program, as its cards count. Overview's Total Cancelled opens the same breakdown with a filter of `cancelled` only, and its card and list count every part through `all_parts`. On Retention a picked session chooses last year's group on the lists by lineage, as it does on the page (its id is this year's and means nothing last year). The list behind a "Retention by <this year> Session" bar follows the bar: that session and its AG cabins this year, any summer program last year, aged-out campers left out; the view, length and session picked don't narrow it. `test_card_equals_list.py` holds the clickable figures on Overview, Waitlist, Cancellations and Retention to their lists, and names the one that is longer than its list on purpose (owner, 2026-12-23): "Enrollment by Session Length" counts a camper once per session, as the length table does, and on At Camp the same line under both says so (`camperSessionsLine`)
- **A waitlist wait is read from the session the offer was for** (`WaitlistService._compute_waitlist_duration`): from the day the camper applied for that session to the day of its record's latest status, or the day the change was seen when that is earlier (the status has moved since, even if it came back to the same one). A camper with several offers counts once, by the first answered
- **Session swaps** (`api/utils/session_swap.py`): a cancelled camper with any enrolled record in the season, no time window (decision 46). Swaps + true departures split the cancelled exactly as still-enrolled / not-enrolled do, on the caller's scope. Registration > Cancellations counts campers; Trends > Cancellations counts cancellations, so its note's `session_swap_count` is cancellations whose camper swapped, a share of `cancelled_to_date`, and `departed_camper_count` is the campers behind the rest, each once
- **Number formatting** (frontend): every displayed number goes through `utils/numberFormat.ts` (separators, one-decimal percent, U+2212 minus; decision 43). Definitions are numbered notes via the kit's `DefinitionNotes`/`DefRef`, never hover text (decision 11)

## Same Point Last Year (decision 7)

While a season is live, a prior season is compared at **the same registration day**, on an opening date too. After
the season, prior seasons are compared at their final. Two questions, one place each:

- `api/services/day_enrolled.py` — **who was enrolled on a past day**, for every page that counts enrolled campers
  (owner, 2026-12-22): Forecast, Today, Overview, Geographic, Retention, Trends › Overview, Velocity's Enrolled view and
  Cancellations' "still attending". The office approves an application a day or more after the family applies, so
  counting by `effective_date` runs ahead. `fetch_by_day_enrolled` redates each record: enrolled now = the Pacific day of
  `enrollment_date`, or of the first charge for that camper and session if earlier; cancelled, withdrawn or dismissed = the first
  charge, else `effective_date`, leaving on `enrollment_date`. The charge is the first positive `financial_transactions`
  row for the person and session (`fetch_first_charges`), whatever its category. `enrolled_on(records, day)` then splits
  them into enrolled and left, and refuses a record that was not redated. Redate BEFORE `people_once` or `read_season`:
  both read the dates. `tests/unit/api/test_counting_rule_guard.py` keeps pages from reading the raw dates.

- `api/services/same_point.py` `read_live_same_point(repo, year, today)` — the season's registration day
  while it is live (`point`), which is the day a prior season is read at. No `point` means "compare with
  finals", or no comparison when the season's dates can't be used (`unavailable`). **Live ends the day the season's last summer session starts** (PM-8 A, owner 2026-10-25;
  `season_end`): the latest `start_date` among the sessions summer metrics count
  (`DISPLAY_SESSION_TYPES`, SCIT/TLI only inside the summer window, never Family Camp). A season with
  no readable session start dates falls back to `SEASON_WEEKS` weeks from the anchor, and logs it.
  `SEASON_WEEKS` is otherwise only a chart extent (Velocity's x-axis, Today's Pace curve) and the fewest
  weeks Forecast's menu lists.
- `same_day_point(repo, year, today)` — the same registration day with no season end: **Today**'s
  rule. Today never compares with last year's final; with no anchor on either season it has no
  comparison and says so (`prior_unavailable_reason`), never a substitute. Today's hero asks
  `/registration?same_point_of=<season>&same_point_all_year=true`, which answers `prior_basis:
  'unavailable'` instead of a final when there is no day to read.
- **A length picked on Today or Forecast** is a plain filter (owner, 2026-12-23): both tables stay, cut to that length, and
  no row's figure moves. The answer is worked out for the whole season, then cut (`cut` in `today_service.py`, `of_length`
  in `forecast_comparison.py`), and a test holds every row to the one with nothing picked, on both pages. Each session
  keeps its own match; By program length shows the length's one row, against every session of it. So the two can end on
  different changes, and each heading says what its table compares. The session rows have a total of their own once there
  are two lines, and it counts the length's own "Not offered" and "Second place" rows. A split into two lengths
  keeps its comparison on the row it is on with nothing picked: the total then says how many campers it compares
  (`compared_enrolled`), never half a program against the whole.
  Today's headline and Pace compare the whole length (`compare_length` in `season_pairing.py`; no quests or teen
  programs), and say so when a season ran none that long.
- **Today by program length** (`build_lengths` in `today_service.py`, `lengthFill` in `todayModel.ts`, owner, 2026-12-22), the
  table under Session fill: its camp sessions grouped by their own length, each length beside every session of it last
  year. The lengths add up to Session fill's total; when a length only one season ran, one muted line says how, as on
  Forecast. Follows the Fill switch; a length with a goal or beds missing says which session waits. Not shown with
  a session picked, nor for Quests or Teens; with All Summer it counts the camp sessions only.
- **Session fill's total** is Forecast's (owner, 2026-12-23; `build_total` in `today_service.py`): every session this year
  against every one last year, new and not-offered ones included, by the same functions (`total_priors`, `outside_rows`
  and `compared_with_partners` in `forecast_comparison.py`) and with the same grey rows, only when needed. So it equals Pace's
  point and the lengths' sum, and a test holds them together (`TestTodaysTotalIsForecasts`). With a session picked, the
  session's own rows make the total. % of goal still counts only sessions with a goal.
- **Forecast** live mode takes its prior read day and `prior_basis` from it, and drops the Week-0 lower bound, since a negative day there is a real
  "N days before the anchor". Week mode is always same point.
- **The waiting line** (owner, 2026-12-22): after an opening, this year waits for approvals last year already had. While
  more than 25 campers in scope have status `applied`, Today, Overview and Forecast (today's count, live season) show
  "N waiting for approval, so this will rise" and draw changes against last year grey (`useWaitingForApproval`, the kit's
  `WaitingLine` and `WaitingScope`). It goes by itself at the next sync; Cancelled keeps its colour.
- **Forecast at Day 1 of an opening** (`opening=priority|early|open`, in place of `day_offset`; owner, 2026-12-22): a
  running total of everyone enrolled by the end of the day after that opening, when the first day's sign-ups are
  approved. Each season is read at the day after its own opening, never at a count of days since the anchor. The dropdown offers it once that day comes, among
  the weeks by date: just before its own week, after the full week before it. A season with no such opening has no
  figure to compare.
- **Forecast's weeks and Final** (ruling 227 and question 260, owner, 2026-12-27): the weeks go on to the one the season's
  last weekend or Bay Area program starts in (`_last_listed_week` in `forecast_service.py`), week 41 at the least, because
  the fall programs sign people up after summer. A program nobody is enrolled in holds no week open. Today stays until
  that week is over; then the last choice is Final, the read with neither `day_offset` nor `opening`: who is enrolled
  now, beside last year's final for all of summer and every program that has started. Pace and Velocity stay at week 41.
- **Forecast's menu** (`SnapshotDateSelector`, the kit's `Picker` with `pinned`): the weeks scroll, under the month each
  starts in, and the key dates stay in view below them: Today, each opening with its Day 1 and its week, and Final. An
  opening's week is in both places. A season with a newer one opens on the week today is in there, even while its own
  weeks still run, so its own Today is a pick (`week=today`). The pick is in the link (`week=35`, `week=early`,
  `week=final`; `useForecastPoint.ts`), so changing season keeps it; the page's own choice is never written there.
- **Forecast by session** pairs each session as Today does (owner, 2026-12-22): both pages read
  `api/services/season_pairing.py` (the lineage match with its all-gender cabins, plus the embedded sessions with no
  match this year that it contains). 2yr Prior reads the season before by the same rule, each season paired with this
  year directly. An all-gender cabin counts inside its session's row (enrolled, waitlist, priors, goal, revenue) and is
  listed under it, muted. A total's prior is the season's whole scope, counted in places (a camper in two sessions
  counts in each), so what the rows leave out gets a muted row of its own, only when there is any: sessions nothing
  this year continues, and the second place of a camper a split's (this year) or a merge's (last year) row compares once
  (`outside_rows`). A session with no match has no change of its own, so a note under the table names it.
  A total's goal side follows Today's total (owner, 2026-12-22; `fillTotal` in `todayModel.ts`): Goal, % Goal, vs Budget
  and the revenue columns count only the sessions whose goal is complete (its own and every all-gender cabin's; 0 is not
  a goal), on both sides, so a session with none is left out of the campers too. `goal_enrolled` is the campers that
  % Goal divides; Enrolled stays everyone, and a note under the table says how many were compared and who is left out.
- **Forecast by program length** (`forecast_comparison.py` `length_table`), the table below it: every camp session
  counts under its own length, whatever its lineage, in all three seasons; an embedded session is never added to the
  one it ran inside. It counts each session's Max (`session_max.py`), never planned beds. A length last year ran none of says "no match" and shows
  its sessions' own comparisons. Not shown with a session picked. A past week reads every table on that day; goals and Maxes stay today's.
- **Forecast's weekend and Bay Area programs** (`forecast_programs.py`, #3696): a row is a session lineage, a weekend with
  its Adult Reg, or every Hebrew class. Last year is as many days after the program's own opening (`_opening`), and its
  final once this year's has started; each row says its own `prior_as_of_date`. Earlier programs no row continues are in
  `not_offered` and in the total. Goals are the `budget` config's `session_<id>` rows, and `type_hebrew`, typed on
  Manage › Registration beside the fees (one per B*Mitzvah session, under their one fee). `all_programs` adds the cached
  `/forecast` total for all of summer to the two sections, and has a goal only once summer and both sections do. The page
  (`ForecastPrograms.tsx`) shows them with All Summer picked and nothing narrower, below the Summer total.
- **A session's goal** adds its all-gender cabins' goals on both pages (`session_goals.py`, owner, 2026-12-22). When one
  of them has none, the session has none and says which is missing, never a partial total.
- **Overview** (`/registration?same_point_of=<season>`): the compare year is read at that day record by
  record (`enrolled_on`), so every breakdown can use it. The response says `prior_basis`, `day_offset`
  and `as_of_date`. A past waitlist cannot be rebuilt, so `total_waitlisted` is
  None on a same-point read. Cancelled counts the Cancelled status only, as Overview's final does.
- **Overview's session rows** (`/session-pairs`, `overview_pairs_service.py`): with no session picked, a split, a merge or an
  embedded session added in carries Today's figures, against whichever season Compare picks. Each season pairs straight with
  this one (`pair_season`), so a row reads the same sessions as picking that one does. An embedded session added in adds its
  places, as on Today: a camper in Session 2 and in 2a is two on the row, and one when Session 2 is picked.
  With a length picked nothing is linked or added in (the added session can be another length), so the rows add up to the card.
- **Geo** reads the same `/registration?same_point_of=` compare as Overview, and says which basis in
  Overview's grammar (`describeGeoCompareBasis`). A place's list of the compare year is asked for on that same day
  (`/drilldown?as_of=<as_of_date>`), with `picked_in` when a session is picked, so it is as long as the number it opened from.
- **A picked session on Overview, Geo, Cancellations, Waitlist, Retention and Today's cards** (owner, 2026-12-22 and 2026-12-26): the compare year is asked with
  the pick's own id and its season (`picked_in`), and the server reads the sessions it compares with (`pick_in_season` in
  `season_pairing.py`: the lineage match, every part, plus the embedded sessions added to it), each camper once and on one
  `by_session` row. `added_in` names the sessions added, each with its own figure, and one line under the comparison shows
  them (`useAddedIn`, `AddedInLine`). Leaving an added session is still leaving a session, so Cancellations counts a camper
  who left 2a and kept Session 2.
- **Cancellations** (`/cancellations?same_point_of=<season>`): cancelled by day N = a cancelled,
  withdrawn or dismissed record whose `enrollment_date` (its Pacific day, the one `enrolled_on` reads "left by
  N" from) is on or before the cutoff; "has other sessions", swaps and departures read who was enrolled
  then (`enrolled_on`); by session, grade, gender, time to cancel and registration month are
  computed over that set. The status before cancelling and Re-enrolled need status history: they read
  the changes detected by the cutoff only when the year's history starts by its anchor, and are None
  (no comparison, never a final) otherwise. A final read applies the same rule
  (`same_point.status_history_covers_registration`), so a season whose history was never kept shows no
  comparison on those cards while Total, Has Other and No Other keep theirs. The response carries the same basis fields as Overview.
- **Waitlist** (`/waitlist?same_point_of=<season>`): a past waitlist can't be rebuilt for a day, so
  while the season is live the answer is `prior_basis: 'unavailable'` and the tab shows no comparison;
  after it, or for a season with no registration anchor, `'final'`. Overview's Total Waitlisted keeps
  its own "no compare".
  Accepted and Declined are read from status history, so the compare response also says `offers_recorded`:
  false when that season's history does not start by its registration anchor (none, or part of the year
  missing): the same `status_history_covers_registration` rule as Cancellations, read from the data and
  never from a year. Those two cards then show no comparison, since their figure there means "not recorded".
- **Velocity** compares each prior line at the same registration day (`current_day_offset`). Its TODAY line
  (`today_day_offset`) ends on the same day the comparison does, the day the last
  summer session starts (`same_point.season_end`), not `SEASON_WEEKS` after the anchor.
  In the week-by-week table "`<prior>` same week" is that whole prior week, except on the latest row, which
  reads the same registration day as the seasons table at rest (`priorSameWeek`), so the two always agree.

**Applicants: who counts, and the day they applied.** Day 1 and Velocity's Applications view count applicants (owner,
2026-12-22), and both read `api/services/applications.py`, so they can't drift:

- **Who:** everyone who sent an application in, whatever happened next: enrolled, waitlisted, waiting for approval,
  cancelled, withdrawn, dismissed or none. Only `incomplete` is left out (`is_applicant`), and, in a
  season synced live, a form the sync saw go from `incomplete` straight to `none` (`fetch_cleared_forms`): nobody sent it
  in (owner, 2026-12-23). It still counts if its `effective_date` moved to the day it was cleared, because CampMinder
  moves that date when a form is sent in.
- **When:** the day the family signed up, not the day the office got to it. `effective_date` cannot say alone: it has
  no time, and bulk approvals overwrote it in 2023 and 2025. A season the hourly sync was already running for (any
  attendee of it `created` before registration opened, `synced_live`) reads `attendees.created`, less the sync's hour.
  An application counts from when it was sent in, not from when the form was started (owner, 2026-12-23), so one the sync
  first saw `incomplete` reads the time it left that status instead (`attendee_status_history.detected_at`,
  `fetch_sent_in_times`, less the same hour), and `effective_date`, which on some rows keeps the start day, is not asked.
  An older season reads the registration form's `last_updated` (`fetch_application_times`), from up to four days before
  the application date to the end of that day. Velocity takes the earlier of that day and `effective_date`
  (`applied_on`), and `effective_date` alone when nothing on file has a time. The day is never later than the camper's
  first charge for that session (`fetch_first_charges`): the 2020-21 bulk cancellations wrote their own day over
  `effective_date`, months after the camper had been charged.
- **Day 1** counts the moments from midnight of a phase's opening date to 9am the next morning. For an older season the
  application date must also be the opening date or the next day; with no form time it must be the opening date. Each
  camper counts once per category and once in the total, in every phase they applied in. Nothing here waits for
  approval. With one session picked, each earlier season counts its match plus the embedded sessions added to it
  (`scope_across_seasons`), which `added_in` names.

**Velocity has two counts, never one taken from the other** (owner, 2026-12-22). Both come from one read of the camper
records, for every season, the current one included; neither reads `enrollment_snapshots` (the nightly job keeps writing
them, as the record). Everything on the page follows the count that is picked.

**Velocity is one chart with the seasons beside it** (owner's pick, 2026-12-26; `components/velocity/VelocitySeasons.tsx`).
The table is the chart's key, its season picker, the figures and the hover card in one: it reads the day the pointer is
on, and rests on `current_day_offset`. `seasonView.ts` holds the model. At rest every figure is the answer's own
same-day one (`at_current_point`, `applications_at_current_point`, `prior_year_cancelled_to_date`), never a chart row; on
another day it is that day of each season's line. Before opening day no two seasons share a day (`_week0` squeezes each
run-up on its own), so a day pointed at there has figures but no change, and "Ahead or behind" starts at day 1. A ticked season the answer left out keeps its row, with dashes. Seasons
are laid over each other by registration day, so `prior_year_phase_markers` gives each compared season's own openings: the
page marks the days on which one season was open to all and the other not yet, and rings every earlier season's line at
the day it opened to all, where that is another registration day than this season's (`openingRings`; owner, 2026-12-27).
Only the most recent ring has words; the line under the table says what a ring is (`ringNote`).

- **Applications** (`gross_enrolled`, the default): each camper once, from their first application in scope. Nothing
  comes off it. A session row counts a camper once in each session they applied to, so the rows can add up to more than
  the total.
- **Enrolled** (`enrolled`): the camper-sessions enrolled on each day, dated by `by_day_enrolled` before anything is
  folded, so waitlisted and not yet approved campers are not in it. A day past the season's last chart day is pulled onto
  it. So the line ends a finished season on Forecast's final and today on Session fill's total; a test holds the three
  pages together (`tests/unit/api/test_velocity_enrolled.py`).
- **A program's row and the total:** a camper is one stretch per row (`people_once`), so a move within a program is not
  a cancellation, and Cancelled is Trends › Cancellations' figure (one dated after a finished season's last chart day
  aside: see below). A camper enrolled in two parts of a program counts once
  on its row and twice in the total, as Session fill and Forecast add them up (`_further_places`). The days between
  leaving a session and joining it again come off Enrolled only (`_times_away`), except between a program's parts.
- **Week by week** (`weekly_new`, `weekly_enrolled`, `weekly_cancelled`): New is applications in one view and newly
  enrolled in the other. Cancelled and Net Change show on Enrolled only.
- **Today › Pace** draws the Enrolled line, and reads last year from it on the same day.

**What a pick compares with, on Velocity and Trends › Cancellations** (owner, 2026-12-22; the rule is in
`analytics-counting-rules.md`):

- **A session row** (`prior_year_session_summaries`) is its lineage match plus the embedded sessions that season ran
  inside its dates and nothing this year continues (`pair_season(...).folds`, the rule Today and Forecast read), in every
  compared year. The figures are the sums, as places, so a camper in Session 2 and 2a is in both; `parts` holds each
  session's own four figures. A split's or a merge's row counts a camper once, the added sessions included, as Today's
  does, and a last part ("in more than one") takes the repeats off; its cancellations still add up. An added session has no summary of its own. A last-year session nothing continues and
  nothing contains keeps one, with `current_session_cm_id` null: "Not offered this year".
- **A picked session** reads the same sessions for the prior curve, the seasons table, the week table and the cancelled figures
  (`scope_across_seasons`, with their all-gender cabins). Applications counts a camper once across them, so the total can
  be a little under the row's sum; Enrolled counts places and equals it. Today's Pace reads this curve, so it follows.
- **A picked length** matches and adds nothing: `current_session_cm_id` is always null, and the summaries only name what
  the total counts. By Session shows this year's sessions alone and one total row that compares by the seasons table's own
  figures.
- **On the page**, a figure with sessions added in is the shared dotted `FoldedFigure`, and one line under By Session,
  or with one session picked under the seasons table, names them (`components/metrics/AddedInLine.tsx`), so nothing is
  only on hover. By Session's change bars (`buildPaceModel`) always add them in.
- **By Session shows Enrolled beside Applications**, after "vs", because the comparison is of applications. The Enrolled
  view has the one column.

**Same day, no next-day read.** Every page reads a prior year at the same registration day on the priority, early and
open dates too (owner, 2026-12-22).

**Overview's same-point compare mixes two bases (K13):** this season's live count against a rebuilt prior, and its note
says so.

**Cancellation Velocity has one basis.** Every season, the current one included, counts a camper on the
Pacific day they cancelled, from their own record (`_read_cancellations`). The line ends today, or on the
season's last chart day. A cancellation from before registration opened counts on the first day; one dated
after the last chart day is not on the line, so a finished season's final can be lower than Velocity's Cancelled, which
pulls it onto the last day to end Enrolled on Forecast's final.
A prior year is compared day with day. The week still running stops the prior year at that same day
(`priorWeeksToDate`).

## Week 0 (Pre-Registration Enrollment)

Week 0 captures enrollments that occur before the registration anchor date (priority_reg_date or early_reg_date). These are typically staff/board early-access registrations.

**How it works:**
- **Week 0 window**: Fixed 7-day period from `anchor - 7 days` to `anchor - 1 day`. All pre-anchor enrollments are bucketed here regardless of how far back they occurred.
- **`day_offset=-1`**: Sentinel value in the forecast API that maps to `week_number=0` via Python floor division: `(-1 // 7) + 1 = 0`.
- **Conditional display**: Week 0 appears in the forecast dropdown when `has_pre_anchor_enrollments()` returns true for that year, and on Velocity when anyone in scope applied (by `applied_on`) or was enrolled before the anchor.
- **Repository method**: `has_pre_anchor_enrollments(year, anchor_date)` checks attendees using the same date priority as `get_enrollment_date()` (`reconstruction.py`) — `effective_date` first, `enrollment_date` only when `effective_date` is empty.
- **Run-up**: Velocity's `_week0` squeezes a longer run-up into the 7 days, one scale for both counts, the rows and the gender lines. Each season's scale is its own, so a prior season is compared on the real day, before the squeeze.

**Key functions:**
- `_week_number()` in `velocity_service.py` — returns 0 for pre-anchor dates
- `format_week_date_range()` in `camp_calendar.py` — handles `week_num=0` as a special case
- `get_week_options()` in `forecast_service.py` — appends Week 0 at the bottom of the dropdown when pre-anchor data exists

## Adding a New Metric

1. Add Pydantic response model in `api/schemas/metrics.py`
2. Create service in `api/services/` following existing pattern (constructor takes `MetricsRepository`)
3. Add endpoint in `api/routers/metrics.py` with standard query params (`year`, `session_types`, `session_cm_id`, `duration`). Read the last two into one `Picked` (`read_picked`) and hand that to the service as `picked`; the sessions it counts in a season come from `season_pairing.py` (`scope_across_seasons`, or `read_picked_sessions` for a page that lists the picked session itself), never from a rule of the service's own
4. Add React Query hook in `frontend/src/hooks/useMetrics.ts`
5. Create page in appropriate `frontend/src/pages/metrics/` subsection
6. Register in `metricsNav.ts` for navigation
7. Service tests: mock `MetricsRepository` with `AsyncMock`
