# Tables Reference

This document catalogs all PocketBase collections (tables) in the Kindred system, their sources, purposes, and key fields.

## Overview

Kindred uses PocketBase as its database layer. All collections follow these patterns:

- **CampMinder IDs**: Cross-table relationships use CampMinder IDs (`cm_id`, `person_id`, etc.), never PocketBase IDs
- **Year Scoping**: Most data tables include a `year` field to isolate data across camp seasons
- **Auto Timestamps**: Most tables include `created` and `updated` autodate fields; a few (e.g. `aid_change_log`) are `created`-only because nothing may update the record
- **Access Rules**: Vary by table; read the collection's migration. Financial tables (`financial_transactions`, `financial_aid_applications`) and every `aid_*` table are superuser-only (`null` on all five rules) and reach the browser only through permission-gated FastAPI endpoints — and neither `financial_transactions` nor `financial_aid_applications` reaches the Google Sheets export (a test guards both, and the exporter deletes their retired tabs from existing year workbooks); every `aid_*` table is guarded against ever reaching Sheets. `null` means superusers only, while `''` means PUBLIC. `''` is not used by any table's current forward migration state — `solver_runs` and `debug_parse_results` were created with it, but `1500000181_users_auth_hardening.js` hardened both to `null`; only that migration's rollback restores `''`.

## Quick Reference

| Table | Category | Source | Purpose |
|-------|----------|--------|---------|
| `person_tag_defs` | Global Lookup | CampMinder | Tag definitions (Alumni, Volunteer, etc.) |
| `custom_field_defs` | Global Lookup | CampMinder | Custom field schema definitions |
| `divisions` | Global Lookup | CampMinder | Age/gender group definitions |
| `staff_positions` | Global Lookup | CampMinder | Staff position definitions |
| `staff_program_areas` | Global Lookup | CampMinder | Program area categories |
| `staff_org_categories` | Global Lookup | CampMinder | Organizational categories |
| `financial_categories` | Global Lookup | CampMinder | Transaction categories |
| `payment_methods` | Global Lookup | CampMinder | Payment method types |
| `config` | Configuration | Manual | Application configuration values |
| `config_sections` | Configuration | Manual | UI section definitions for config |
| `session_groups` | Year-Scoped | CampMinder | Session groupings (Main, Family, etc.) |
| `camp_sessions` | Year-Scoped | CampMinder | Session definitions with dates |
| `session_lineages` | Year-Scoped | Manual | Which session of an earlier season a session continues, where the ids do not say |
| `households` | Year-Scoped | CampMinder | Family/household records |
| `persons` | Year-Scoped | CampMinder | Person demographics and contacts |
| `attendees` | Year-Scoped | CampMinder | Person-session enrollments |
| `bunks` | Year-Scoped | CampMinder | Cabin definitions |
| `bunk_plans` | Year-Scoped | CampMinder | Bunk-session configurations |
| `staff` | Year-Scoped | CampMinder | Staff employment records |
| `financial_transactions` | Year-Scoped | CampMinder | Transaction details |
| `admin_audit_log` | System | Go hooks (`pocketbase/audit`) | Who changed access, roles, Manage-menu settings or anything behind the app, and when. Append-only, superuser-only; FastAPI reads it for admins |
| `aid_change_log` | Financial Aid | Manual (FastAPI) | History of staff edits made through Kindred's financial-aid services: who, when, before, after, why. `record_change` only ever creates rows; no API rule allows update or delete |
| `original_bunk_requests` | Bunking | CampMinder CSV | Raw request data from exports |
| `bunk_requests` | Bunking | Computed | Parsed and resolved requests |
| `bunk_request_sources` | Bunking | Computed | Links requests to sources |
| `bunk_assignments` | Bunking | CampMinder | Production cabin assignments |
| `bunk_assignments_draft` | Bunking | Manual | Draft assignments for planning |
| `saved_scenarios` | Solver | Manual | Named scenario configurations |
| `solver_runs` | Solver | Computed | Solver execution history |
| `locked_groups` | Solver | Manual | Lock groups for solver |
| `left_pairs` | Solver | Manual | Pairs left as they are in Pre-Check |
| `locked_group_members` | Solver | Manual | Members of lock groups |
| `person_custom_values` | Custom Fields | CampMinder | Custom field values for persons |
| `household_custom_values` | Custom Fields | CampMinder | Custom field values for households |
| `family_camp_adults` | Computed | Go Sync | Family camp adult attendees |
| `family_camp_registrations` | Computed | Go Sync | Family camp registration details |
| `family_camp_medical` | Computed | Go Sync | Family camp medical/dietary info |
| `users` | System | PocketBase | User authentication records |
| `debug_parse_results` | System | Computed | AI parsing debug data |
| `sync_runs` | System | Go Sync | Per-run sync history and counters |

---

## Global Lookups

These tables store reference data that doesn't change year-to-year. No `year` field.

### person_tag_defs

Tag definitions from CampMinder `/persons/tags` endpoint.

| Field | Type | Description |
|-------|------|-------------|
| `name` | text | Tag name (unique identifier) |
| `is_seasonal` | bool | Whether tag is seasonal |
| `is_hidden` | bool | Whether tag is hidden |
| `last_updated_utc` | text | CampMinder timestamp |

**Unique**: `name`

### custom_field_defs

Custom field definitions from CampMinder `/persons/custom-fields` endpoint.

| Field | Type | Description |
|-------|------|-------------|
| `cm_id` | number | CampMinder ID |
| `name` | text | Field name |
| `data_type` | select | None/String/Integer/Decimal/Date/Time/DateTime/Boolean |
| `partition` | select | Entity type(s): Family/Alumnus/Staff/Camper/Parent/Adult |
| `is_seasonal` | bool | Whether field is seasonal |
| `is_array` | bool | Whether field holds multiple values |
| `is_active` | bool | Whether field is active |
| `previous_name` | text | The name before CampMinder's last rename; empty if never renamed |
| `renamed_at` | date | When the sync saw that rename. Manage > Sync shows it for 30 days |

