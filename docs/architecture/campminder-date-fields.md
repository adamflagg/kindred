# CampMinder Date Fields on Attendees

## Fields

| PB Field | CM API Field | Type | Meaning | Stability |
|----------|-------------|------|---------|-----------|
| `effective_date` | `EffectiveDate` | date | Original registration/application date | **Stable** through ordinary status changes; CampMinder bulk actions overwrite it (see below) |
| `enrollment_date` | `PostDate` | date | Date of the CURRENT status transition | **Changes** on every status change |
| `last_updated_utc` | `LastUpdatedUTC` | datetime | Last modification timestamp | Changes on any update |

## Key Rule

**`effective_date` = original registration/application date (stable through ordinary status changes).**

For ALL statuses, `effective_date` represents when the person first took action
(applied, enrolled, waitlisted). An ordinary status change (a cancellation, a withdrawal,
an approval of one record) does not overwrite it.

> **Exception: CampMinder bulk actions DO overwrite it** (epic #3207). The 2020–21 bulk
> cancellations and the 2023 and 2025 priority-day approvals overwrote `EffectiveDate` on the
> rows they acted on, so on those rows it is the bulk action's date, not the registration date.

**`enrollment_date` (PostDate) = when the current status was set.** MISLEADING NAME.
It gets overwritten each time status changes:
- Enrolled → PostDate = enrollment date
- Enrolled → Cancelled → PostDate = cancellation date (EffectiveDate stays = original reg)
- Applied → Enrolled → PostDate = enrollment date (EffectiveDate stays = application date)

**PostDate is a moment in UTC, not a day.** A cancellation at 9pm Pacific on the 5th is stored as 05:00 on the 6th. Read
its day with `pacific_day` (`api/services/camp_calendar.py`), never its first ten characters. `effective_date` is the other
way round: a calendar day stored as midnight UTC, so read its first ten characters and never shift it.

> **Future rename:** `enrollment_date` should be renamed to `status_date` or
> `post_date` to avoid confusion. Filed as a separate task.

### `last_updated_utc` (LastUpdatedUTC)
- Any modification to the CampMinder record updates this
- Not used in reconstruction — too broad (includes memo edits, etc.)
- Notable: for waitlisted records, this diverges significantly from PostDate
  (often months later) due to background system updates

## Date Field Behavior Per Status

Checked against every enrollment record of three seasons. ED is `effective_date`, PD is PostDate (`enrollment_date`).

| Status | `effective_date` | `enrollment_date` (PostDate) | `last_updated_utc` |
|--------|------------------|------------------------------|---------------------|
| **Enrolled (2)** | Original reg date | Usually the same day as ED, or the day after | Usually the same as PD |
| **Cancelled (32)** | **Original reg date** (stable) | **Cancellation date**, usually months after ED | Usually the same as PD |
| **Withdrawn (256)** | **Original reg date** (stable) | **Withdrawal date**, usually months after ED | ~Same as PD |
| **Waitlisted (8)** | Application/waitlist date | Usually within a day of ED | Diverges! Rarely the same as PD, usually months later |
| **None (1)** | Original action date | The day the status changed; sometimes the same as ED | Often the same as PD, but not reliably |
| **Incomplete (512)** | Application date | Usually the same day as ED | ~Same as PD |
| **Applied (4)** | Application date | ~Same as ED | ~Same as PD |

## Cancellation Analysis

A cancelled record is not always a camper who left. About a third are **session swaps**: the camper cancels
one session and enrolls in another on the same day. The largest group is **pure cancellations**, a person with
no enrolled record at all. The rest are **mixed**: enrolled in something else, on a different day.

## Velocity Reference

Day 1 and Velocity's Applications view count applicants, each camper once (`api/services/applications.py`). The day
applied is `effective_date`, repaired by the time on file (the sync's first sight of the record, or of it sent in when it
was first seen incomplete, or the registration form's); see "Applicants" in `metrics-module.md`. Velocity's Enrolled view counts camper-sessions by the day enrolled
(below).

| Status | Applications | Enrolled view | Day applied | Day enrolled | Day left |
|--------|--------------|---------------|-------------|--------------|----------|
| Enrolled (2) | Yes | Yes | `effective_date`, repaired | `enrollment_date`, or the first charge if earlier | N/A |
| Cancelled (32), Withdrawn (256) | Yes | Until the day they left | `effective_date`, repaired | The first charge, else `effective_date` | `enrollment_date` |
| None (1), after `incomplete` with nothing between | No, unless `effective_date` moved to the day it was cleared (seasons synced live) | No | `effective_date`, repaired | N/A | N/A |
| None (1), Applied (4), Waitlisted (8), Left early (16) | Yes | No | `effective_date`, repaired | N/A | N/A |
| Dismissed (64) | Yes | No | `effective_date`, repaired | N/A | `enrollment_date`, read by both Cancellations pages only |
| Incomplete (512) | No, never sent in | No | N/A | N/A | N/A |

## Reconstruction Logic

Every page that counts enrolled campers asks "who was enrolled on day X" of `api/services/day_enrolled.py`
([analytics-counting-rules.md](analytics-counting-rules.md) lists them). For each attendee with status in {enrolled,
cancelled, withdrawn}:

1. **The day enrolled.** PostDate holds it only until a cancellation overwrites it, so the first charge for the camper and
   session stands in:
   - Enrolled: `enrollment_date`, or the first charge if that is earlier
   - Cancelled or withdrawn: the first charge, else `effective_date`
2. **The day left** (cancelled or withdrawn only): `enrollment_date`
3. Enrolled on day X = enrolled by it and not left by it

`effective_date` alone, the day the family applied, is never the day enrolled.

See: `api/services/reconstruction.py` (constants `ENROLLMENT_STATUSES = {2, 32, 256}`, `CANCELLATION_STATUSES = {32, 256}`, and
`LEFT_STATUSES`, which adds Dismissed (64): who left, for both Cancellations pages)
