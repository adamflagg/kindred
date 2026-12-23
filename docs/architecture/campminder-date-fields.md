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

> **Future rename:** `enrollment_date` should be renamed to `status_date` or
> `post_date` to avoid confusion. Filed as a separate task.

### `last_updated_utc` (LastUpdatedUTC)
- Any modification to the CampMinder record updates this
- Not used in reconstruction — too broad (includes memo edits, etc.)
- Notable: for waitlisted records, this diverges significantly from PostDate
  (mean 183 days later) due to background system updates

## Date Field Behavior Per Status (Verified Against Full Dataset)

Data verified against 3,780 enrollment records across 2024/2025/2026.

| Status | n | `effective_date` | `enrollment_date` (PostDate) | `last_updated_utc` |
|--------|---|------------------|------------------------------|---------------------|
| **Enrolled (2)** | 2562 | Original reg date | ~Same as ED (median 0d gap; 53% same-day, 30% +1d) | ~Same as PD (68%) |
| **Cancelled (32)** | 791 | **Original reg date** (stable) | **Cancellation date** (median 108d after ED) | ~Same as PD (68%) |
| **Withdrawn (256)** | 5 | **Original reg date** (stable) | **Withdrawal date** (median 79d after ED) | ~Same as PD |
| **Waitlisted (8)** | 247 | Application/waitlist date | ~Same as ED (median 1d gap) | Diverges! Only 3% same as PD, mean 183d later |
| **None (1)** | 92 | Original action date | Status-change date or same (37% same-day) | 57% same as PD |
| **Incomplete (512)** | 83 | Application date | ~Same as ED (66% same-day) | ~Same as PD |
| **Applied (4)** | ~0 | Application date | ~Same as ED | ~Same as PD |

## Cancellation Analysis

33% of cancellations are session swaps (cancel Session A + enroll Session B same day),
not true departures. 401 are pure cancellations (no enrolled records for that person).

| Category | Count | Description |
|----------|-------|-------------|
| Pure cancellations | 401 | Person has no enrolled records at all |
| Session swaps | 261 (33%) | Cancel Session A + Enroll Session B same day |
| Mixed | 129 | Has enrollments on different days |

## Velocity Reference

Day 1 and Velocity's Applications view count applicants, each camper once (`api/services/applications.py`). The day
applied is `effective_date`, repaired by the time on file (the sync's first sight of the record, or the registration
form's); see "Applicants" in `metrics-module.md`. Velocity's Enrolled view counts camper-sessions by the day enrolled
(below).

| Status | Applications | Enrolled view | Day applied | Day enrolled | Day left |
|--------|--------------|---------------|-------------|--------------|----------|
| Enrolled (2) | Yes | Yes | `effective_date`, repaired | `enrollment_date`, or the first charge if earlier | N/A |
| Cancelled (32), Withdrawn (256) | Yes | Until the day they left | `effective_date`, repaired | The first charge, else `effective_date` | `enrollment_date` |
| None (1), Applied (4), Waitlisted (8), Left early (16), Dismissed (64) | Yes | No | `effective_date`, repaired | N/A | N/A |
| Incomplete (512) | No, never sent in | No | N/A | N/A | N/A |

## Reconstruction Logic

Overview, Forecast, Today and Velocity's Enrolled view reconstruct "how many were enrolled at day X":

1. For each attendee with status in {enrolled, cancelled, withdrawn}:
   - **Enrollment event**: `effective_date` (when they first registered)
   - **Cancellation event** (cancelled/withdrawn only): `enrollment_date` (when they left)
2. Count events within [season_start, season_start + day_offset] (for a negative day offset, Week 0, the window starts 7 days before season start)
3. Net enrolled = gross enrollments - cancellations

This counts from the day the family applied. Forecast and Velocity's Enrolled view (Today's Pace too) count from the day
the camper was enrolled instead:
`api/services/day_enrolled.py` changes the enrollment event of step 1, and the rest is the same. PostDate holds that day
only until a cancellation overwrites it, so the first charge for the camper and session stands in:

- **Enrolled**: `enrollment_date`, or the first charge if that is earlier
- **Cancelled or withdrawn**: the first charge, else `effective_date`

See: `api/services/reconstruction.py` (constants `ENROLLMENT_STATUSES = {2, 32, 256}`, `CANCELLATION_STATUSES = {32, 256}`)
