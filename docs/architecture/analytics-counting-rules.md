# Analytics counting rules

Owner's ruling, 2026-12-22. Read this before adding or changing any Analytics number that counts sign-ups, enrolled campers or
cancellations, or that compares one season with another.

**The rule: decide which question the number answers, and count it that one way in every season, on both sides of every comparison.**

## Three questions, three ways to count

| Question | Who counts | Counted on | Where |
|---|---|---|---|
| **When do families sign up?** | Everyone who applied, whatever happened next | The day they applied | Day 1, Velocity, Today's Pace card |
| **Who has a spot?** | Enrolled campers | From the day they were enrolled until the day they left | Forecast, Today's enrollment figures, Overview |
| **Who left?** | Cancelled campers | The day they cancelled | Registration > Cancellations, Trends > Cancellations |

- **Applied is the default for anything about timing.** Families decide when they apply. The office decides when it approves, and a week
  of slow approvals would bend the curve.
- **Forecast counts enrolled because it feeds the budget**, and finance's own sheet counts enrolled campers. Today and Overview count
  enrolled too, so one session shows one last-year figure on all three pages.

### Sign-ups in detail

- Every applicant counts: enrolled, waitlisted, waiting for approval, or since cancelled. Only an unfinished registration
  (`incomplete`) does not.
- **Day 1** is the first 24 hours of each registration phase, 9am to 9am, each camper once per phase.
- **Velocity has two views.** "Applications" (once called Gross) is everyone who applied. "Net of cancellations" (once called Net) takes a
  camper off once none of their applications is left, on the day the last one ended. Switching sessions is not a loss.
- In Velocity's totals each camper counts once. In its session rows a camper counts once per session, so rows can add up to more.

### Enrolled in detail

- Someone who had applied but was not yet approved on the day shown is not enrolled on that day, in either season.
- A camper let in from the waitlist counts from the day they got the spot, not the day they applied.
- "This year" is the live enrolled count. Last year is who was enrolled on the matching day.

## Comparing seasons

- **Both sides use the same rule.** Never compare this year's enrolled campers with last year's applicants. The gap is small most of the
  year and large around an opening, while the office is still approving.
- **Compare day with day**, counted from each season's own opening.
- **One exception is still in the code:** on an opening date, pages that use `same_point_offset` read last year through the next day
  (decision 45). It was made for application dates. Whether it stays on the enrolled pages is open.
- **Past seasons are not special.** If a season's data can't support the rule, say so on the page. Don't switch rules for that season.
- The number of days between openings differs by season. Lining seasons up by opening is a separate, later piece of work.

## Which date to read

Field behavior: [campminder-date-fields.md](campminder-date-fields.md).

| Need | Read | Watch out |
|---|---|---|
| Day applied | `effective_date` | CampMinder's bulk approvals overwrote it on some 2023 and 2025 rows. The registration form's own time repairs those |
| Day enrolled, still enrolled | `enrollment_date` (PostDate), or the first charge for the session if earlier | |
| Day enrolled, since cancelled | The first charge for the session; else the day applied | Cancelling overwrites `enrollment_date` |
| Day cancelled | `enrollment_date` of the cancelled record | |

**Do not use:**

- `enrollment_date` as a sign-up date. It is the date of the current status, so it moves.
- The nightly `enrollment_snapshots` as a sign-up or enrolled count for a day.
- `attendee_status_history` to count sign-ups or enrollment. It starts in February 2026, so no earlier season can be counted that way. It
  is right for what only it knows, such as the status before a cancellation.

## Where each page stands

| Page | Follows the rule? |
|---|---|
| Registration > Cancellations, Trends > Cancellations | Yes, by cancel date. Registration's same-day cut-off lands with the Velocity change (`feature/velocity-by-application`) |
| Day 1, Velocity, Today's Pace | Being built: `feature/velocity-by-application` |
| Forecast | Being built: `feature/forecast-enrolled`, which adds `api/services/day_enrolled.py` |
| Today's enrollment figures, Overview | **Not yet.** This year is enrolled, last year is by day applied (`attendees_at_cutoff` on `effective_date`) |
| Geographic, Retention, Trends > Overview | Same last-year read as Today and Overview. Expected to follow them; the owner has not ruled on these |
| Waitlist | Not covered. A past waitlist can't be rebuilt for a day |

Update this table in the PR that changes a page.

## Adding or changing a number

1. Name the question it answers, and use that row of the first table.
2. Say on the page what is counted, in staff's words: "applied", "enrolled" or "cancelled".
3. If one page needs two of these, label each one. Never draw them as one line or subtract one from the other.
4. If none of the three fits, or a change would move a page from one to another, ask the owner first.
5. Test the case where the rules differ: someone who applied before the day shown and was approved after it.