**Unique**: `cm_id`

### divisions

Age/gender group definitions from CampMinder `/divisions` endpoint.

| Field | Type | Description |
|-------|------|-------------|
| `cm_id` | number | CampMinder ID |
| `name` | text | Division name (e.g., "Boys 3rd-4th Grade") |
| `description` | text | Optional description |
| `start_grade_id` | number | Starting grade |
| `end_grade_id` | number | Ending grade |
| `gender_id` | number | Gender identifier |
| `capacity` | number | Division capacity |
| `parent_division` | relation | Self-reference to parent division |
| `assign_on_enrollment` | bool | Auto-assign on enrollment |
| `staff_only` | bool | Staff-only division |

**Unique**: `cm_id`

### staff_positions

Staff position definitions from CampMinder `/staff/positions` endpoint.

| Field | Type | Description |
|-------|------|-------------|
| `cm_id` | number | CampMinder ID |
| `name` | text | Position name |
| `program_area` | relation | Link to staff_program_areas |

**Unique**: `cm_id`

### staff_program_areas

Program area definitions from CampMinder `/staff/programareas` endpoint.

| Field | Type | Description |
|-------|------|-------------|
| `cm_id` | number | CampMinder ID |
| `name` | text | Program area name |

**Unique**: `cm_id`

### staff_org_categories

Organizational categories from CampMinder `/staff/organizationalcategories` endpoint.

| Field | Type | Description |
|-------|------|-------------|
| `cm_id` | number | CampMinder ID |
| `name` | text | Category name |

**Unique**: `cm_id`

### financial_categories

Financial categories from CampMinder `/financials/financialcategories` endpoint.

| Field | Type | Description |
|-------|------|-------------|
| `cm_id` | number | CampMinder ID |
| `name` | text | Category name (e.g., "Fees - Summer Camp") |
| `is_archived` | bool | Whether category is archived |

**Unique**: `cm_id`

### payment_methods

Payment methods from CampMinder `/financials/paymentmethods` endpoint.

| Field | Type | Description |
|-------|------|-------------|
| `cm_id` | number | CampMinder ID |
| `name` | text | Method name (Check, Credit Card, etc.) |

**Unique**: `cm_id`

---

## Configuration

Application configuration stored in the database (not JSON files).

### config

Application configuration values with metadata for UI rendering.

| Field | Type | Description |
|-------|------|-------------|
| `category` | text | Config category (e.g., "constraint", "ai") |
| `subcategory` | text | Optional subcategory |
| `config_key` | text | Key within category |
| `value` | json | Configuration value (any type) |
| `metadata` | json | UI metadata (type, min/max, tooltips) |
| `description` | text | Human-readable description |

**Unique**: `(category, subcategory, config_key)`

### config_sections

UI section definitions for organizing configuration display.

| Field | Type | Description |
|-------|------|-------------|
| `section_key` | text | Section identifier |
| `title` | text | Display title |
| `description` | text | Section description |
| `display_order` | number | Sort order |
| `expanded_by_default` | bool | Whether expanded in UI |

**Unique**: `section_key`

---

## Year-Scoped Base Data

Core data tables synced from CampMinder, scoped by `year` field.

### session_groups

Session groupings from CampMinder (e.g., "Main Sessions", "Family Camps").

| Field | Type | Description |
|-------|------|-------------|
| `cm_id` | number | CampMinder ID |
| `name` | text | Group name |
| `description` | text | Optional description |
| `is_active` | bool | Whether group is active |
| `sort_order` | number | Display order |
| `year` | number | Camp year |

**Unique**: `(cm_id, year)`

### camp_sessions

Session definitions with dates and type information.

