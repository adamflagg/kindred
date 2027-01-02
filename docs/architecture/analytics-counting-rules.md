# Analytics counting rules

Owner's ruling, 2026-12-22. Read this before adding or changing any Analytics number that counts sign-ups, enrolled campers or
cancellations, or that compares one season with another.

**The rule: decide which question the number answers, and count it that one way in every season, on both sides of every comparison.**

## Three questions, three ways to count

| Question | Who counts | Counted on | Where |
|---|---|---|---|
| **When do families sign up?** | Everyone who applied, whatever happened next | The day they applied | Day 1, Velocity's Applications view |
| **Who has a spot?** | Enrolled campers | From the day they were enrolled until the day they left | Forecast, Today, Overview, Geographic, Retention, Trends > Overview, Velocity's Enrolled view |
| **Who left?** | Cancelled campers | The day they cancelled | Registration > Cancellations, Trends > Cancellations |

- **Applied is the default for anything about timing.** Families decide when they apply. The office decides when it approves, and a week
  of slow approvals would bend the curve.
- **Forecast counts enrolled because it feeds the budget**, and finance's own sheet counts enrolled campers. Every other page about who
  is coming counts enrolled too, so one session shows one last-year figure wherever it appears.
- **Never the mix**: campers who got a spot in the end, counted from the day they applied. It is neither question's answer, and it runs
  high around an opening.

### Sign-ups in detail

- Every applicant counts: enrolled, waitlisted, waiting for approval, or since cancelled. Only an unfinished registration
  (`incomplete`) does not.