| Field | Type | Description |
|-------|------|-------------|
| `cm_id` | number | CampMinder session ID |
| `name` | text | Session name |
| `year` | number | Camp year |
| `start_date` | date | Session start |
| `end_date` | date | Session end |
| `session_type` | select | main/embedded/ag/family/family_adult/quest/scit/bmitzvah/tli/adult/school/hebrew/teen/other (`family_adult` added by 1500000243) |
| `parent_id` | number | CampMinder ID of parent session (AG, and `family_adult`: the Family Camp weekend an "Adult Reg" session belongs to) |
| `session_group` | relation | Link to session_groups |
| `is_day` | bool | Day camp session |
| `is_residential` | bool | Overnight session |
| `is_for_children` | bool | Children's session |
| `is_for_adults` | bool | Adult session |
| `start_grade_id` | number | Grade range start |
| `end_grade_id` | number | Grade range end |
| `gender_id` | number | Gender restriction |
| `price` | number | Session price (Kindred-owned, 1500000281). PocketBase stores a blank number as 0, so a stored 0 = no price; a price is > 0. Not touched by the CampMinder sync. Ignored on a session whose fee is another's: an AG session (its parent's) and a `family_adult` one with a Family Camp weekend (the weekend's `family_rate_standard`); see `bunking/session_fees.py` |
| `family_rate_standard` | number | Family Camp rate, standard attendee (Kindred-owned, same rules as `price`) |
| `family_rate_infant` | number | Family Camp rate, infant (Kindred-owned, same rules as `price`) |
| `short_name` | text | What most pages call the session, at most 28 characters (Kindred-owned, 1500000300; not touched by the CampMinder sync). Blank = `name`. A `family_adult` session has none: it reads as its weekend plus "Adults". See `bunking/session_names.py` |
| `tiny_name` | text | The name for a cell with no room, at most 12 characters (Kindred-owned, same rules as `short_name`). Blank = the short one |
| `names_given_for` | text | The CampMinder `name` the two were given for. Blank = nobody named the session; different from `name` = CampMinder renamed it since |
| `cancelled_at` | date | When staff marked the session cancelled (Kindred-owned, 1500000306; not touched by the CampMinder sync, which never deletes or retires a marked session). Blank = it runs. An AG session and a `family_adult` one carry the date of the session they belong to, also when CampMinder adds or moves one later. Written by Manage › Registration's **Cancelled sessions…** (`registration.manage`), through `pocketbase/seasonfacts/cancelled.go`, which keeps a weekend's row in `lodging_session_status` in step. A direct write of that table is copied here by `pocketbase/lodging/session_cancelled.go`, until the table goes. Read it with `api/utils/cancelled.py`, `frontend/src/utils/cancelled.ts` or `pocketbase/sync/session_cancelled.go` |

**Unique**: `(cm_id, year)`

**Related**: See CLAUDE.md "Session Types and Bunking Structure" for type details.

### session_lineages

The links between seasons that staff set on Manage › Session Lineage. A session
without a row follows the rules in `session-lineages.md`.

| Field | Type | Description |
|-------|------|-------------|
| `year` | number | Camp year of the session |
| `session_cm_id` | number | CampMinder session ID |
| `lineage_key` | text | The lineage it belongs to (`ID:<cm_id>` or `PREFIX:slug`) |
| `role` | select | member/part/placeholder/duplicate |
| `lineage_season` | number | The season it counts toward, when that is not its `year` (`year - 1` or `year + 1`) |
| `note` | text | Free text |
| `reviewed_name` | text | The session's name when someone last looked at the link |

**Unique**: `(year, session_cm_id)`

### households

Household/family records from CampMinder persons response.

| Field | Type | Description |
|-------|------|-------------|
| `cm_id` | number | CampMinder household ID |
| `greeting` | text | Greeting text |
| `mailing_title` | text | Primary mailing title |
| `alternate_mailing_title` | text | Alternate mailing title |
| `billing_mailing_title` | text | Billing mailing title |
| `household_phone` | text | Phone number |
| `billing_address` | json | Address object (legacy, for backward compat) |
| `billing_address1` | text | Street address line 1 |
| `billing_address2` | text | Street address line 2 |
| `billing_city` | text | City |
| `billing_state` | text | State/province |
| `billing_postal_code` | text | ZIP/postal code |
| `billing_country` | text | Country code (default: US) |
| `aid_adults` | json, hidden | Camperships only. The adults CampMinder lists as this household's First (1) or Second (2) Principal, for the current season's financial-aid cohort: `[{cm_id, first, last, preferred, role, is_guardian}]`. The persons sync rewrites it each run (`pocketbase/sync/aid_adults.go`); these adults are not `persons` rows. Hidden from non-superuser API reads, dropped from the audit log, faked by the synthetic-DB anonymizer |
| `year` | number | Camp year |

**Unique**: `(cm_id, year)`

### persons

Person records with demographics, contacts, and relationships.

| Field | Type | Description |
|-------|------|-------------|
| `cm_id` | number | CampMinder person ID |
| `first_name` | text | First name |
| `last_name` | text | Last name |
| `preferred_name` | text | Preferred/nickname |
| `birthdate` | text | Date of birth |
| `gender` | text | M/F/etc. |
| `grade` | number | CampMinder `CampGradeID - 1`: K = 0, 1st = 1 .. 12th+ = 13, Pre-K / Nursery / Toddler / Infant = -1 .. -4. Also 0 when there is no grade. Board surfaces still display it through `formatGradeOrdinal` (consolidation: #2783); `grade_name` is what tells K, no grade and below-K apart |
| `grade_name` | text | CampMinder `CampGradeName` ("Pre-K", "K", "1st" .. "12th+"); empty when there is no grade. What the camper record, side panel and weekend panels display, via `formatGradeName`: short ("5th", "K", "Grad") in tight spaces, long ("5th Grade", "Kindergarten", "Graduated") on the full camper record |
| `age` | number | CampMinder's age, copied at sync time (a snapshot, not relative to any session's dates) |
| `school` | text | School name |
| `years_at_camp` | number | Years attended |
| `last_year_attended` | number | Last year at camp |
| `household` | relation | Primary household |
| `household_id` | number | CampMinder household ID |
| `primary_childhood_household` | relation | Primary childhood household |
| `alternate_childhood_household` | relation | Alternate childhood household |
| `division` | relation | Assigned division |
| `tags` | relation | Multi-relation to person_tag_defs (a removed tag comes off; the person stays) |
| `is_camper` | bool | Is a camper (vs parent/staff) |
| `parent_names` | json, hidden | Parent names array. Hidden: only the server reads it (a superuser), as with the two emails below |
| `email_addresses` | json | Email addresses array (legacy, for backward compat) |
| `primary_email` | email, hidden | Primary email (IsLogin or first) |
| `secondary_email` | email, hidden | Secondary email |
| `address` | json | Address object (legacy, for backward compat) |
| `address_city` | text | City (from address) |
| `address_state` | text | State (from address) |
| `year` | number | Camp year |

**Unique**: `(cm_id, year)`

**Note**: `phone_numbers` field was removed (unused in application).

### attendees

Links persons to camp sessions with enrollment status.

| Field | Type | Description |
|-------|------|-------------|
| `person_id` | number | CampMinder person ID |
| `person` | relation | Link to persons |
| `session` | relation | Link to camp_sessions |
| `status` | select | enrolled/applied/waitlisted/cancelled/etc. |
| `status_id` | number | CampMinder status ID (1=None, 2=Enrolled, 4=Applied, 8=WaitList, 16=LeftEarly, 32=Cancelled, 64=Dismissed, 128=Inquiry, 256=Withdrawn, 512=Incomplete) |
| `enrollment_date` | date | Enrollment date |
| `year` | number | Camp year |

**Unique**: `(person_id, year, session)`

**Filtering**: Solver uses `status_id = 2` for active enrolled attendees.

### bunks

Cabin/bunk definitions.

| Field | Type | Description |
|-------|------|-------------|
| `cm_id` | number | CampMinder bunk ID |
| `name` | text | Bunk name (B-1, G-3, AG-8, etc.) |
| `year` | number | Camp year |
| `gender` | text | M/F/Mixed |
| `is_active` | bool | Whether bunk is active |
| `sort_order` | number | Display order |
| `area_id` | number | Area identifier |

**Unique**: `(cm_id, year)`

**Note**: `gender = 'Mixed'` indicates AG (All-Gender) bunks. Names with `AG-` prefix.

### bunk_plans

Links bunks to sessions with activation settings.

| Field | Type | Description |
|-------|------|-------------|
| `cm_id` | number | CampMinder bunk plan ID |
| `bunk` | relation | Link to bunks |
| `session` | relation | Link to camp_sessions |
| `name` | text | Plan name |
| `code` | text | Optional code |
| `year` | number | Camp year |
| `is_active` | bool | Whether plan is active |

**Unique**: `(year, bunk, session, cm_id)`

**Planned beds**: `bunk_plans count × defaultCapacity` (from config, typically 12). Not a session's capacity: that is its typed Max (`docs/architecture/session-types.md`).

### staff

Staff employment records from CampMinder `/staff` endpoint.

| Field | Type | Description |
|-------|------|-------------|
| `person` | relation | Link to persons |
| `year` | number | Camp year |
| `status_id` | number | 1-4 status code |
| `status` | select | active/resigned/dismissed/cancelled |
| `organizational_category` | relation | Link to staff_org_categories |
| `position1` | relation | Primary position |
| `position2` | relation | Secondary position |
| `division` | relation | Assigned division |
| `bunks` | relation | Multi-relation to assigned bunks |
| `bunk_staff` | bool | Is bunk staff |
| `hire_date` | date | Hire date |
| `employment_start_date` | date | Start date |
| `employment_end_date` | date | End date |
| `international` | select | domestic/international |
| `years` | number | Years on staff |
| `salary` | number | Unused: no longer collected, and nothing reads it |

**Unique**: `(year, person)`

### financial_transactions

Transaction details from CampMinder `/financials/transactionreporting/transactiondetails`.

| Field | Type | Description |
|-------|------|-------------|
| `cm_id` | number | CampMinder transaction ID |
| `transaction_number` | number | Transaction number |
| `year` | number | CampMinder's per-row season |
| `post_date` | date | Posting date |
| `effective_date` | date | Effective date |
| `service_start_date` | date | Service period start |
| `service_end_date` | date | Service period end |
| `is_reversed` | bool | Transaction was reversed |
| `reversal_date` | date | Reversal date |
| `financial_category` | relation | Link to financial_categories |
| `description` | text | Description |
| `quantity` | number | Quantity |
| `unit_amount` | number | Unit price |
| `amount` | number | Total amount |
| `payment_method` | relation | Link to payment_methods |
| `session` | relation | Link to camp_sessions |
| `session_group` | relation | Link to session_groups |
| `division` | relation | Link to divisions |
| `person` | relation | Link to persons |
| `household` | relation | Link to households |
| `person_cm_id` | number | CampMinder person id as sent (0 = none); kept even when `person` does not resolve |
| `household_cm_id` | number | CampMinder household id as sent (0 = none) |
| `session_cm_id` | number | CampMinder session id as sent (0 = none) |
| `financial_category_cm_id` | number | CampMinder financial category id as sent (0 = none) |

**Unique**: `(cm_id, amount, year)` - debit/credit pairs share an id; the same id may recur in another season.

`post_date` and `reversal_date` are converted from the financial-transactions API's Mountain wall clock (the attendees API's times are true UTC) to UTC (with daylight saving); the other dates are calendar dates.

---

## Bunking & Requests

Tables for managing bunk requests and assignments.

### original_bunk_requests

Raw bunk request data from CampMinder CSV exports.

| Field | Type | Description |
|-------|------|-------------|
| `year` | number | Camp year |
| `requester` | relation | Link to persons (the camper) |
| `field` | select | bunk_with/not_bunk_with/bunking_notes/internal_notes/socialize_with |
| `content` | text | Raw field content |
| `content_hash` | text | MD5 hash for change detection |
| `content_changed` | bool | The text changed since its requests were written; the next read replaces them |
| `processed` | date | When processed (null = pending) |

**Unique**: `(year, field, requester)`

**Sync**: Go bunk_requests.go → Python processor → bunk_requests table

### bunk_requests

Parsed and resolved bunk requests (output of Python processor).

| Field | Type | Description |
|-------|------|-------------|
| `requester_id` | number | CampMinder person ID (requester) |
| `requestee_id` | number | CampMinder person ID (target, optional) |
| `requested_person_name` | text | Original name before resolution |
| `request_type` | select | bunk_with/not_bunk_with/age_preference |
| `status` | select | resolved/pending/declined |
| `year` | number | Camp year |
| `session_id` | number | CampMinder session ID |
| `is_first_requested` | bool | True iff family's first-pick request (slot-0 boost in solver) |
| `original_text` | text | Original request text |
| `confidence_score` | number | AI confidence 0.0-1.0 |
| `confidence_level` | text | Confidence description |
| `confidence_explanation` | json | Detailed breakdown |
| `source` | select | family/staff/notes |
| `source_field` | text | CSV field source |
| `csv_position` | number | Position in field (1-based) |
| `ai_parsed` | bool | Was parsed by AI |
| `ai_p1_reasoning` | json | Phase 1 AI reasoning |
| `ai_p3_reasoning` | json | Phase 3 AI reasoning |
| `is_reciprocal` | bool | Mutual request |
| `requires_manual_review` | bool | Needs staff review |
| `manual_review_reason` | text | Review reason |
| `merged_into` | relation | Self-reference for merged requests |
| `age_preference_target` | text | For age_preference type |
| `is_active` | bool | Request is active |

**Unique**: `(requester_id, requestee_id, request_type, year, session_id, source_field)`

### bunk_request_sources

Junction table linking bunk_requests to their source original_bunk_requests.

| Field | Type | Description |
|-------|------|-------------|
| `bunk_request` | relation | Link to bunk_requests |
| `original_request` | relation | Link to original_bunk_requests |
| `is_primary` | bool | Primary source for this request |
| `source_field` | text | Field name for quick access |
| `parse_notes` | text | Notes from parsing |

**Unique**: `(bunk_request, original_request)`