- **A form started, never sent in, and then cleared in CampMinder is not an applicant either** (owner, 2026-12-23: "if people are not
  actually applied, they aren't applicants"). The sync sees it go from `incomplete` straight to `none`. One exception: CampMinder moved
  the form's own date to the day it was cleared. It does that when a form is sent in, so that one was sent in and cleared between two
  syncs, and it counts. Only a season synced live can tell: `attendee_status_history` misses the forms cleared earlier, so older seasons
  still count theirs.
- **The day applied is the day the application was sent in**, not the day the family started the form (owner, 2026-12-23). A form
  started on the opening day and sent in two weeks later counts two weeks later, on Day 1 and in Velocity's Applications view.
- **Day 1** is the first 24 hours of each registration phase, 9am to 9am, each camper once per phase.
- **Velocity has two views.** "Applications" (once called Gross) is everyone who applied, and the page opens on it. "Enrolled" (once
  called Net) is who had a spot on each day, so it belongs to the next section. Neither is ever taken from the other.
- In the Applications total each camper counts once. In its session rows a camper counts once per session, so rows can add up to more.

### Enrolled in detail

- Someone who had applied but was not yet approved on the day shown is not enrolled on that day, in either season.
- **Units.** Forecast, Today's Session fill and Pace, and Velocity's Enrolled view count camper-sessions: a camper in two sessions counts
  twice. Today's headline, Overview, Geographic, Retention and Trends > Overview count each camper once. So pages agree session by
  session, and their totals can differ. Pace's last point is Session fill's total, and so is Forecast's By session total.
- A camper let in from the waitlist counts from the day they got the spot, not the day they applied.
- **A camper who leaves a session and joins it again later does not count for the days between** (owner, 2026-12-26), as when they
  leave its all-gender cabin in March and join its other cabins in April. Velocity and Trends > Cancellations count no cancellation
  for them either: they moved inside the session.
  A program that ran in parts is the exception: its row counts the camper throughout.
- **Weekend and Bay Area programs** are in Forecast's own two sections and in no summer number (#3696). A Family Camp weekend counts
  people: its children, the adults each family says are coming, and adults who signed up on their own, in every season
  (`api/services/family_camp_people.py`). When siblings' forms give different numbers, only the forms of children on that
  weekend are read, a 0 says nothing, and if they still differ the family's named adults count. An adult a family's form
  names who also signed up on their own counts once. Every other program counts who is enrolled; Hebrew, a child once in each class.
- "This year" is the live enrolled count. Last year is who was enrolled on the matching day.
- A day is a day in California. CampMinder's times are UTC, so a cancellation at 9pm on the 5th is stored on the 6th and counts on the 5th.
- **Today > Newly enrolled goes by the calendar day,** midnight to midnight: its "today", its last 7 days and its waitlist joins. Elsewhere on
  that page the camp day, which starts at 9am, sets the Registration day and which day of last year a comparison reads.

### Cancelled in detail

- **Only a camper who left counts** (owner, 2026-12-28). One still enrolled on the same row (`lineage_row_map`: a session with its
  all-gender cabins, or the parts of one program) only moved inside it. That is no cancellation on any card, chart, rate or list, in any
  season, on both sides of a comparison: `who_left` in `api/services/reconstruction.py`. A camper who moved in one session and also left
  another counts, for the one they left. `tests/unit/api/test_enrolled_agreement.py` holds every page to it.
- On a past day this asks who was enrolled on that day: a camper who had left the all-gender cabin by then and joined the other cabins
  later counts as cancelled on the days between, on Registration > Cancellations and Overview.
- With a length picked, a row holds only the sessions of that length, as on Velocity: a camper who moved to a part of another length
  counts as cancelled in that view.
- **Which statuses.** Registration > Cancellations and Trends > Cancellations count Cancelled, Withdrawn and Dismissed (`LEFT_STATUSES` in
  `api/services/reconstruction.py`). Overview, Today and Trends > Overview count Cancelled only, which Overview and Trends > Overview
  say in a note. All three count as enrolled until the day they left (owner, Jan 1, 2027, for Dismissed), so Velocity's Cancelled, the
  spots given up, counts all three too.
- **Units.** Registration > Cancellations, Overview, Today and Trends > Overview count each camper once. The bars by session count a
  camper once per session, and Trends > Cancellations counts cancellations, so both can add up to more.
- **A camper who cancelled two sessions has one registration day, the earlier one** (owner, 2026-12-28), in the registration months and
  in the days to cancellation, which run to that registration's own cancellation. The camper list shows the same Registered day;
  its Cancelled day is the first of the two cancellations.

## Comparing seasons

- **Both sides use the same rule.** Never compare this year's enrolled campers with last year's applicants. The gap is small most of the
  year and large around an opening, while the office is still approving.
- **Compare day with day**, counted from each season's own opening.
- **A weekend or Bay Area program counts its days from its own opening** (owner, 2026-12-23). CampMinder has no opening day, so it is
  read from the applications: when the first came by the day after the season's last opening, the program opened with the season and
  uses its registration day; otherwise it opened the day of that application. When either year had an opening of its own, last year is
  read as many days after its own opening. Until someone applies, both years use the season's registration day.
- **Compare the right sessions.** See "What a pick compares with" below.
- **A cancelled session counts nowhere, and its match in the other season is not compared.** See "A cancelled session" below.
- **No exception on an opening date.** Last year is read on the same day there too, never through the next day.
- **While the office catches up, say so.** For a day or so after an opening, this year waits for approvals last year already had. Today,
  Overview and Forecast show "N waiting for approval, so this will rise" beside the comparison while more than 25 campers wait
  (status `applied` only, each camper once, in the scope of the number beside it, live season only), and the changes against last year
  turn grey. Cancelled keeps its colour: approvals don't move it.
- **Past seasons are not special.** If a season's data can't support the rule, say so on the page. Don't switch rules for that season.
- The number of days between openings differs by season. Lining seasons up by opening is a separate, later piece of work.

### A cancelled session

Staff mark a session cancelled on Manage > Registration (`cancelled_at`, owner, Jan 1, 2027). It and its sign-ups then count
nowhere in its own season: no list, picker, total, goal or revenue, on every date asked for. Both metrics repositories leave them
out. Only the lineage reads keep the session, so its match can still be found.

It still dates the summer: SCIT and TLI count when they overlap the main sessions' days, and those run from the first main
session on file to the last, cancelled or not (`running_sessions` in `api/utils/season_sessions.py`).

**Beside another season, the match of a cancelled session is not compared.** One place decides it, `left_out(season, year,
other_year, lineages)` in `api/services/season_pairing.py`: the sessions of one season whose every match in the other was
cancelled. A guard test (`tests/unit/api/services/test_left_out.py`) fails on a second one.

- Last year's match leaves last year's figure. This year's stays in this year's figure and leaves only the change.
- A match is the session lineage's, by its own season. SCIT and TLI match by program, Hebrew as one program. All-gender cabins and
  an Adult Registration go with their main session, and so does a session added in to one that is left out.
- A session that ran in parts is left out only when every part was cancelled.
- A session that is new, or no longer offered, was not cancelled: it counts in the change as ever.
- Where last season cancelled everything a total counts of this season, that total has no change, and a session no longer
  offered is no loss in it: a dash, in the rows and the total, and the line under the lengths says "nothing to compare, less
  3 weeks' 40 with no match". Each total by its own sessions (`nothing_compared` in `api/services/forecast_comparison.py`).
- A season with nothing left gives no comparison, in either direction. Never a 0, and no gain from zero.
- Retention and Session Flow follow people, who can return to another session: nobody is left out there. Only a note.

| | Pages | This year's figure | Last year's figure | Change |
|---|---|---|---|---|
| **Always comparing** | Forecast, Today, Velocity, Trends > Cancellations, Day 1, Trends > Overview's change beside each year | whole | without the match | like for like, so the three numbers do not always subtract |
| **Compare switched on** | Overview, Geographic, Waitlist, Registration > Cancellations | without the match | without the match | one column less the other |

Each page says which sessions, and why, in one note (`frontend/src/utils/notCompared.ts`). The server gives it the facts: in the
page's own answer on Forecast, Today, Velocity, Day 1 and Trends, and from `GET /api/metrics/not-compared` on the rest. On a page
with Compare, this year's answer is asked with `beside=<the other season>`; `same_point_of` says it already for the earlier
season. A list staff open from a figure is asked with the same `beside`, so it is as long as the figure.

## What a pick compares with

| Picked | Compares with | How |
|---|---|---|
| **A length** (2-week) | Every camp session of that length last year, as one total | At Camp sessions only: Quests and Teens have no length. Never session by session: a session can change length. Today's and Forecast's session rows are the exception, below |
| **A group** (At Camp, Quests, Teens, All Summer) | That group's own sessions last year | As one total: a session new this year counts, and so does one not offered any more, on Today's Session fill as on Forecast |
| **One session**, and each session row | The session its lineage names, plus last year's embedded sessions that ran inside its dates and that nothing this year continues ("added in") | `api/services/season_pairing.py`: `pair_season` for rows, `pick_in_season` for a pick. Don't write a second rule |
| **Several at once** (sessions, whole groups, or lengths) | Each picked session with its own match, each whole group with all it ran last year, each length with that length | One total, each camper counted once. The same rule per part, joined in `scope_across_seasons` (each session by `pick_in_season`); no rule of its own |

- Session rows add up places: a camper in Session 2 and in 2a, added to it, is in both. A total that counts campers counts
  them once. So does the row of a program that ran in parts in either season, the sessions added to it included.
- Name what was added in on the page, not only on hover.
- An added-in session is never also listed as "not offered". With a length picked, Today and Forecast list only the ones of that length.
- **Several at once is one value**, `Picked` in `api/utils/session_metrics.py`: `session_cm_id` and `duration` repeat in the address,
  and `whole_types` names the kinds picked whole beside single sessions. The order of ticking changes nothing, and a group ticked
  one by one reads as the group. A camper who left one picked session and is in another counts as cancelled, as with At Camp
  (`who_left`). Goals and Max add up, and the page says which session has none. Forecast lists only the picked rows, each figure
  unchanged. The page side is `frontend/src/utils/analyticsPick.ts`.
- **On Today and Forecast a length pick is a plain filter** (owner, 2026-12-23). By session keeps each session of that length with
  its own match, as with nothing picked. By program length shows that length's row, against every session of it last year. The two
  differ on purpose, and each table says what it compares. Today's headline and Pace compare the whole length.

Every Analytics page follows it (owner, 2026-12-26: Retention and Waitlist too, no exception): Today, Forecast, Overview, Geographic,
Waitlist, Registration > Cancellations, Day 1, Velocity, Retention, Trends > Cancellations, and Trends > Overview, in every season it
shows (`scope_across_seasons`), its retention rate included. A page sends the pick with the season it was picked in (`picked_in`) and
never maps it itself; the answer's `added_in` names what was added.

On Retention a pick is last year's group, the campers followed: the same campers Overview counts for it that year, so an added-in
session's campers are followed too. "Retention by <last year> Session" and Session Flow show each added-in session on its own. The year
before (last year's own rate) is read for the season on screen as well, so it is the rate Trends > Overview shows for those two years.
When that year before had nobody to follow (a session that first ran last year), Retention's cards and the All row show no change.
When nobody at all was at camp that summer, neither does "Retention by <this year> Session"; when last year itself had nobody, the Returned card
doesn't say how many had returned by this day.
Trends > Overview also names what was added in the season before its oldest row: that row's retention rate follows its campers.
A session's all-gender cabins are part of it, not added to it (`match_with_cabins`).

**A length is At Camp sessions only, everywhere** (owner, 2026-12-22): the Length filter, Overview's length table and length
charts, Forecast's length table, and the lists behind them. With All Summer picked the charts leave Quests and Teens out and say
so. The rule may change: it is one constant on each side, `LENGTH_SESSION_TYPES` in `api/utils/session_metrics.py` and in
`frontend/src/utils/sessionTypePredicates.ts`, and a test holds them equal.

## Which date to read

Field behavior: [campminder-date-fields.md](campminder-date-fields.md).

| Need | Read | Watch out |
|---|---|---|
| Day applied | `effective_date` | CampMinder's bulk approvals overwrote it on some 2023 and 2025 rows. The registration form's own time repairs those. The 2020-21 bulk cancellations did too: never later than the first charge for the session. In a season synced live, the sync's first sight of the record comes first; if it saw the form unfinished, its first sight of it sent in replaces both |
| Day enrolled, still enrolled | `enrollment_date` (PostDate), or the first charge for the session if earlier | |
| Day enrolled, since cancelled | The first charge for the session; else the day applied | Cancelling overwrites `enrollment_date` |
| Day cancelled | `enrollment_date` of the cancelled record | |

`enrollment_date` and a charge's time are moments in UTC: read them with `pacific_day` (`api/services/camp_calendar.py`), never their first
ten characters. `effective_date` is already a calendar day: never shift it.

**Do not use:**

- `enrollment_date` as a sign-up date. It is the date of the current status, so it moves.
- The nightly `enrollment_snapshots` as a sign-up or enrolled count for a day.
- `attendee_status_history` to count sign-ups or enrollment. It starts in February 2026, so no earlier season can be counted that way. It
  is right for what only it knows, such as the status before a cancellation, when an unfinished form was sent in, or that one was cleared
  without being sent in. That dates an application or rules one out; it never adds one.

## Where each page stands

| Page | Follows the rule? |
|---|---|
| Registration > Cancellations, Trends > Cancellations | Yes, by cancel date, on the same registration day. The days to cancellation and the registration month run from the day applied, by `api/services/applications.py` (owner, 2026-12-26: 2020 and 2021 too), and the camper lists and their CSV show that day as Registered |
| Day 1 | Yes: applied, by `api/services/applications.py` |
| Velocity | Yes: Applications by `api/services/applications.py`, Enrolled by `api/services/day_enrolled.py` |
| Today's Pace | Yes: enrolled, from Velocity's Enrolled line |
| Forecast | Yes: enrolled, by `api/services/day_enrolled.py` |
| Forecast's weekend and Bay Area programs (`/forecast/programs`, shown with All Summer picked) | Yes: enrolled, by `api/services/day_enrolled.py` |
| Today's other enrollment figures, Overview, Geographic | Yes: enrolled, by `api/services/day_enrolled.py` |
| Retention, Trends > Overview | Yes: enrolled, by `api/services/day_enrolled.py`. A finished season is read at its final |
| Waitlist | Not covered. A past waitlist can't be rebuilt for a day |

Update this table in the PR that changes a page. Three tests hold it:

- `tests/unit/api/test_counting_rule_guard.py` fails if a page reads a season's raw dates for itself, or an old way to read a past day
  comes back.
- `tests/unit/api/test_enrolled_agreement.py` serves one season to Today, Overview (its session rows and its length table), Geographic,
  Forecast, Velocity's Enrolled view, Retention and Trends > Overview and expects one count per session, and one per length on Today's,
  Forecast's and Overview's length tables. Overview, both Cancellations pages and Trends > Overview give one cancelled count too,
  and both Cancellations pages one count of the withdrawn and the dismissed. A camper who cancelled, withdrew or was dismissed is
  enrolled until that day on every page.
- `tests/unit/api/test_programs_never_in_summer.py` reads every summer page with and without the weekend and Bay Area programs and
  expects the same answer.

`tests/unit/api/test_picked_session_last_year.py` does the same for one session picked.

**A figure staff can click opens a list as long as the figure**, by the figure's own rule. A list of last year is read on the day last year was
counted at: Geographic's sends that day (`as_of`) and the season a session was picked in (`picked_in`), and
`fetch_enrolled_on` (`api/services/day_enrolled.py`) answers who had a spot then; `tests/unit/api/test_place_list_as_of_day.py` holds it. `tests/unit/api/test_card_equals_list.py`
replays the clicks on Overview, Waitlist, Cancellations and Retention, under every kind of pick, and the teen waitlist numbers on
Availability. One figure is longer than its list on purpose (owner, 2026-12-23), and the test names it: Overview's "Enrollment by
Session Length" bar counts a camper once per session, as the length table on that page does, so a camper in two sessions of one
length counts twice on the bar and is one row on the list. On At Camp a line under the bar says so, in the table's words.

## Adding or changing a number

1. Name the question it answers, and use that row of the first table.
2. Say on the page what is counted, in staff's words: "applied", "enrolled" or "cancelled".
3. If one page needs two of these, label each one. Never draw them as one line or subtract one from the other.
4. If none of the three fits, or a change would move a page from one to another, ask the owner first.
5. Test the case where the rules differ: someone who applied before the day shown and was approved after it.