**Purpose**: Shows which original answers stand behind a request, so a merge or a split can be tracked.

### bunk_assignments

Production cabin assignments from CampMinder.

| Field | Type | Description |
|-------|------|-------------|
| `cm_id` | number | CampMinder assignment ID |
| `person` | relation | Link to persons |
| `session` | relation | Link to camp_sessions |
| `bunk` | relation | Link to bunks |
| `bunk_plan` | relation | Link to bunk_plans |
| `year` | number | Camp year |
| `is_deleted` | bool | Soft delete flag |

**Unique**: `(year, person, session)`

### bunk_assignments_draft

Draft assignments for scenario planning (what-if analysis).

| Field | Type | Description |
|-------|------|-------------|
| `scenario` | relation | Link to saved_scenarios |
| `year` | number | Camp year |
| `person` | relation | Link to persons |
| `session` | relation | Link to camp_sessions |
| `bunk` | relation | Link to bunks |
| `bunk_plan` | relation | Link to bunk_plans |
| `assignment_locked` | bool | Locked assignment |

**Unique**: `(year, session, person, scenario)`

---

## Solver & Scenarios

Tables for constraint solver and scenario management.

### saved_scenarios

Named scenario configurations for cabin assignment planning.

| Field | Type | Description |
|-------|------|-------------|
| `name` | text | Scenario name |
| `description` | text | Optional description |
| `session` | relation | Link to camp_sessions |
| `is_active` | bool | Active scenario |
| `year` | number | Camp year |
| `metadata` | json | Additional metadata |

**Indexes**: `session`, `year`

### solver_runs

Solver execution history with status, progress, and results.

| Field | Type | Description |
|-------|------|-------------|
| `session` | text | Session identifier |
| `run_id` | text | Unique run identifier |
| `status` | select | pending/running/success/failed/error |
| `progress` | number | 0-100 progress |
| `started_at` | date | Start timestamp |
| `completed_at` | date | Completion timestamp |
| `logs` | json | Execution logs |
| `error` | json | Error details |
| `result` | json | Solver result |
| `details` | json | Detailed breakdown |
| `request_data` | json | Input request data |
| `assignment_counts` | json | Assignment statistics |
| `stats` | json | Performance statistics |
| `scenario` | relation | Link to saved_scenarios |
| `run_type` | text | Type of run |
| `triggered_by` | text | Who triggered the run |
| `session_id` | number | CampMinder session ID |

**Unique**: `run_id`

### left_pairs

Pre-Check's "Leave both": a pair of campers asked for together and apart that staff left as it is. It holds in every
scenario of the session and season, until one side says something else. Optimize never reads it.

| Field | Type | Description |
|-------|------|-------------|
| `session_cm_id` | number | CampMinder session ID of the board |
| `year` | number | Camp year |
| `low_person_cm_id`, `high_person_cm_id` | number | The two campers' CampMinder ids, the lower one first |
| `said` | text | A code over what both sides said then: form, staff's field and requests typed by staff, never a note (`_said` in `api/services/opposed_requests.py`) |
| `left_by` | text | Who left it, for display |
| `updated` | autodate | When it was left |

**Unique**: `(session_cm_id, year, low_person_cm_id, high_person_cm_id)`. Read with `bunking.manage`; written only by the
API (`PUT` and `DELETE /api/solver/left-pairs`).

### locked_groups

Lock groups to keep campers together during solver runs.

| Field | Type | Description |
|-------|------|-------------|
| `scenario` | relation | Link to saved_scenarios |
| `name` | text | Group name |
| `session` | relation | Link to camp_sessions |
| `year` | number | Camp year |
| `color` | text | Display color for UI |
| `created_by` | text | Creator identifier |

**Indexes**: `scenario`, `session`, `(scenario, session, year)`

### locked_group_members

Junction table for lock group membership.

| Field | Type | Description |
|-------|------|-------------|
| `group` | relation | Link to locked_groups (cascade delete) |
| `attendee` | relation | Link to attendees |
| `added_by` | text | Who added this member |

**Unique**: `(group, attendee)`

---

## Custom Field Values

Stores custom field values synced from CampMinder (on-demand sync, not daily).

### person_custom_values

Custom field values for persons.

| Field | Type | Description |
|-------|------|-------------|
| `person` | relation | Link to persons |
| `field_definition` | relation | Link to custom_field_defs |
| `value` | text | Field value (typed by definition) |
| `year` | number | Camp year |
| `last_updated` | text | CampMinder timestamp |

**Unique**: `(year, person, field_definition)`

**Sync**: Requires 1 API call per person - not part of daily sync.

### household_custom_values

Custom field values for households.

| Field | Type | Description |
|-------|------|-------------|
| `household` | relation | Link to households |
| `field_definition` | relation | Link to custom_field_defs |
| `value` | text | Field value (typed by definition) |
| `year` | number | Camp year |
| `last_updated` | text | CampMinder timestamp |

**Unique**: `(year, household, field_definition)`

**Sync**: Requires 1 API call per household - not part of daily sync.

---

## Computed/Derived

Tables computed from base data by Go sync services.

### family_camp_adults

Family camp adult attendees extracted from custom values.

| Field | Type | Description |
|-------|------|-------------|
| `household` | relation | Link to households |
| `year` | number | Camp year |
| `adult_number` | number | 1-5 |
| `name` | text | Full name |
| `first_name` | text | First name |
| `last_name` | text | Last name |
| `email` | text | Email address |
| `pronouns` | text | Pronouns |
| `gender` | text | Gender |
| `date_of_birth` | text | Date of birth |
| `relationship_to_camper` | text | Relationship |
| `attribute_conflicts` | json | Answers the merge DISCARDED, as `{column: [other values]}`. NULL when the slot's answers agreed. The winner stays in its own column; this holds only losers, and only where they differ by more than case or whitespace (kindred#2275) |

**Unique**: `(household, year, adult_number)`

**Computed by**: `pocketbase/sync/family_camp_derived.go`

### family_camp_registrations

Family camp registration details per household.

| Field | Type | Description |
|-------|------|-------------|
| `household` | relation | Link to households |
| `year` | number | Camp year |
| `cabin_assignment` | text | Assigned cabin |
| `share_cabin_preference` | text | Raw No/Maybe/Yes sharing sentence, verbatim from CampMinder |
| `shared_cabin_modes_raw` | text | Raw pipe-delimited NEAR/WITH multi-select, verbatim. **Not** who they share with — it holds no names |
| `arrival_eta` | text | Estimated arrival |
| `special_occasions` | text | Special occasions |
| `goals` | text | Goals for camp |
| `notes` | text | Additional notes |
| `additional_adults` | text | "Family Camp-Additional Adults" as typed: adults who may still register themselves. Never parsed, matched or counted |
| `needs_accommodation` | bool | Requires accommodation |

Request layer (household grain, spec 4) — normalised and deduplicated from the raw columns above:

| Field | Type | Description |
|-------|------|-------------|
| `share_cabin_gate` | select | `no_share` / `maybe_mutual` / `yes_share` |
| `wants_near` | bool | Wants proximity — satisfied by map distance |
| `wants_with_named` | bool | Wants co-housing with a NAMED family — satisfied by sharing a slot. Does not imply `wants_similar_ages`, nor the reverse; the eligibility superset (named OR similar-ages) is derived at read time |
| `wants_similar_ages` | bool | Wants co-housing with a similar-aged family the staff can match — the un-named co-housing tick, stored independently of `wants_with_named`; the other input to the derived superset |
| `request_text` | text | Deduplicated free-text request, household grain |
| `request_source_field` | text | Which source field the gate came from |
| `request_last_updated` | date | When the request last changed; resolves form-vs-registration precedence |
| `needs_private_bathroom` | bool | Derived flag; the narrative lives in `family_camp_medical` |
| `needs_power` | bool | Derived flag (CPAP outlet) |
| `accommodation_is_mandatory` | bool | The honest blocker signal — the household cannot attend without the accommodation |
| `has_infant` | bool | Housing-suitability signal, not an accessibility need |

**Unique**: `(household, year)`

**Computed by**: `pocketbase/sync/family_camp_derived.go`

### family_camp_medical

Family camp medical and dietary information per household.

**Narrative medical text.** Every text column below is a medical disclosure
about named individuals. Admin-gated on all five rules, absent from every export
config, and never logged — `pocketbase/sync/lodging_medical_narrative_test.go` asserts all
three. The board shows the derived booleans on `family_camp_registrations`,
never these. The API serves them from one endpoint gated on `bunking.manage`,
the same permission every other gated endpoint on that router uses — the
router's remaining reads (`/sessions`, `/summary`, `/roster`, the household
journey) are open to any authenticated user, except that a `scenario` on `/summary`
or `/roster` needs `bunking.manage`.

| Field | Type | Description |
|-------|------|-------------|
| `household` | relation | Link to households |
| `year` | number | Camp year |
| `cpap_info` | text | CPAP information |
| `physician_info` | text | Physician details |
| `special_needs_info` | text | Special needs |
| `allergy_info` | text | Allergies |
| `dietary_info` | text | Dietary restrictions |
| `additional_info` | text | Additional medical info |
| `bathroom_explain` | text | Why a private bathroom is needed |
| `accommodation_explain` | text | Why a housing accommodation is needed |

**Unique**: `(household, year)`

**Computed by**: `pocketbase/sync/family_camp_derived.go`

---

## System

PocketBase system tables and debug/development tables.

### users

PocketBase user authentication collection (`_pb_users_auth_`).

Modified by migration to allow authenticated users to list all users (for admin panel).

Besides the standard auth fields it carries `last_login` (moves only on a full Pocket ID sign-in,
1500000087) and `last_seen` (stamped by the RBAC auth-refresh hook, 1500000223). Staff session
tokens last 12 hours (1500000241).

**Note**: OAuth2 configuration is handled by the bootstrap script, not migrations.

### admin_audit_log

The admin audit log (Manage > Audit Log): access, roles, view-as sessions, Manage-menu settings,
successful sign-ins, and anything a superuser other than Kindred's service does through a record,
collection or settings request. Impersonating another account is logged for every superuser, the
service included. A session fee or the aid deadline saved on Manage > Registration is written by the
service (FastAPI holds the Round 1 lock) but logged as the person who saved it, one row per session
(`pocketbase/seasonfacts`). So is a merge, mapping, rename, approval or rejection saved or undone on
Manage > Geo Data (`pocketbase/geonames`); a spot on the map is not logged. Its page reads who saved
a name back from here, by `record_id`. Emptying a collection through the truncate route is one `pb_admin`
`delete` row, its `detail` carrying `operation: truncate` and the record count. Backups are not
logged. The `ip` is always the address the proxy set: a batch sub-request's own address headers are
dropped before it runs. Written only by
`pocketbase/audit`, in the same transaction as the change it records; never through the API. All
five rules `null`. **Append-only in fact, not only by rule**: Go hooks refuse every API create,
update and delete, every Go save or delete of an existing row, a truncate, and any schema change or
import through the API. Only a migration can change the collection.

| Field | Type | Description |
|-------|------|-------------|
| `type` | select (required) | `access`, `roles`, `view_as`, `settings`, `pb_admin`, `sign_in`. `access` includes giving or taking a person's role (`user_roles`); `roles` is role definitions only |
| `action` | text (required) | `create`, `update`, `delete`, `sign_in`, `view_as_start`, `view_as_stop`, `sync_run`, `roll_forward`, `schema_change`, `settings_change`, `admin_granted`, `admin_removed`, `impersonate`, `session_lineage`, `session_fee`, `aid_deadline`, `geo_save`, `geo_undo` |
| `actor_kind` | select (required) | `user`, `superuser`, `system` (the Pocket ID admin-group sync) |
| `actor_id`, `actor_email`, `actor_name` | text | The real person, copied at write time (under "view as", the admin, never the stand-in) |
| `collection`, `record_id` | text | What was written; empty for sign-ins and actions |
| `target_label` | text | Human label: a person, a role, "Cabin 14", a config key |
| `before`, `after` | json | Changed fields only; secrets redacted; each capped at 20 KB |
| `fields` | text | Changed field names, space-joined, for search |
| `session_id` | text | Pairs a view-as start with its stop |
| `detail` | json | Action specifics (sync service and year, roll-forward counts, persona) |
| `ip` | text | `RealIP()`: Caddy's `X-Real-IP` (1500000207) |
| `created` | autodate | When |

### debug_parse_results

Stores Phase 1 AI parsing results for debugging and prompt iteration.

| Field | Type | Description |
|-------|------|-------------|
| `original_request` | relation | Link to original_bunk_requests |
| `session` | relation | Never filled: a session's results are found through the camper |
| `parsed_intents` | json | Parsed intent data |
| `ai_raw_response` | json | Raw AI response |
| `token_count` | number | Tokens used |
| `prompt_version` | text | Prompt version |
| `processing_time_ms` | number | Processing time |
| `is_valid` | bool | Valid parse |
| `error_message` | text | Error if invalid |

**Indexes**: `original_request`, `session`, `created`

**Purpose**: Separate from production bunk_requests for safe debugging and prompt development.

### sync_runs

One row per completed sync run, written by the orchestrator's shared completion store
(`pocketbase/sync/sync_runs.go`) and pruned in the same write path after
`sync.SyncRunRetentionDays` (90 days), except each season's newest `bunk_requests` run that
imported a file: it is how the next import knows which upload the notes came from.

| Field | Type | Description |
|-------|------|-------------|
| `service` | text | Sync job name, e.g. `bunk_assignments` |
| `year` | number | Season the run covered |
| `status` | select | success/failed |
| `trigger` | select | hourly/daily/weekly/custom_values/historical/manual |
| `session` | text | Weekend the run was started for; **empty = every weekend** |
| `dry_run` | bool | The run computed without writing; labelled in Manage > Sync and ignored by every freshness reader |
| `batch_id` | text | Groups every job of one queue as a single run |
| `created_count` | number | Records created |
| `updated_count` | number | Records updated |
| `deleted_count` | number | Records deleted |
| `skipped_count` | number | Records skipped |
| `errors_count` | number | Infrastructure failures (zero tolerance) |
| `rejected_count` | number | Per-record transform failures (warn-only) |
| `expanded_count` | number | Many-to-many expansions (bunk_plans) |
| `already_processed_count` | number | Already-processed records (process_requests) |
| `prod_audit_warnings_count` | number | Stranded bunk_assignments found, not cleared |
| `lodging_prod_audit_warnings_count` | number | Orphaned lodging_assignments found, not cleared |
| `aid_ledger_warnings_count` | number | aid_postings data-quality warnings: over half of a season undecided, stale financial_transactions input, a skipped ledger tick |
| `duration` | number | Run length in seconds |
| `started` / `ended` | date | Run window |
| `error` | text | Failure reason, truncated to 20,000 runes |
| `sub_stats` | json | Per-sub-entity counters for combined syncs. On `bunk_requests` runs, `csv.upload` names the uploaded file the run imported (when it was uploaded, a hash of its contents); `csv.refused` is there instead when the run refused the file as older (when that file, and the one whose notes were kept, were uploaded) |

**Indexes**: `started`, `(service, started)`, `batch_id`, `year`

**Purpose**: `rejected_count` is warn-only for its first season so a distribution can be
collected and a threshold set from evidence later (#2284) — which requires the counts to
outlive the process. There is deliberately no `kind` column: a job's kind is derivable from
`service`, and storing it would create a second place for it to be wrong.

**`session` means coverage, not provenance** (#2617). A Refresh Housing press names the
weekend it was started for; the nightly cron names none, and an empty value is therefore a
positive claim that the run covered *every* family-camp weekend, not "unknown". It exists
because the sync-status payload keeps one slot per job, so once a scoped press lands, the
cron run that covered the other weekends is gone from memory — the history is what lets
`/api/lodging/sessions` answer "when did a run that covered THIS weekend last succeed"
(`fetch_session_scoped_sync_ends`). `runOrigin.forSession` collapses the `"all"` spelling to
empty so the stored vocabulary is total.

---

## Financial Aid

### aid_change_log

Change history for staff edits made through Kindred's financial-aid services (campership) — not every financial-aid write; the CampMinder sync writes `financial_aid_applications` directly without logging here. The write helper, `bunking/financial_aid/change_log.py::record_change`, only ever creates rows, run as superuser. No user-facing API rule allows update or delete (all five rules `null`) — but that is an access control, not a database-level append-only guarantee: a superuser can still update or delete a row directly.

| Field | Type | Description |
|-------|------|-------------|
| `entity` | text (required) | What changed, e.g. `aid_decisions` |
| `entity_id` | text (required) | Its key as text (PocketBase id, CampMinder id, or composite) |
| `year` | number (required) | Season |
| `action` | text (required) | `create`, `update`, `delete`, `approve`, … |
| `before` | json | Snapshot before the change; null on create. Decimals are stored as strings |
| `after` | json | Snapshot after the change; null on delete |
| `actor` | text (required) | Staff user id or email |
| `reason` | text | Why |
| `created` | autodate | When |

---

## Data Flow Diagram

```text
CampMinder API
      │
      ▼
┌─────────────────────────────────────────────────────────────┐
│  Go Sync Services (pocketbase/sync/)                        │
│                                                             │
│  sessions.go ──────────► camp_sessions                      │
│  persons.go ───────────► persons, households                │
│  attendees.go ─────────► attendees                          │
│  bunks.go ─────────────► bunks                              │
│  bunk_plans.go ────────► bunk_plans                         │
│  bunk_assignments.go ──► bunk_assignments                   │
│  bunk_requests.go ─────► original_bunk_requests             │
│  staff.go ─────────────► staff                              │
│  financial_transactions.go ──► financial_transactions       │
│  *_custom_values.go ───► person/household_custom_values     │
└─────────────────────────────────────────────────────────────┘
      │
      ▼
┌─────────────────────────────────────────────────────────────┐
│  Python Processor (bunking/sync/bunk_request_processor/)    │
│                                                             │
│  original_bunk_requests ──► bunk_requests                   │
│                          └► bunk_request_sources            │
└─────────────────────────────────────────────────────────────┘
      │
      ▼
┌─────────────────────────────────────────────────────────────┐
│  Go Derived Tables (pocketbase/sync/)                       │
│                                                             │
│  family_camp_derived.go ─► family_camp_adults               │
│                          └► family_camp_registrations       │
│                          └► family_camp_medical             │
└─────────────────────────────────────────────────────────────┘
      │
      ▼
┌─────────────────────────────────────────────────────────────┐
│  Solver & UI                                                │
│                                                             │
│  FastAPI Solver ───► solver_runs                            │
│                  ───► bunk_assignments_draft                │
│  Frontend ───────► saved_scenarios, locked_groups           │
└─────────────────────────────────────────────────────────────┘
```

---

## Collections Not Detailed Above

These collections exist and are created by the migrations named here; read the migration for
fields and rules.

| Group | Collections | Migration(s) |
|-------|-------------|--------------|
| Family Camp lodging | `lodging_areas`, `lodging_units`, `lodging_unit_aliases`, `lodging_name_meanings` (which cabin each typed name means, one line per season and name; the sync writes it, only the server reads it), `lodging_availability`, `lodging_assignments`, `lodging_assignments_draft`, `lodging_assignment_history`, `lodging_field_mappings`, `lodging_ingest_issues`, `lodging_session_status`, `lodging_friend_groups`, `lodging_friend_group_members`, `lodging_slot_merges`, `lodging_write_ins`, `lodging_write_ins_draft`, `lodging_write_in_pushes`, `lodging_value_history` | `1500000116`-`1500000173` (`lodging_*`; `lodging_slot_merges` is `139`, the write-in tables `161` and `173`, `lodging_value_history` `168`, `lodging_name_meanings` `298`); see `docs/reference/lodging-registry.md` |
| Jotform intake | `jotform_forms`, `jotform_submissions`, `jotform_answers` | `1500000180_jotform_tables.js` |
| Camperships (financial aid) | `aid_rules`, `aid_sources`, `aid_household_links`, `aid_postings`, `aid_attribution_overrides`, `aid_flag_dispositions`, `aid_applications`, `aid_requests`, `aid_application_corrections`, `aid_session_capacity`, `aid_payer_shares`, `aid_grantors`, `aid_grants`, `aid_decisions`, `aid_hold_events`, `aid_raised_holds`, `aid_scenario_options`, `aid_scenario_snapshots`, `aid_scenario_trail`, `aid_cancellations`, `aid_grant_placements`, `aid_reported_history`, `aid_report_definitions`, `aid_arrival_curves`, `aid_registration_ask_history`, `aid_reported_recipients`, `aid_google_forms`, `aid_form_responses` | `1500000187`-`1500000270` (`aid_*`); all superuser-only. The last two are the adult aid Google Form mirror (`1500000255`), written by the `aid_google_form_responses` job and by staff's Link… and Ignore… through FastAPI; `1500000256` gives `aid_requests` its own answer set (an adult aid form request is priced from its own figures) and Mark Reviewed's fields, and `aid_form_responses` its `ignored_kind` / `ignored_by` / `ignored_at` |
| Per-person and per-household extras | `camper_transportation`, `camper_dietary`, `quest_registrations`, `staff_applications`, `staff_skills`, `staff_vehicle_info`, `sheets_workbooks` | `1500000033`-`1500000047` |
| History and normalization | `attendee_status_history`, `enrollment_snapshots`, `normalized_mappings`, `geo_overrides` | `1500000048`-`1500000065` |
| RBAC | `roles`, `user_roles`, `permission_descriptions` (an admin's own name and words for a permission: one row per codename, a blank field is no override, `base_*` is the default it replaced) | `1500000070`, `1500000071`, `1500000222`, `1500000294`, `1500000295` |
| Other | `subject_notes` (board notes), `debug_pipeline_runs`, `debug_pipeline_summary`, `debug_pipeline_traces` | `1500000189`, `1500000086` |

Who reads these over PocketBase's own API, since `1500000301` (Kindred's server reads as a superuser and serves the
boards itself): `bunking.manage` for `lodging_units`, `lodging_areas`, `lodging_unit_aliases`, `lodging_ingest_issues`,
`lodging_assignments_draft`, `debug_pipeline_runs` and `debug_pipeline_summary`; administrators for
`debug_pipeline_traces`, `attendee_status_history`, `divisions` and the lodging tables no page asks for;
everyone signed in for `lodging_session_status`, which Camperships reads.

`camper_history` was created by `1500000033` and dropped by `1500000157_delete_camper_history.js`. `household_demographics` was created by `1500000041` and dropped by `1500000299_drop_household_demographics.js`: nothing read it, and it was a copy of answers in `person_custom_values` and `household_custom_values`. `lodging_merges` and `lodging_merges_draft` were dropped by `1500000134` (a placement now carries its member set as a multi-valued `units` relation).

---

## Migration Numbering

Migrations are numbered `1500000XXX_table_name.js`, one number per file, in the order they were
written (the rule and the v0.23 field syntax: `docs/reference/pocketbase-migrations.md`). The
first block is by area; everything after 035 is in chronological order and mixes new collections
with field additions to existing ones:

| Range | Purpose |
|-------|---------|
| 001-010 | Global lookups |
| 011-012 | Configuration |
| 013-019 | Year-scoped base data |
| 020-027 | Bunking, scenarios, solver |
| 028-032 | Custom values, staff, financials, users |
| 033-035 | Computed/derived tables |
| 036 onward | Chronological: one file per later change (the latest is `1500000243_camp_sessions_family_adult_type.js`) |

See `pocketbase/pb_migrations/` for full migration source code.
